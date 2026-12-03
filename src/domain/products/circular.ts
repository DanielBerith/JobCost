import { BusinessRuleError } from "../common/errors.js";
import type { Product } from "./product.js";

/** A product can't need itself, directly or through one of its sub-assemblies. */
export function ensureNotCircular(product: Product, part: Product, products: ReadonlyMap<number, Product>): void {
  const path = pathTo(part, product.id, products);
  if (path) {
    const codes = path.join(" > ");
    throw new BusinessRuleError(
      "circular_reference",
      `${part.code} can't be part of ${product.code}, because it needs that itself: ${codes}.`,
      {
        extensions: { path },
      },
    );
  }
}

/** The codes from a product down to the one with <id>, or undefined when it isn't in there. */
function pathTo(from: Product, id: number, products: ReadonlyMap<number, Product>): string[] | undefined {
  if (from.id === id) {
    return [from.code];
  }
  for (const { state } of from.components) {
    const part = products.get(state.subAssemblyId ?? 0);
    const path = part && pathTo(part, id, products);
    if (path) {
      return [from.code, ...path];
    }
  }
  return undefined;
}
