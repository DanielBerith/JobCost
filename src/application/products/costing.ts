import type { MaterialState } from "../../domain/materials/material.js";
import { CostBook, type Item } from "../../domain/products/cost-book.js";
import { CostChange, type CostChangeState } from "../../domain/products/cost-change.js";
import type { Tx } from "../repositories.js";

export type CostChangeDto = Omit<CostChangeState, "version"> & { code: string };

export interface UsageDto {
  productId: number;
  productCode: string;
  /** What one unit of the product needs, with scrap. */
  quantity: number;
  isDirect: boolean;
}

/** The costs and bills of materials as they are saved, optionally with other material costs. */
export function costBook(tx: Tx, otherCosts: ReadonlyMap<number, number> = new Map()): CostBook {
  const materials = [...tx.materials.all()].map(([id, { state }]): [number, MaterialState] => [
    id,
    { ...state, cost: otherCosts.get(id) ?? state.cost },
  ]);
  return new CostBook(new Map(materials), tx.products.all());
}

/** Saves, and gives every product that costs something else now its new cost and a line in its history. */
export function recalculate(tx: Tx, reason: string): CostChange[] {
  tx.save();
  const book = costBook(tx);
  const changes: CostChange[] = [];
  for (const product of tx.products.all().values()) {
    const cost = book.costOf(product.id).total;
    if (cost !== product.state.cost) {
      changes.push(tx.costChanges.add(CostChange.of("Product", product, cost, reason, tx.actor, tx.now)));
      product.setCost(cost);
    }
  }
  tx.save();
  return changes;
}

export function usersOf(tx: Tx, item: Item): UsageDto[] {
  return costBook(tx)
    .usersOf(item)
    .map(({ product, quantity, isDirect }) => ({ productId: product.id, productCode: product.code, quantity, isDirect }));
}

/** The active products that have an item as a component. */
export function activeUsersOf(tx: Tx, item: Item): string[] {
  const users = costBook(tx).usersOf(item);
  return users.filter((usage) => usage.isDirect && usage.product.state.isActive).map((usage) => usage.product.code);
}

export function costChangeDto(tx: Tx, change: CostChange): CostChangeDto {
  const { version: _version, ...state } = change.state;
  const item = state.kind === "Material" ? tx.materials.get(state.itemId) : tx.products.get(state.itemId);
  return { ...state, id: change.id, code: item?.code ?? "" };
}
