import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("materials", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const history = async (query = ""): Promise<any[]> => (await t.client.getOk(`/api/cost-changes?${query}`)).items;

  it("are created, renamed and listed", async () => {
    const response = await t.client.post("/api/materials", { code: "steel", name: "Steel", unit: "kg", cost: 2.4567 });
    expect(created(response)).toEqual({ id: 1, code: "STEEL", name: "Steel", unit: "kg", cost: 2.4567, isActive: true });
    expect(response.location).toBe("/api/materials/1");
    expect(ok(await t.client.put("/api/materials/1", { name: "Steel S235" })).name).toBe("Steel S235");
    problem(await t.client.post("/api/materials", { code: "STEEL", name: "Steel", unit: "kg", cost: 1 }), 409);
    const errors = problem(await t.client.post("/api/materials", { code: "A B", name: "", unit: "kg", cost: -1 }), 400).errors;
    expect(Object.keys(errors)).toEqual(["code", "name", "cost"]);
    await t.api.material("PAINT");
    expect((await t.client.getOk("/api/materials?search=s235")).items).toHaveLength(1);
    expect((await t.client.getOk("/api/materials?isActive=true&pageSize=1")).totalPages).toBe(2);
  });

  it("change the cost of every product that uses them", async () => {
    const { steelId, legId } = await t.api.leg();
    const { id: tableId } = await t.api.product("TABLE");
    await t.api.component(tableId, { subAssemblyId: legId, quantity: 4 });
    const { id: otherId } = await t.api.product("OTHER");
    t.goTo("2026-03-20");
    t.events.clear();
    const changes = ok(await t.client.put(`/api/materials/${steelId}/cost`, { cost: 12, reason: "New price list" }));
    expect(changes.map((change: any) => [change.kind, change.code, change.oldCost, change.newCost, change.reason])).toEqual([
      ["Material", "STEEL", 10, 12, "New price list"],
      ["Product", "LEG", 50, 54, "New price list (STEEL)"],
      ["Product", "TABLE", 200, 216, "New price list (STEEL)"],
    ]);
    expect([await t.api.costOf(legId), await t.api.costOf(tableId), await t.api.costOf(otherId)]).toEqual([54, 216, 0]);
    expect(t.events.received<any>("CostChanged").map((event) => event.code)).toEqual(["STEEL", "LEG", "TABLE"]);
    expect(await history("from=2026-03-20&kind=product")).toHaveLength(2);
    expect((await history(`kind=product&itemId=${tableId}`)).map((change) => change.newCost)).toEqual([216, 200]);
    expect(await history("to=2026-03-19&kind=material")).toEqual([]);
  });

  it("can get new costs together", async () => {
    const { steelId, legId } = await t.api.leg();
    const { id: paintId } = await t.api.material("PAINT", 5);
    await t.api.component(legId, { materialId: paintId });
    const change = (costs: object[]) => t.client.put("/api/material-costs", { reason: "New price list", costs });
    const changes = ok(
      await change([
        { materialId: steelId, cost: 11 },
        { materialId: paintId, cost: 6 },
      ]),
    );
    expect(changes.map((line: any) => [line.code, line.newCost])).toEqual([
      ["STEEL", 11],
      ["PAINT", 6],
      ["LEG", 58],
    ]);
    expect(ok(await change([{ materialId: steelId, cost: 11 }]))).toEqual([]);
    problem(
      await change([
        { materialId: steelId, cost: 20 },
        { materialId: 99, cost: 1 },
      ]),
      404,
    );
    expect(await t.api.costOf(legId)).toBe(58);
    expect(fieldErrors(problem(await change([]), 400), "costs")).toEqual(["Give at least one cost."]);
  });

  it("can be replaced in every product", async () => {
    const { steelId, legId } = await t.api.leg();
    const { id: barId } = await t.api.product("BAR");
    await t.api.component(barId, { materialId: steelId, quantity: 3, scrapPercent: 50 });
    const { id: brassId } = await t.api.material("BRASS", 14);
    const replace = (by: number) => t.client.post(`/api/materials/${steelId}/replace`, { materialId: by });
    expect(ok(await replace(brassId)).map((change: any) => [change.code, change.newCost, change.reason])).toEqual([
      ["LEG", 58, "STEEL replaced by BRASS"],
      ["BAR", 63, "STEEL replaced by BRASS"],
    ]);
    expect((await t.client.getOk(`/api/products/${barId}`)).components).toMatchObject([{ code: "BRASS", quantity: 3, scrapPercent: 50 }]);
    expect(ok(await t.client.post(`/api/materials/${steelId}/deactivate`)).isActive).toBe(false);
    expect(ok(await replace(brassId))).toEqual([]);
    const back = await t.client.post(`/api/materials/${brassId}/replace`, { materialId: steelId });
    expect(problem(back, 422).code).toBe("material_inactive");
    expect(await t.api.costOf(legId)).toBe(58);
  });

  it("can't be replaced by something a product already has", async () => {
    const { steelId, legId } = await t.api.leg();
    const { id: paintId } = await t.api.material("PAINT", 5);
    await t.api.component(legId, { materialId: paintId });
    for (const by of [paintId, steelId]) {
      expect(problem(await t.client.post(`/api/materials/${steelId}/replace`, { materialId: by }), 422).code).toBe("duplicate_component");
    }
  });

  it("show what another cost would do without changing anything", async () => {
    const { steelId, legId } = await t.api.leg();
    const url = `/api/materials/${steelId}/cost-preview`;
    expect(await t.client.getOk(`${url}?cost=9.5`)).toEqual([
      { productId: legId, productCode: "LEG", oldCost: 50, newCost: 49, difference: -1 },
    ]);
    expect(await t.client.getOk(`${url}?cost=10`)).toEqual([]);
    expect(fieldErrors(problem(await t.client.get(url), 400), "cost")).toEqual(["Required."]);
    expect(await t.api.costOf(legId)).toBe(50);
    expect(await t.client.getOk(`/api/materials/${steelId}/where-used`)).toEqual([
      { productId: legId, productCode: "LEG", quantity: 2, isDirect: true },
    ]);
  });
});
