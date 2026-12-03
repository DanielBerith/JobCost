import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/materials/99999",
    "/api/materials/99999/where-used",
    "/api/materials/99999/cost-preview?cost=1",
    "/api/materials/abc",
    "/api/products/99999",
    "/api/products/99999/cost",
    "/api/products/99999/requirements",
    "/api/jobs/99999",
    "/api/jobs/99999/variance",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/materials", '{"code":'],
    ["/api/jobs", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/materials", "code=STEEL", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/materials?isActive=maybe", "isActive"],
    ["/api/products/1/requirements?quantity=0", "quantity"],
    ["/api/cost-changes?kind=Job", "kind"],
    ["/api/cost-changes?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/jobs?status=Lost", "status"],
    ["/api/jobs?dueBy=2026-02-30", "dueBy"],
    ["/api/job-costs?pageSize=101", "pageSize"],
    ["/api/material-issues?jobId=0", "jobId"],
    ["/api/labour?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const { id } = await t.api.product();
    expect(problem(await t.client.delete(`/api/products/${id}/components/7`), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "unknown_component",
      detail: "Product LEG has no component 7.",
    });
  });
});
