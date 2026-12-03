import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const statuses = (responses: { status: number }[]) => responses.map((response) => response.status).sort();

  it("can't make two products need each other", async () => {
    const [{ id: a }, { id: b }] = [await t.api.product("A"), await t.api.product("B")];
    const responses = await Promise.all([t.api.postComponent(a, { subAssemblyId: b }), t.api.postComponent(b, { subAssemblyId: a })]);
    expect(statuses(responses)).toEqual([200, 422]);
  });

  it("give every job its own number", async () => {
    const { legId } = await t.api.leg();
    const jobs = await Promise.all([1, 2, 3].map(() => t.api.plan(legId)));
    expect(jobs.map((job) => job.number).sort()).toEqual(["JOB-00001", "JOB-00002", "JOB-00003"]);
  });

  it("all count for the cost of a job", async () => {
    const { steelId, legId } = await t.api.leg();
    const { id } = await t.api.start(legId);
    await Promise.all([1, 2, 3].map((quantity) => t.api.moveMaterial(id, "issues", steelId, quantity)));
    expect((await t.client.getOk(`/api/jobs/${id}`)).actualCost).toBe(60);
  });
});
