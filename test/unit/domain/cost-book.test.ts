import { beforeEach, describe, expect, it } from "vitest";
import type { Material } from "../../../src/domain/materials/material.js";
import type { Product } from "../../../src/domain/products/product.js";
import { brokenRule, Workshop } from "../support/test-data.js";

describe("the cost of a product", () => {
  let shop: Workshop;
  let steel: Material;
  let screw: Material;
  let leg: Product;
  let table: Product;

  beforeEach(() => {
    shop = new Workshop();
    steel = shop.material("STEEL", 10);
    screw = shop.material("SCREW", 0.05);
    leg = shop.product("LEG", [[steel, 2, 10]], [[6, 30]], 50);
    table = shop.product(
      "TABLE",
      [
        [leg, 4],
        [screw, 8, 25],
      ],
      [[20, 45]],
      20,
    );
  });

  it("has materials with scrap, labour and overhead", () => {
    expect(shop.book.costOf(leg.id)).toEqual({ materials: 22, labour: 3, overhead: 1.5, total: 26.5 });
  });

  it("rolls up through its sub-assemblies", () => {
    expect(shop.book.costOf(table.id)).toEqual({ materials: 88.5, labour: 27, overhead: 9, total: 124.5 });
  });

  it("counts scrap on every level", () => {
    const set = shop.product("SET", [[table, 1, 100]]);
    expect(shop.book.costOf(set.id).total).toBe(249);
    expect(shop.book.requirements(set.id, 1).materials).toEqual([
      { materialId: steel.id, quantity: 17.6, unitCost: 10 },
      { materialId: screw.id, quantity: 20, unitCost: 0.05 },
    ]);
  });

  it("is nothing for a product without components or operations", () => {
    expect(shop.book.costOf(shop.product("EMPTY", []).id)).toEqual({ materials: 0, labour: 0, overhead: 0, total: 0 });
  });

  it("can be seen per component", () => {
    const [legs, screws] = shop.book.linesOf(table.id);
    expect(legs).toMatchObject({ kind: "Product", code: "LEG", quantity: 4, unitCost: 26.5, cost: 106 });
    expect(legs?.components).toMatchObject([{ kind: "Material", code: "STEEL", quantity: 2, quantityWithScrap: 2.2, cost: 22 }]);
    expect(screws).toMatchObject({ code: "SCREW", scrapPercent: 25, quantityWithScrap: 10, cost: 0.5, components: [] });
  });

  it("gives what is needed for a quantity", () => {
    const { materials, operations } = shop.book.requirements(table.id, 10);
    expect(materials.map((need) => need.quantity)).toEqual([88, 100]);
    expect(operations).toEqual([
      { productId: leg.id, name: "Step 1", hours: 4, hourlyRate: 30, overheadPercent: 50 },
      { productId: table.id, name: "Step 1", hours: 3.3333, hourlyRate: 45, overheadPercent: 20 },
    ]);
  });

  it("adds up what several sub-assemblies need", () => {
    const bench = shop.product("BENCH", [
      [leg, 2],
      [table, 1],
      [steel, 1],
    ]);
    const { materials, operations } = shop.book.requirements(bench.id, 1);
    expect(materials.find((need) => need.materialId === steel.id)?.quantity).toBe(14.2);
    expect(operations.map((need) => need.hours)).toEqual([0.6, 0.3333]);
  });

  it("tells which products need something", () => {
    const usersOf = (kind: "Material" | "Product", id: number) =>
      shop.book.usersOf({ kind, id }).map(({ product, quantity, isDirect }) => [product.code, quantity, isDirect]);
    expect(usersOf("Material", steel.id)).toEqual([
      ["LEG", 2.2, true],
      ["TABLE", 8.8, false],
    ]);
    expect(usersOf("Product", leg.id)).toEqual([["TABLE", 4, true]]);
    expect(usersOf("Product", table.id)).toEqual([]);
  });
});

describe("a product", () => {
  let shop: Workshop;

  beforeEach(() => {
    shop = new Workshop();
  });

  it("can't need itself", () => {
    const part = shop.product("PART", []);
    const half = shop.product("HALF", [[part, 1]]);
    const whole = shop.product("WHOLE", [[half, 1]]);
    expect(() => part.addSubAssembly(whole, 1, 0, shop.products)).toThrow(
      "WHOLE can't be part of PART, because it needs that itself: WHOLE > HALF > PART.",
    );
    expect(brokenRule(() => part.addSubAssembly(part, 1, 0, shop.products))).toBe("circular_reference");
    whole.addSubAssembly(part, 1, 0, shop.products);
    expect(whole.components).toHaveLength(2);
  });

  it("has every component once", () => {
    const steel = shop.material("STEEL", 10);
    const part = shop.product("PART", [[steel, 1]]);
    expect(brokenRule(() => part.addMaterial(steel, 2, 0))).toBe("duplicate_component");
    const whole = shop.product("WHOLE", [[part, 1]]);
    expect(brokenRule(() => whole.addSubAssembly(part, 2, 0, shop.products))).toBe("duplicate_component");
  });

  it("changes and removes its components and operations", () => {
    const part = shop.product("PART", [[shop.material("STEEL", 10), 1]], [[30, 40]]);
    const [component, operation] = [part.components[0]?.id ?? 0, part.operations[0]?.id ?? 0];
    part.changeComponent(component, 2, 5);
    part.changeOperation(operation, { name: "Welding", minutes: 45, hourlyRate: 40 });
    expect(shop.book.costOf(part.id)).toMatchObject({ materials: 21, labour: 30 });
    expect(brokenRule(() => part.changeComponent(component, 0, 0))).toBe("out_of_range");
    part.removeComponent(component);
    part.removeOperation(operation);
    expect([part.components, part.operations]).toEqual([[], []]);
    expect(brokenRule(() => part.removeComponent(component))).toBe("unknown_component");
    expect(brokenRule(() => part.removeOperation(operation))).toBe("unknown_operation");
  });

  it("can be copied", () => {
    const part = shop.product("PART", [[shop.material("STEEL", 10), 1, 5]], [[30, 40]], 25);
    const copy = part.copy("part-2", "Another part");
    expect(copy.state).toMatchObject({ code: "PART-2", name: "Another part", overheadPercent: 25, cost: 0 });
    expect(copy.components.map((component) => [component.id, component.state])).toEqual([[0, part.components[0]?.state]]);
    expect(copy.operations).toHaveLength(1);
  });

  it("stays active as long as it is needed", () => {
    const part = shop.product("PART", []);
    expect(() => part.setActive(false, ["HALF", "WHOLE"])).toThrow("PART is needed for HALF, WHOLE.");
    part.setActive(false, []);
    expect(brokenRule(() => shop.product("OTHER", [[part, 1]]))).toBe("product_inactive");
    expect(brokenRule(() => part.setActive(false, []))).toBe("product_already_inactive");
    part.setActive(true, []);
    part.ensureActive();
  });

  it("can't use an inactive material", () => {
    const steel = shop.material("STEEL", 10);
    expect(brokenRule(() => steel.setActive(false, ["PART"]))).toBe("in_use");
    steel.setActive(false, []);
    expect(brokenRule(() => shop.product("PART", [[steel, 1]]))).toBe("material_inactive");
  });
});
