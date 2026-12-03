import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JobStatuses } from "../../../src/domain/jobs/job.js";
import { ItemKinds } from "../../../src/domain/products/cost-change.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({ seed: true });
  });

  afterAll(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(`${url}?pageSize=100`)).items;
  const distinct = (values: string[]) => [...new Set(values)].sort();

  it("has jobs in every status, below and above their estimate", async () => {
    const jobs = await items("/api/jobs");
    expect(distinct(jobs.map((job) => job.status))).toEqual([...JobStatuses].sort());
    expect(distinct(jobs.filter((job) => job.completedOn).map((job) => String(job.isOverEstimate)))).toEqual(["false", "true"]);
  });

  it("has a product with sub-assemblies, cost changes and returned material", async () => {
    const products = await items("/api/products");
    expect(products.some((product) => product.components.filter((c: any) => c.subAssemblyId !== null).length === 2)).toBe(true);
    expect(distinct((await items("/api/cost-changes")).map((change) => change.kind))).toEqual([...ItemKinds].sort());
    expect((await items("/api/material-issues")).some((issue) => issue.quantity < 0)).toBe(true);
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });

  it.each(["2026-01-01T00:00:00Z", "2028-02-29T23:59:00Z", "2027-12-31T06:00:00Z"])("loads on %s", async (now) => {
    const other = await startApp({ seed: true, now });
    expect((await other.client.getOk("/api/jobs")).totalCount).toBe(5);
    await other.close();
  });
});
