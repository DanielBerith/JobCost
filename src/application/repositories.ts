import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { LabourBooking, MaterialIssue } from "../domain/jobs/bookings.js";
import type { Job, JobStatus } from "../domain/jobs/job.js";
import type { Material } from "../domain/materials/material.js";
import type { CostChange, ItemKind } from "../domain/products/cost-change.js";
import type { Product } from "../domain/products/product.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { Transaction, UnitOfWork } from "./common/ports.js";

export interface ItemFilter extends PageRequest {
  search?: string | undefined;
  isActive?: boolean | undefined;
}

export interface MaterialRepository {
  get(id: number): Material | undefined;
  codeTaken(code: string): boolean;
  all(): ReadonlyMap<number, Material>;
  list(filter: ItemFilter): Paged<Material>;
  add(material: Material): Material;
}

export interface ProductRepository {
  get(id: number): Product | undefined;
  codeTaken(code: string): boolean;
  all(): ReadonlyMap<number, Product>;
  list(filter: ItemFilter): Paged<Product>;
  add(product: Product): Product;
}

export interface CostChangeFilter extends PageRequest {
  kind?: ItemKind | undefined;
  itemId?: number | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface CostChangeRepository {
  list(filter: CostChangeFilter): Paged<CostChange>;
  add(change: CostChange): CostChange;
}

export interface JobFilter extends PageRequest {
  search?: string | undefined;
  productId?: number | undefined;
  status?: JobStatus | undefined;
  isOverEstimate?: boolean | undefined;
  dueBy?: DateOnly | undefined;
}

export interface ProductJobCosts {
  productId: number;
  jobs: number;
  quantityMade: number;
  estimatedCost: number;
  actualCost: number;
}

export interface JobRepository {
  get(id: number): Job | undefined;
  count(): number;
  list(filter: JobFilter): Paged<Job>;
  /** Totals of the jobs that were completed in a period. */
  costsByProduct(from: DateOnly, to: DateOnly): ProductJobCosts[];
  add(job: Job): Job;
}

export interface IssueFilter extends PageRequest {
  jobId?: number | undefined;
  materialId?: number | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface IssueRepository {
  ofJob(jobId: number): MaterialIssue[];
  list(filter: IssueFilter): Paged<MaterialIssue>;
  add(issue: MaterialIssue): MaterialIssue;
}

export interface LabourFilter extends PageRequest {
  jobId?: number | undefined;
  worker?: string | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface LabourRepository {
  get(id: number): LabourBooking | undefined;
  ofJob(jobId: number): LabourBooking[];
  list(filter: LabourFilter): Paged<LabourBooking>;
  add(booking: LabourBooking): LabourBooking;
  remove(booking: LabourBooking): void;
}

export interface Repositories extends AuditRepositories {
  materials: MaterialRepository;
  products: ProductRepository;
  costChanges: CostChangeRepository;
  jobs: JobRepository;
  issues: IssueRepository;
  labour: LabourRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;
export type Tx = Transaction<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}
