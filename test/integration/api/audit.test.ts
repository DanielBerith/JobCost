import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records every status of a job", async () => {
    const { legId } = await t.api.leg();
    const { id } = await t.api.plan(legId);
    ok(await t.api.as("user2").jobStep(id, "start"));
    ok(await t.api.as("user3").jobStep(id, "complete", { quantityMade: 10 }));
    expect((await audit(`entityType=Job&entityId=${id}`)).map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from InProgress to Completed", "user3"],
      ["Status changed from Planned to InProgress", "user2"],
      ["Job created", "user1"],
    ]);
  });

  it("records what a new cost did to products", async () => {
    const { steelId, legId } = await t.api.leg();
    ok(await t.client.as("user4").put(`/api/materials/${steelId}/cost`, { cost: 12, reason: "New price list" }));
    const entries = await audit("actor=user4&action=updated");
    expect(entries.map((e) => [e.entityType, e.entityId, e.changes.cost])).toEqual([
      ["Product", String(legId), { from: 50, to: 54 }],
      ["Material", String(steelId), { from: 10, to: 12 }],
    ]);
  });

  it("keeps removed labour", async () => {
    const { legId } = await t.api.leg();
    const { id, operations } = await t.api.start(legId);
    const { body } = await t.api.postLabour(id, { operationId: operations[0].id, hours: 3 });
    await t.client.delete(`/api/labour/${body.id}`);
    const [removed] = await audit("entityType=LabourBooking&action=deleted");
    expect(removed).toMatchObject({ entityId: String(body.id), actor: "user1", changes: { hours: 3 } });
  });

  it("filters by actor and time, and checks its filters", async () => {
    await t.api.material();
    t.goTo("2026-03-18");
    await t.api.as("user8").material("PAINT");
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-03-17")).map((e) => e.actor)).toEqual(["user8"]);
    expect((await audit("entityType=Material&to=2026-03-17")).map((e) => e.actor)).toEqual(["user1"]);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("calls a request without an actor anonymous", async () => {
    const payload = { code: "GLUE", name: "Glue", unit: "l", cost: 1 };
    const response = await t.app.server.inject({ method: "POST", url: "/api/materials", payload });
    expect(response.statusCode).toBe(201);
    expect((await audit("actor=anonymous")).map((e) => e.summary)).toEqual(["Material created"]);
  });
});
