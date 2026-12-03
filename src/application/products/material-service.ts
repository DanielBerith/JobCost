import { z } from "zod";
import { round } from "../../domain/common/numbers.js";
import { Material, type MaterialState } from "../../domain/materials/material.js";
import { UnitDecimals } from "../../domain/products/cost-book.js";
import { CostChange, ItemKinds } from "../../domain/products/cost-change.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, code, id, list, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { activeUsersOf, costBook, costChangeDto, recalculate, usersOf, type CostChangeDto, type UsageDto } from "./costing.js";

const MaxCostsAtOnce = 500;
const costRule = { between: [0, Material.MaxCost], decimals: UnitDecimals } as const;
const reason = text(CostChange.ReasonMaxLength);

const createRequest = object({
  code: code(Material.CodeMaxLength),
  name: text(Material.NameMaxLength),
  unit: text(Material.UnitMaxLength),
  cost: number(costRule),
});

const renameRequest = object({ name: text(Material.NameMaxLength) });

const costRequest = object({ cost: number(costRule), reason });

const replaceRequest = object({ materialId: id() });

const costsRequest = object({
  costs: list(object({ materialId: id(), cost: number(costRule) }), {
    min: 1,
    max: MaxCostsAtOnce,
    minMessage: "Give at least one cost.",
    noun: "costs",
  }),
  reason,
});

const previewQuery = z.object({ cost: query.requiredNumber(costRule) });

const materialQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

const costChangeQuery = z
  .object({ kind: query.oneOf(ItemKinds), itemId: query.id(), from: query.date(), to: query.date(), ...pagingShape })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export type MaterialDto = Omit<MaterialState, "version">;

/** What a product would cost. */
export interface CostPreviewDto {
  productId: number;
  productCode: string;
  oldCost: number;
  newCost: number;
  difference: number;
}

export class MaterialService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<MaterialDto> {
    const filter = parse(materialQuery, input);
    return this.#uow.read((tx) => mapPage(tx.materials.list(filter), materialDto));
  }

  get(id: number): MaterialDto {
    return this.#uow.read((tx) => materialDto(materialWith(tx, id)));
  }

  whereUsed(id: number): UsageDto[] {
    return this.#uow.read((tx) => usersOf(tx, { kind: "Material", id: materialWith(tx, id).id }));
  }

  /** What every product would cost if a material had another cost. */
  preview(id: number, input: unknown): CostPreviewDto[] {
    const { cost } = parse(previewQuery, input);
    return this.#uow.read((tx) => {
      const book = costBook(tx, new Map([[materialWith(tx, id).id, cost]]));
      return [...tx.products.all().values()]
        .map((product) => {
          const [oldCost, newCost] = [product.state.cost, book.costOf(product.id).total];
          const difference = round(newCost - oldCost, UnitDecimals);
          return { productId: product.id, productCode: product.code, oldCost, newCost, difference };
        })
        .filter((line) => line.difference !== 0);
    });
  }

  /** The cost history of materials and products, the last change first. */
  costChanges(input: unknown): Paged<CostChangeDto> {
    const filter = parse(costChangeQuery, input);
    return this.#uow.read((tx) => mapPage(tx.costChanges.list(filter), (change) => costChangeDto(tx, change)));
  }

  create(actor: string, input: unknown): Promise<MaterialDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const material = Material.create(request.code, request.name, request.unit, request.cost);
      if (tx.materials.codeTaken(material.code)) {
        throw new ConflictError(`Material code ${material.code} is already in use.`);
      }
      tx.materials.add(material);
      tx.save();
      return materialDto(material);
    });
  }

  rename(actor: string, id: number, input: unknown): Promise<MaterialDto> {
    const { name } = parse(renameRequest, input);
    return this.#change(actor, id, (material) => material.rename(name));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<MaterialDto> {
    return this.#change(actor, id, (material, tx) => material.setActive(isActive, activeUsersOf(tx, { kind: "Material", id })));
  }

  /** Uses another material in every product that has this one as a component, and returns the costs that changed. */
  replace(actor: string, id: number, input: unknown): Promise<CostChangeDto[]> {
    const { materialId } = parse(replaceRequest, input);
    return this.#uow.write(actor, (tx) => {
      const [material, next] = [materialWith(tx, id), materialWith(tx, materialId)];
      for (const product of tx.products.all().values()) {
        product.replaceMaterial(material, next);
      }
      return recalculate(tx, `${material.code} replaced by ${next.code}`).map((change) => costChangeDto(tx, change));
    });
  }

  /** Changes a cost and returns what changed with it. */
  changeCost(actor: string, id: number, input: unknown): Promise<CostChangeDto[]> {
    const request = parse(costRequest, input);
    return this.#changeCosts(actor, [{ materialId: id, cost: request.cost }], request.reason);
  }

  /** Changes several costs at once, so every product is calculated once. */
  changeCosts(actor: string, input: unknown): Promise<CostChangeDto[]> {
    const request = parse(costsRequest, input);
    return this.#changeCosts(actor, request.costs, request.reason);
  }

  #changeCosts(actor: string, costs: readonly { materialId: number; cost: number }[], why: string): Promise<CostChangeDto[]> {
    return this.#uow.write(actor, (tx) => {
      const changes: CostChange[] = [];
      for (const { materialId, cost } of costs) {
        const material = materialWith(tx, materialId);
        if (material.state.cost !== cost) {
          changes.push(tx.costChanges.add(CostChange.of("Material", material, cost, why, tx.actor, tx.now)));
          material.setCost(cost);
        }
      }
      const codes = changes.map(({ state }) => materialWith(tx, state.itemId).code);
      const products = recalculate(tx, shortened(`${why} (${codes.join(", ")})`));
      return [...changes, ...products].map((change) => costChangeDto(tx, change));
    });
  }

  #change(actor: string, id: number, change: (material: Material, tx: Tx) => void): Promise<MaterialDto> {
    return this.#uow.write(actor, (tx) => {
      const material = materialWith(tx, id);
      change(material, tx);
      return materialDto(material);
    });
  }
}

function shortened(text: string): string {
  return text.length <= CostChange.ReasonMaxLength ? text : `${text.slice(0, CostChange.ReasonMaxLength - 3)}...`;
}

export function materialWith(tx: Tx, id: number): Material {
  return found(tx.materials.get(id), "Material", id);
}

function materialDto(material: Material): MaterialDto {
  const { version: _version, ...state } = material.state;
  return { ...state, id: material.id };
}
