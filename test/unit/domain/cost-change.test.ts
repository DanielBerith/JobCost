import { expect, it } from "vitest";
import { CostChange } from "../../../src/domain/products/cost-change.js";
import { brokenRule, Now, Workshop } from "../support/test-data.js";

it("a cost change is announced unless the item is new", () => {
  const shop = new Workshop();
  const steel = shop.material("STEEL", 10);
  const change = CostChange.of("Material", steel, 12.5, " New price list ", "user1", Now);
  expect(change.state).toMatchObject({ itemId: steel.id, oldCost: 10, newCost: 12.5, reason: "New price list", changedBy: "user1" });
  expect(change.dequeueEvents()).toEqual([
    { type: "CostChanged", occurredAt: Now, kind: "Material", code: "STEEL", oldCost: 10, newCost: 12.5 },
  ]);
  expect(CostChange.of("Product", shop.product("LEG", []), 20, "First cost", "user1", Now).dequeueEvents()).toEqual([]);
  expect(brokenRule(() => CostChange.of("Material", steel, 11, " ", "user1", Now))).toBe("required");
});
