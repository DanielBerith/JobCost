import { beforeEach, describe, expect, it } from "vitest";
import { LabourBooking, MaterialIssue } from "../../../src/domain/jobs/bookings.js";
import { Job, JobStatuses } from "../../../src/domain/jobs/job.js";
import { actualCostOf, labourVariances, materialVariances, varianceOf } from "../../../src/domain/jobs/job-costs.js";
import type { Material } from "../../../src/domain/materials/material.js";
import type { Product } from "../../../src/domain/products/product.js";
import { brokenRule, Now, on, Workshop } from "../support/test-data.js";

describe("a job", () => {
  let shop: Workshop;
  let steel: Material;
  let product: Product;
  let job: Job;

  beforeEach(() => {
    shop = new Workshop();
    steel = shop.material("STEEL", 10);
    product = shop.product("LEG", [[steel, 2]], [[30, 40]], 50);
    job = shop.job(product, 10);
  });

  const start = () => job.start(Now);
  const issue = (quantity: number, material = steel) => MaterialIssue.issue(job, material, quantity, "user1", Now);
  const book = (hours: number, hourlyRate: number | null = null, workedOn = "2026-03-16") => {
    const details = { worker: "Employee 001", workedOn, hours, hourlyRate };
    return LabourBooking.book(job, job.operations[0]?.id ?? 0, details, "user1", Now);
  };

  it("is estimated when it is planned", () => {
    expect(job.state).toMatchObject({ number: "JOB-00001", status: "Planned", quantity: 10, estimatedCost: 500, actualCost: 0 });
    steel.setCost(12);
    expect(job.state.estimatedCost).toBe(500);
    job.change({ quantity: 20, dueOn: "2026-04-01" }, shop.book.requirements(product.id, 20));
    expect(job.state).toMatchObject({ quantity: 20, dueOn: "2026-04-01", estimatedCost: 1_080 });
  });

  it("keeps its estimate once it started", () => {
    start();
    expect(brokenRule(() => job.change({ quantity: 20, dueOn: null }, shop.book.requirements(product.id, 20)))).toBe("job_started");
  });

  it("needs an active product with something to do", () => {
    expect(brokenRule(() => shop.job(shop.product("EMPTY", []), 1))).toBe("nothing_needed");
    product.setActive(false, []);
    expect(brokenRule(() => shop.job(product, 1))).toBe("product_inactive");
  });

  it("goes from planned to closed", () => {
    start();
    job.complete(9, on("2026-03-20"));
    expect(job.state).toMatchObject({ status: "Completed", startedOn: "2026-03-16", completedOn: "2026-03-20", quantityMade: 9 });
    expect(job.dequeueEvents()).toMatchObject([{ type: "JobCompleted", jobNumber: "JOB-00001", quantityMade: 9, actualCost: 0 }]);
    job.close();
    expect(job.state.status).toBe("Closed");
  });

  it.each([
    ["Planned", "Completed"],
    ["InProgress", "Planned"],
    ["InProgress", "Closed"],
    ["Completed", "InProgress"],
    ["Closed", "Planned"],
  ] as const)("can't go from %s to %s", (from, to) => {
    expect(() => Job.Transitions.ensureCanTransition(from, to)).toThrow(`Job cannot move from ${from} to ${to}.`);
    expect(JobStatuses).toContain(from);
  });

  it("takes costs between its start and its closing", () => {
    expect(brokenRule(() => issue(1))).toBe("job_not_open");
    expect(brokenRule(() => book(1))).toBe("job_not_open");
    start();
    issue(1);
    job.complete(10, Now);
    book(1);
    job.close();
    expect(brokenRule(() => issue(1))).toBe("job_not_open");
  });

  it("gets materials at the cost of that moment", () => {
    start();
    const first = issue(5);
    steel.setCost(16);
    const second = issue(10);
    expect([first.state.unitCost, second.state.unitCost]).toEqual([10, 16]);
    const back = MaterialIssue.takeBack(job, steel, [first, second], 3, "user2", Now);
    expect(back.state).toMatchObject({ quantity: -3, unitCost: 14, issuedOn: "2026-03-16", issuedBy: "user2" });
    expect(() => MaterialIssue.takeBack(job, steel, [first, second, back], 13, "user2", Now)).toThrow(
      "JOB-00001 has 12 piece of STEEL, not 13.",
    );
    expect(brokenRule(() => MaterialIssue.takeBack(job, shop.material("OTHER", 1), [first], 1, "user2", Now))).toBe("not_issued");
  });

  it("gets hours at the rate of the operation, or another one", () => {
    start();
    expect(book(2).state).toMatchObject({ worker: "Employee 001", hours: 2, hourlyRate: 40, overheadPercent: 50 });
    expect(book(2, 60).state.hourlyRate).toBe(60);
    expect(brokenRule(() => book(2, null, "2026-03-15"))).toBe("outside_job");
    expect(brokenRule(() => book(2, null, "2026-03-17"))).toBe("outside_job");
    const details = { worker: "Employee 001", workedOn: "2026-03-16", hours: 1, hourlyRate: null };
    expect(brokenRule(() => LabourBooking.book(job, 99_999, details, "user1", Now))).toBe("unknown_operation");
  });

  it("announces once that it costs more than estimated", () => {
    start();
    job.setActualCost(500, Now);
    expect(job.dequeueEvents()).toEqual([]);
    job.setActualCost(500.01, Now);
    job.setActualCost(600, Now);
    expect(job.dequeueEvents()).toEqual([
      { type: "JobOverEstimate", occurredAt: Now, jobId: job.id, jobNumber: "JOB-00001", estimatedCost: 500, actualCost: 500.01 },
    ]);
    job.setActualCost(400, Now);
    expect(job.state.isOverEstimate).toBe(false);
  });

  it("compares what it took with the estimate", () => {
    const paint = shop.material("PAINT", 5);
    start();
    const issues = [issue(20), issue(2, paint)];
    steel.setCost(15);
    issues.push(issue(4));
    const bookings = [book(4), book(2, 50)];
    expect(actualCostOf(issues, bookings)).toEqual({ materials: 270, labour: 260, overhead: 130, total: 660 });
    expect(materialVariances(job, issues)).toEqual([
      {
        materialId: steel.id,
        estimatedQuantity: 20,
        estimatedCost: 200,
        actualQuantity: 24,
        actualCost: 260,
        quantityVariance: 40,
        priceVariance: 20,
        variance: 60,
      },
      expect.objectContaining({ materialId: paint.id, estimatedCost: 0, actualCost: 10, quantityVariance: 10, priceVariance: 0 }),
    ]);
    expect(labourVariances(job, bookings)).toMatchObject([
      { name: "Step 1", estimatedQuantity: 5, actualQuantity: 6, quantityVariance: 40, priceVariance: 20, variance: 60 },
    ]);
  });
});

describe("a variance", () => {
  it.each([
    ["nothing booked yet", { quantity: 10, price: 2 }, [], [-20, 0, -20]],
    ["less at a higher price", { quantity: 10, price: 2 }, [{ quantity: 8, price: 3 }], [-4, 8, 4]],
    [
      "everything taken back",
      undefined,
      [
        { quantity: 2, price: 3 },
        { quantity: -2, price: 3 },
      ],
      [0, 0, 0],
    ],
  ])("with %s", (_name, estimated, booked, expected) => {
    const { quantityVariance, priceVariance, variance } = varianceOf(estimated, booked);
    expect([quantityVariance, priceVariance, variance]).toEqual(expected);
  });
});
