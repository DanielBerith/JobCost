import type { AggregateRoot } from "../../domain/common/entity.js";
import type { LabourBooking, MaterialIssue } from "../../domain/jobs/bookings.js";
import { Job, PlannedMaterial, PlannedOperation, type JobStatus } from "../../domain/jobs/job.js";
import type { Material } from "../../domain/materials/material.js";
import { CostChange, type ItemKind } from "../../domain/products/cost-change.js";
import { Component, Operation, Product } from "../../domain/products/product.js";
import type { AggregateMapping, ChildMapping, VersionedTable } from "./change-tracker.js";
import {
  components,
  costChanges,
  jobs,
  labourBookings,
  materialIssues,
  materials,
  operations,
  plannedMaterials,
  plannedOperations,
  products,
} from "./schema.js";

function mapping<A extends AggregateRoot & { state: { id: number; version: number } }>(
  entityType: string,
  table: VersionedTable,
  children: readonly ChildMapping<A>[] = [],
): AggregateMapping<A> {
  return {
    entityType,
    table,
    row: ({ state }) => {
      const { id: _id, version: _version, ...row } = state;
      return row;
    },
    children,
  };
}

export const materialMapping = mapping<Material>("Material", materials);
export const costChangeMapping = mapping<CostChange>("CostChange", costChanges);
export const issueMapping = mapping<MaterialIssue>("MaterialIssue", materialIssues);
export const labourMapping = mapping<LabourBooking>("LabourBooking", labourBookings);

export const productMapping = mapping<Product>("Product", products, [
  {
    entityType: "Component",
    table: components,
    rows: (product) => product.components.map((component) => ({ entity: component, row: { productId: product.id, ...component.state } })),
  },
  {
    entityType: "Operation",
    table: operations,
    rows: (product) => product.operations.map((operation) => ({ entity: operation, row: { productId: product.id, ...operation.state } })),
  },
]);

export const jobMapping = mapping<Job>("Job", jobs, [
  {
    entityType: "PlannedMaterial",
    table: plannedMaterials,
    rows: (job) => job.materials.map((material) => ({ entity: material, row: { jobId: job.id, ...material.state } })),
  },
  {
    entityType: "PlannedOperation",
    table: plannedOperations,
    rows: (job) => job.operations.map((operation) => ({ entity: operation, row: { jobId: job.id, ...operation.state } })),
  },
]);

export function restoreCostChange(row: typeof costChanges.$inferSelect): CostChange {
  return CostChange.restore({ ...row, kind: row.kind as ItemKind });
}

export function restoreProduct(
  row: typeof products.$inferSelect,
  parts: readonly (typeof components.$inferSelect)[],
  steps: readonly (typeof operations.$inferSelect)[],
): Product {
  return Product.restore(
    row,
    parts.map(({ id, productId: _product, ...state }) => new Component(id, state)),
    steps.map(({ id, productId: _product, ...state }) => new Operation(id, state)),
  );
}

export function restoreJob(
  row: typeof jobs.$inferSelect,
  needed: readonly (typeof plannedMaterials.$inferSelect)[],
  steps: readonly (typeof plannedOperations.$inferSelect)[],
): Job {
  return Job.restore(
    { ...row, status: row.status as JobStatus },
    needed.map(({ id, jobId: _job, ...state }) => new PlannedMaterial(id, state)),
    steps.map(({ id, jobId: _job, ...state }) => new PlannedOperation(id, state)),
  );
}
