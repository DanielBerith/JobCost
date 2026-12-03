import { NotFoundError } from "../common/errors.js";
import { round, sumBy } from "../common/numbers.js";
import type { MaterialState } from "../materials/material.js";
import type { ItemKind } from "./cost-change.js";
import type { ComponentState, Product } from "./product.js";

/** Decimals of quantities and of costs per unit. */
export const UnitDecimals = 4;

export interface CostParts {
  materials: number;
  labour: number;
  overhead: number;
  total: number;
}

export interface Item {
  kind: ItemKind;
  id: number;
}

/** A component with what it costs in one unit of the product above it. */
export interface CostLine extends Item {
  code: string;
  name: string;
  quantity: number;
  scrapPercent: number;
  quantityWithScrap: number;
  unitCost: number;
  cost: number;
  components: CostLine[];
}

export interface MaterialNeed {
  materialId: number;
  quantity: number;
  unitCost: number;
}

export interface OperationNeed {
  productId: number;
  name: string;
  hours: number;
  hourlyRate: number;
  overheadPercent: number;
}

/** Everything needed to make a quantity of a product, through all levels. */
export interface Requirements {
  materials: MaterialNeed[];
  operations: OperationNeed[];
}

export interface Usage {
  product: Product;
  /** What one unit of the product needs, with scrap. */
  quantity: number;
  isDirect: boolean;
}

/** Works out costs and quantities from the bills of materials. */
export class CostBook {
  readonly #materials: ReadonlyMap<number, MaterialState>;
  readonly #products: ReadonlyMap<number, Product>;
  readonly #costs = new Map<number, CostParts>();

  constructor(materials: ReadonlyMap<number, MaterialState>, products: ReadonlyMap<number, Product>) {
    this.#materials = materials;
    this.#products = products;
  }

  /** The cost of one unit, with its sub-assemblies, scrap, labour and overhead. */
  costOf(productId: number): CostParts {
    let cost = this.#costs.get(productId);
    if (!cost) {
      cost = this.#rollUp(this.#product(productId));
      this.#costs.set(productId, cost);
    }
    return cost;
  }

  linesOf(productId: number): CostLine[] {
    return this.#product(productId).components.map(({ state }) => {
      const { quantity, scrapPercent } = state;
      const item = itemOf(state);
      const isMaterial = item.kind === "Material";
      const { code, name } = isMaterial ? this.#material(item.id) : this.#product(item.id).state;
      const unitCost = isMaterial ? this.#material(item.id).cost : this.costOf(item.id).total;
      const quantityWithScrap = withScrap(state);
      const cost = round(quantityWithScrap * unitCost, UnitDecimals);
      const components = isMaterial ? [] : this.linesOf(item.id);
      return { ...item, code, name, quantity, scrapPercent, quantityWithScrap, unitCost, cost, components };
    });
  }

  requirements(productId: number, quantity: number): Requirements {
    const materials = new Map<number, number>();
    const operations = new Map<number, OperationNeed>();
    this.#explode(this.#product(productId), quantity, materials, operations);
    return {
      materials: [...materials].map(([materialId, needed]) => ({
        materialId,
        quantity: round(needed, UnitDecimals),
        unitCost: this.#material(materialId).cost,
      })),
      operations: [...operations.values()].map((need) => ({ ...need, hours: round(need.hours, UnitDecimals) })),
    };
  }

  /** The products that need a material or another product, also through their sub-assemblies. */
  usersOf(item: Item): Usage[] {
    const known = new Map<number, number>();
    const quantityIn = (product: Product): number => {
      const total =
        known.get(product.id) ??
        sumBy(
          product.components,
          ({ state }) => {
            const { kind, id } = itemOf(state);
            const own = kind === item.kind && id === item.id ? 1 : 0;
            return withScrap(state) * (kind === "Product" && own === 0 ? quantityIn(this.#product(id)) : own);
          },
          UnitDecimals,
        );
      known.set(product.id, total);
      return total;
    };
    return [...this.#products.values()]
      .map((product) => ({ product, quantity: quantityIn(product), isDirect: needsDirectly(product, item) }))
      .filter((usage) => usage.quantity > 0 || usage.isDirect);
  }

  #rollUp(product: Product): CostParts {
    const parts = product.components.map(({ state }): CostParts => {
      const { kind, id } = itemOf(state);
      const quantity = withScrap(state);
      if (kind === "Material") {
        return { materials: quantity * this.#material(id).cost, labour: 0, overhead: 0, total: 0 };
      }
      const { materials, labour, overhead } = this.costOf(id);
      return { materials: quantity * materials, labour: quantity * labour, overhead: quantity * overhead, total: 0 };
    });
    const ownLabour = sumBy(product.operations, ({ state }) => (state.minutes / 60) * state.hourlyRate, UnitDecimals);
    const materials = sumBy(parts, (part) => part.materials, UnitDecimals);
    const labour = round(sumBy(parts, (part) => part.labour, UnitDecimals) + ownLabour, UnitDecimals);
    const ownOverhead = (ownLabour * product.state.overheadPercent) / 100;
    const overhead = round(sumBy(parts, (part) => part.overhead, UnitDecimals) + ownOverhead, UnitDecimals);
    return { materials, labour, overhead, total: round(materials + labour + overhead, UnitDecimals) };
  }

  #explode(product: Product, quantity: number, materials: Map<number, number>, operations: Map<number, OperationNeed>): void {
    for (const { state } of product.components) {
      const { kind, id } = itemOf(state);
      const needed = quantity * withScrap(state);
      if (kind === "Material") {
        materials.set(id, (materials.get(id) ?? 0) + needed);
      } else {
        this.#explode(this.#product(id), needed, materials, operations);
      }
    }
    for (const { id, state } of product.operations) {
      const hours = (operations.get(id)?.hours ?? 0) + (quantity * state.minutes) / 60;
      const { name, hourlyRate } = state;
      operations.set(id, { productId: product.id, name, hours, hourlyRate, overheadPercent: product.state.overheadPercent });
    }
  }

  #material(id: number): MaterialState {
    const material = this.#materials.get(id);
    if (!material) {
      throw new NotFoundError("Material", id);
    }
    return material;
  }

  #product(id: number): Product {
    const product = this.#products.get(id);
    if (!product) {
      throw new NotFoundError("Product", id);
    }
    return product;
  }
}

function withScrap({ quantity, scrapPercent }: ComponentState): number {
  return round(quantity * (1 + scrapPercent / 100), UnitDecimals);
}

function itemOf({ materialId, subAssemblyId }: ComponentState): Item {
  return materialId === null ? { kind: "Product", id: subAssemblyId ?? 0 } : { kind: "Material", id: materialId };
}

function needsDirectly(product: Product, item: Item): boolean {
  return product.components.some(({ state }) => {
    const { kind, id } = itemOf(state);
    return kind === item.kind && id === item.id;
  });
}
