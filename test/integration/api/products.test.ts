import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("products", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are created empty and filled with components and operations", async () => {
    const response = await t.client.post("/api/products", { code: "leg", name: "Table leg", overheadPercent: 50 });
    const leg = created(response);
    expect(leg).toEqual({
      id: 1,
      code: "LEG",
      name: "Table leg",
      overheadPercent: 50,
      cost: 0,
      isActive: true,
      components: [],
      operations: [],
    });
    expect(response.location).toBe("/api/products/1");
    const { id } = await t.api.material();
    const withSteel = await t.api.component(leg.id, { materialId: id, quantity: 2, scrapPercent: 10 });
    expect(withSteel.components).toEqual([{ id: 1, code: "STEEL", materialId: id, subAssemblyId: null, quantity: 2, scrapPercent: 10 }]);
    expect((await t.api.operation(leg.id, 30, 40)).cost).toBe(52);
    problem(await t.client.post("/api/products", { code: "LEG", name: "Again" }), 409);
  });

  it("get a new cost with every change", async () => {
    const { legId } = await t.api.leg();
    const { components, operations } = await t.client.getOk(`/api/products/${legId}`);
    const url = `/api/products/${legId}`;
    expect(await t.api.costOf(legId)).toBe(50);
    const component = `${url}/components/${components[0].id}`;
    const operation = `${url}/operations/${operations[0].id}`;
    expect(ok(await t.client.put(component, { quantity: 3 })).cost).toBe(60);
    expect(ok(await t.client.put(operation, { name: "Welding", minutes: 60, hourlyRate: 40 })).cost).toBe(90);
    expect(ok(await t.client.put(url, { name: "Leg", overheadPercent: 0 })).cost).toBe(70);
    expect(ok(await t.client.delete(component)).cost).toBe(40);
    expect(ok(await t.client.delete(operation)).cost).toBe(0);
    problem(await t.client.delete(operation), 422);
  });

  it("have sub-assemblies, but never themselves", async () => {
    const { legId } = await t.api.leg();
    const { id: tableId } = await t.api.product("TABLE");
    expect((await t.api.component(tableId, { subAssemblyId: legId, quantity: 4 })).cost).toBe(200);
    expect(problem(await t.api.postComponent(legId, { subAssemblyId: tableId }), 422)).toMatchObject({
      code: "circular_reference",
      path: ["TABLE", "LEG"],
    });
    expect(await t.api.costOf(legId)).toBe(50);
    expect(await t.client.getOk(`/api/products/${tableId}/cost`)).toMatchObject({
      productId: tableId,
      materials: 80,
      labour: 80,
      overhead: 40,
      total: 200,
      components: [{ code: "LEG", quantity: 4, cost: 200, components: [{ code: "STEEL", quantity: 2, cost: 20 }] }],
    });
    expect(await t.client.getOk(`/api/products/${legId}/where-used`)).toEqual([
      { productId: tableId, productCode: "TABLE", quantity: 4, isDirect: true },
    ]);
  });

  it("take either a material or a sub-assembly as a component", async () => {
    const { steelId, legId } = await t.api.leg();
    for (const wrong of [{}, { materialId: steelId, subAssemblyId: legId }]) {
      expect(fieldErrors(problem(await t.api.postComponent(legId, wrong), 400), "materialId")).toEqual([
        "Give either a material or a sub-assembly.",
      ]);
    }
    problem(await t.api.postComponent(legId, { materialId: 99 }), 404);
    expect(problem(await t.api.postComponent(legId, { materialId: steelId }), 422).code).toBe("duplicate_component");
    expect(
      Object.keys(problem(await t.api.postComponent(legId, { materialId: steelId, quantity: 0, scrapPercent: 101 }), 400).errors),
    ).toEqual(["quantity", "scrapPercent"]);
  });

  it("show what a quantity takes, also as CSV", async () => {
    const { steelId, legId } = await t.api.leg();
    expect(await t.client.getOk(`/api/products/${legId}/requirements?quantity=10`)).toEqual({
      productId: legId,
      quantity: 10,
      cost: { materials: 200, labour: 200, overhead: 100, total: 500 },
      materials: [{ materialId: steelId, code: "STEEL", name: "Material STEEL", unit: "kg", quantity: 20, cost: 200 }],
      operations: [{ productId: legId, name: "Welding", hours: 5, hourlyRate: 40, overheadPercent: 50 }],
    });
    const response = await t.app.server.inject({ method: "GET", url: `/api/products/${legId}/requirements/export` });
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.body).toBe("Material,Name,Quantity,Unit,Cost\r\nSTEEL,Material STEEL,2,kg,20\r\n");
  });

  it("are copied with everything in them", async () => {
    const { legId } = await t.api.leg();
    const copy = created(await t.client.post(`/api/products/${legId}/copy`, { code: "LEG-2", name: "Long leg" }));
    expect(copy).toMatchObject({ code: "LEG-2", name: "Long leg", overheadPercent: 50, cost: 50 });
    expect([copy.components.length, copy.operations.length]).toEqual([1, 1]);
    problem(await t.client.post(`/api/products/${legId}/copy`, { code: "LEG-2", name: "Again" }), 409);
  });

  it("stay active as long as another product needs them", async () => {
    const { steelId, legId } = await t.api.leg();
    const { id: tableId } = await t.api.product("TABLE");
    await t.api.component(tableId, { subAssemblyId: legId });
    const deactivate = (kind: string, id: number) => t.client.post(`/api/${kind}/${id}/deactivate`);
    expect(problem(await deactivate("products", legId), 422)).toMatchObject({ code: "in_use", products: ["TABLE"] });
    expect(problem(await deactivate("materials", steelId), 422).detail).toBe("STEEL is needed for LEG.");
    ok(await deactivate("products", tableId));
    ok(await deactivate("products", legId));
    ok(await deactivate("materials", steelId));
    const codes = async (query: string) => (await t.client.getOk(`/api/products?${query}`)).items.map((product: any) => product.code);
    expect(await codes("isActive=false")).toEqual(["LEG", "TABLE"]);
    expect(ok(await t.client.post(`/api/products/${legId}/activate`)).isActive).toBe(true);
    expect(await codes("isActive=true")).toEqual(["LEG"]);
    expect(await codes("search=tab")).toEqual(["TABLE"]);
  });
});
