import { z } from "zod";
import { round } from "../../domain/common/numbers.js";
import { costOf } from "../../domain/jobs/job-costs.js";
import type { CostLine, CostParts, OperationNeed } from "../../domain/products/cost-book.js";
import { UnitDecimals } from "../../domain/products/cost-book.js";
import { Product, type ComponentState, type OperationState, type ProductState } from "../../domain/products/product.js";
import { toCsv, type CsvColumns } from "../common/csv.js";
import { ConflictError, RequestValidationError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, number, object, optionalId, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { activeUsersOf, costBook, recalculate, usersOf, type UsageDto } from "./costing.js";
import { materialWith } from "./material-service.js";

const details = {
  name: text(Product.NameMaxLength),
  overheadPercent: number({ between: [0, Product.MaxOverheadPercent], decimals: 2 }).default(0),
};

const createRequest = object({ code: code(Product.CodeMaxLength), ...details });

const changeRequest = object(details);

const copyRequest = object({ code: code(Product.CodeMaxLength), name: text(Product.NameMaxLength) });

const quantities = {
  quantity: number({ min: 0, max: Product.MaxQuantity, decimals: UnitDecimals }),
  scrapPercent: number({ between: [0, Product.MaxScrapPercent], decimals: 2 }).default(0),
};

const addComponentRequest = object({ materialId: optionalId(), subAssemblyId: optionalId(), ...quantities });

const changeComponentRequest = object(quantities);

const operationRequest = object({
  name: text(Product.NameMaxLength),
  minutes: number({ between: [0, Product.MaxMinutes], decimals: 2 }),
  hourlyRate: number({ between: [0, Product.MaxRate], decimals: 2 }),
});

const requirementsQuery = z.object({ quantity: query.integer(1, Product.MaxQuantity) });

const productQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

export interface ProductDto extends Omit<ProductState, "version"> {
  components: (ComponentState & { id: number; code: string })[];
  operations: (OperationState & { id: number })[];
}

/** The cost of one unit with its components through all levels. */
export interface CostSheetDto extends CostParts {
  productId: number;
  components: CostLine[];
}

export interface MaterialNeedDto {
  materialId: number;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  cost: number;
}

export interface RequirementsDto {
  productId: number;
  quantity: number;
  cost: CostParts;
  materials: MaterialNeedDto[];
  operations: OperationNeed[];
}

const csvColumns: CsvColumns<MaterialNeedDto> = {
  Material: (line) => line.code,
  Name: (line) => line.name,
  Quantity: (line) => line.quantity,
  Unit: (line) => line.unit,
  Cost: (line) => line.cost,
};

export class ProductService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ProductDto> {
    const filter = parse(productQuery, input);
    return this.#uow.read((tx) => mapPage(tx.products.list(filter), (product) => productDto(tx, product)));
  }

  get(id: number): ProductDto {
    return this.#uow.read((tx) => productDto(tx, productWith(tx, id)));
  }

  costSheet(id: number): CostSheetDto {
    return this.#uow.read((tx) => {
      const book = costBook(tx);
      return { productId: productWith(tx, id).id, ...book.costOf(id), components: book.linesOf(id) };
    });
  }

  whereUsed(id: number): UsageDto[] {
    return this.#uow.read((tx) => usersOf(tx, { kind: "Product", id: productWith(tx, id).id }));
  }

  /** The materials and hours for a quantity of a product. */
  requirements(id: number, input: unknown): RequirementsDto {
    const { quantity = 1 } = parse(requirementsQuery, input);
    return this.#uow.read((tx) => {
      const { materials, operations } = costBook(tx).requirements(productWith(tx, id).id, quantity);
      const needs = materials.map((need) => {
        const { code, name, unit } = materialWith(tx, need.materialId).state;
        const cost = round(need.quantity * need.unitCost);
        return { materialId: need.materialId, code, name, unit, quantity: need.quantity, cost };
      });
      return { productId: id, quantity, cost: costOf(materials, operations), materials: needs, operations };
    });
  }

  exportRequirements(id: number, input: unknown): string {
    return toCsv(csvColumns, this.requirements(id, input).materials);
  }

  create(actor: string, input: unknown): Promise<ProductDto> {
    const request = parse(createRequest, input);
    return this.#add(actor, () => Product.create(request.code, request.name, request.overheadPercent));
  }

  copy(actor: string, id: number, input: unknown): Promise<ProductDto> {
    const request = parse(copyRequest, input);
    return this.#add(actor, (tx) => productWith(tx, id).copy(request.code, request.name));
  }

  change(actor: string, id: number, input: unknown): Promise<ProductDto> {
    const request = parse(changeRequest, input);
    return this.#change(actor, id, "Overhead changed", (product) => product.change(request.name, request.overheadPercent));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<ProductDto> {
    return this.#uow.write(actor, (tx) => {
      const product = productWith(tx, id);
      product.setActive(isActive, activeUsersOf(tx, { kind: "Product", id }));
      return productDto(tx, product);
    });
  }

  addComponent(actor: string, id: number, input: unknown): Promise<ProductDto> {
    const { materialId, subAssemblyId, quantity, scrapPercent } = parse(addComponentRequest, input);
    if ((materialId === null) === (subAssemblyId === null)) {
      throw RequestValidationError.single("materialId", "Give either a material or a sub-assembly.");
    }
    return this.#change(actor, id, "Components changed", (product, tx) => {
      if (materialId !== null) {
        product.addMaterial(materialWith(tx, materialId), quantity, scrapPercent);
      } else if (subAssemblyId !== null) {
        product.addSubAssembly(productWith(tx, subAssemblyId), quantity, scrapPercent, tx.products.all());
      }
    });
  }

  changeComponent(actor: string, id: number, componentId: number, input: unknown): Promise<ProductDto> {
    const { quantity, scrapPercent } = parse(changeComponentRequest, input);
    return this.#change(actor, id, "Components changed", (product) => product.changeComponent(componentId, quantity, scrapPercent));
  }

  removeComponent(actor: string, id: number, componentId: number): Promise<ProductDto> {
    return this.#change(actor, id, "Components changed", (product) => product.removeComponent(componentId));
  }

  addOperation(actor: string, id: number, input: unknown): Promise<ProductDto> {
    const request = parse(operationRequest, input);
    return this.#change(actor, id, "Labour changed", (product) => product.addOperation(request));
  }

  changeOperation(actor: string, id: number, operationId: number, input: unknown): Promise<ProductDto> {
    const request = parse(operationRequest, input);
    return this.#change(actor, id, "Labour changed", (product) => product.changeOperation(operationId, request));
  }

  removeOperation(actor: string, id: number, operationId: number): Promise<ProductDto> {
    return this.#change(actor, id, "Labour changed", (product) => product.removeOperation(operationId));
  }

  #add(actor: string, create: (tx: Tx) => Product): Promise<ProductDto> {
    return this.#uow.write(actor, (tx) => {
      const product = create(tx);
      if (tx.products.codeTaken(product.code)) {
        throw new ConflictError(`Product code ${product.code} is already in use.`);
      }
      tx.products.add(product);
      recalculate(tx, "First cost");
      return productDto(tx, product);
    });
  }

  /** Changes a product, and calculates the cost of everything that needs it again. */
  #change(actor: string, id: number, reason: string, change: (product: Product, tx: Tx) => void): Promise<ProductDto> {
    return this.#uow.write(actor, (tx) => {
      const product = productWith(tx, id);
      change(product, tx);
      recalculate(tx, `${reason} (${product.code})`);
      return productDto(tx, product);
    });
  }
}

export function productWith(tx: Tx, id: number): Product {
  return found(tx.products.get(id), "Product", id);
}

function productDto(tx: Tx, product: Product): ProductDto {
  const { version: _version, ...state } = product.state;
  return {
    ...state,
    id: product.id,
    components: product.components.map(({ id, state: component }) => ({
      id,
      code:
        component.materialId === null ? productWith(tx, component.subAssemblyId ?? 0).code : materialWith(tx, component.materialId).code,
      ...component,
    })),
    operations: product.operations.map((operation) => ({ id: operation.id, ...operation.state })),
  };
}
