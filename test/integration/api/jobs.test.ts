import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("jobs", () => {
  let t: TestApp;
  let steelId: number;
  let legId: number;

  beforeEach(async () => {
    t = await startApp();
    ({ steelId, legId } = await t.api.leg());
  });

  afterEach(async () => {
    await t.close();
  });

  const actualCost = async (id: number): Promise<number> => (await t.client.getOk(`/api/jobs/${id}`)).actualCost;

  it("are planned with an estimate", async () => {
    const response = await t.client.post("/api/jobs", { productId: legId, quantity: 10, dueOn: "2026-04-01" });
    const job = created(response);
    expect(response.location).toBe(`/api/jobs/${job.id}`);
    expect(job).toEqual({
      id: 1,
      number: "JOB-00001",
      productId: legId,
      productCode: "LEG",
      quantity: 10,
      dueOn: "2026-04-01",
      status: "Planned",
      estimatedCost: 500,
      actualCost: 0,
      isOverEstimate: false,
      startedOn: null,
      completedOn: null,
      quantityMade: null,
      materials: [{ materialId: steelId, materialCode: "STEEL", quantity: 20, unitCost: 10 }],
      operations: [{ id: 1, productId: legId, name: "Welding", hours: 5, hourlyRate: 40, overheadPercent: 50 }],
    });
    ok(await t.client.put(`/api/materials/${steelId}/cost`, { cost: 12, reason: "New price list" }));
    expect((await t.client.getOk("/api/jobs/1")).estimatedCost).toBe(500);
    expect(ok(await t.client.put("/api/jobs/1", { quantity: 5 }))).toMatchObject({ quantity: 5, dueOn: null, estimatedCost: 270 });
    const { id } = await t.api.product("EMPTY");
    expect(problem(await t.client.post("/api/jobs", { productId: id, quantity: 1 }), 422).code).toBe("nothing_needed");
  });

  it("go through every status", async () => {
    const { id } = await t.api.plan(legId);
    problem(await t.api.jobStep(id, "complete", { quantityMade: 1 }), 409);
    expect(ok(await t.api.jobStep(id, "start"))).toMatchObject({ status: "InProgress", startedOn: "2026-03-16" });
    expect(problem(await t.client.put(`/api/jobs/${id}`, { quantity: 5 }), 422).code).toBe("job_started");
    problem(await t.api.jobStep(id, "close"), 409);
    t.goTo("2026-03-20");
    const completed = ok(await t.api.jobStep(id, "complete", { quantityMade: 9 }));
    expect(completed).toMatchObject({ status: "Completed", completedOn: "2026-03-20", quantityMade: 9 });
    expect(t.events.received("JobCompleted")).toMatchObject([{ jobNumber: "JOB-00001", quantityMade: 9 }]);
    expect(ok(await t.api.jobStep(id, "close")).status).toBe("Closed");
    expect(problem(await t.api.moveMaterial(id, "issues", steelId, 1), 422).code).toBe("job_not_open");
  });

  it("collect the cost of materials and labour", async () => {
    const { id, operations } = await t.api.start(legId);
    const operationId = operations[0].id;
    expect(created(await t.api.moveMaterial(id, "issues", steelId, 25))).toEqual({
      id: 1,
      jobId: id,
      jobNumber: "JOB-00001",
      materialId: steelId,
      materialCode: "STEEL",
      quantity: 25,
      unitCost: 10,
      issuedOn: "2026-03-16",
      issuedBy: "user1",
    });
    expect(created(await t.api.moveMaterial(id, "returns", steelId, 3)).quantity).toBe(-3);
    expect(problem(await t.api.moveMaterial(id, "returns", steelId, 23), 422).code).toBe("not_issued");
    const booking = created(await t.api.postLabour(id, { operationId, hours: 4 }));
    expect(booking).toMatchObject({ jobNumber: "JOB-00001", operation: "Welding", worker: "Employee 001", hourlyRate: 40 });
    expect(await actualCost(id)).toBe(460);
    created(await t.api.postLabour(id, { operationId, hours: 1, hourlyRate: 60 }));
    expect(await actualCost(id)).toBe(550);
    expect(t.events.received("JobOverEstimate")).toMatchObject([{ jobNumber: "JOB-00001", estimatedCost: 500, actualCost: 550 }]);
    expect((await t.client.delete(`/api/labour/${booking.id}`)).status).toBe(204);
    expect(await actualCost(id)).toBe(310);
    problem(await t.client.delete(`/api/labour/${booking.id}`), 404);
    expect(problem(await t.api.postLabour(id, { operationId: 99 }), 422).code).toBe("unknown_operation");
    expect(problem(await t.api.postLabour(id, { operationId, workedOn: "2026-03-17" }), 422).code).toBe("outside_job");
  });

  it("report their variance", async () => {
    const { id, operations } = await t.api.start(legId);
    created(await t.api.moveMaterial(id, "issues", steelId, 20));
    ok(await t.client.put(`/api/materials/${steelId}/cost`, { cost: 15, reason: "New price list" }));
    created(await t.api.moveMaterial(id, "issues", steelId, 2));
    created(await t.api.postLabour(id, { operationId: operations[0].id, hours: 6 }));
    expect((await t.client.getOk(`/api/jobs/${id}/variance`)).actualUnitCost).toBeNull();
    ok(await t.api.jobStep(id, "complete", { quantityMade: 8 }));
    expect(await t.client.getOk(`/api/jobs/${id}/variance`)).toEqual({
      jobId: id,
      number: "JOB-00001",
      estimated: { materials: 200, labour: 200, overhead: 100, total: 500 },
      actual: { materials: 230, labour: 240, overhead: 120, total: 590 },
      variance: { materials: 30, labour: 40, overhead: 20, total: 90 },
      variancePercent: 18,
      estimatedUnitCost: 50,
      actualUnitCost: 73.75,
      materials: [
        {
          materialId: steelId,
          materialCode: "STEEL",
          estimatedQuantity: 20,
          estimatedCost: 200,
          actualQuantity: 22,
          actualCost: 230,
          quantityVariance: 20,
          priceVariance: 10,
          variance: 30,
        },
      ],
      labour: [expect.objectContaining({ name: "Welding", estimatedQuantity: 5, actualQuantity: 6, variance: 40 })],
    });
  });

  it("are totalled per product for a period", async () => {
    const complete = async (quantity: number, issued: number, date: string) => {
      const { id } = await t.api.start(legId, quantity);
      created(await t.api.moveMaterial(id, "issues", steelId, issued));
      t.goTo(date);
      ok(await t.api.jobStep(id, "complete", { quantityMade: quantity }));
    };
    await complete(1, 3, "2026-03-17");
    await complete(2, 12, "2026-03-18");
    await complete(4, 1, "2026-03-25");
    await t.api.start(legId);
    const costs = async (query: string) => (await t.client.getOk(`/api/job-costs?${query}`)).items;
    expect(await costs("to=2026-03-18")).toEqual([
      { productId: legId, productCode: "LEG", jobs: 2, quantityMade: 3, estimatedCost: 150, actualCost: 150, variance: 0 },
    ]);
    expect(await costs("from=2026-03-25")).toMatchObject([{ jobs: 1, variance: -190 }]);
    expect(await costs("from=2026-03-19&to=2026-03-24")).toEqual([]);
  });

  it("are filtered, like their bookings", async () => {
    const { id, operations } = await t.api.start(legId);
    created(await t.api.moveMaterial(id, "issues", steelId, 60));
    created(await t.api.postLabour(id, { operationId: operations[0].id }));
    await t.api.plan(legId, 1, "2026-04-01");
    await t.api.plan(legId, 1, "2026-05-01");
    const ids = async (path: string) => (await t.client.getOk(`/api/${path}`)).items.map((item: any) => item.id);
    expect(await ids("jobs")).toEqual([3, 2, 1]);
    expect(await ids("jobs?status=planned")).toEqual([3, 2]);
    expect(await ids("jobs?dueBy=2026-04-15")).toEqual([2]);
    expect(await ids("jobs?isOverEstimate=true")).toEqual([1]);
    expect(await ids("jobs?search=00003")).toEqual([3]);
    expect(await ids("jobs?productId=99")).toEqual([]);
    expect(await ids(`material-issues?jobId=${id}&materialId=${steelId}&from=2026-03-16&to=2026-03-16`)).toEqual([1]);
    expect(await ids("material-issues?to=2026-03-15")).toEqual([]);
    expect(await ids(`labour?jobId=${id}&worker=employee 001&from=2026-03-16&to=2026-03-16`)).toEqual([1]);
    expect(await ids("labour?worker=employee")).toEqual([]);
  });
});
