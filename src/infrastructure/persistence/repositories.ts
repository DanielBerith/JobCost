import { and, asc, between, count, desc, eq, gte, inArray, isNotNull, lte, sum, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  IssueFilter,
  IssueRepository,
  JobFilter,
  JobRepository,
  LabourFilter,
  LabourRepository,
  ProductJobCosts,
  Repositories,
} from "../../application/repositories.js";
import type { DateOnly } from "../../domain/common/dates.js";
import { round } from "../../domain/common/numbers.js";
import { LabourBooking, MaterialIssue } from "../../domain/jobs/bookings.js";
import type { Job } from "../../domain/jobs/job.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import { issueMapping, jobMapping, labourMapping, restoreJob } from "./mappings.js";
import { SqliteCostChangeRepository, SqliteMaterialRepository, SqliteProductRepository } from "./product-repositories.js";
import { allOf, contains, countRows, equalsIgnoringCase, groupBy, Repository } from "./repository.js";
import { jobs, labourBookings, materialIssues, plannedMaterials, plannedOperations } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

export class SqliteJobRepository extends Repository<Job> implements JobRepository {
  protected readonly mapping = jobMapping;

  get(id: number): Job | undefined {
    return this.#restore(this.db.select().from(jobs).where(eq(jobs.id, id)).all())[0];
  }

  count(): number {
    return countRows(this.db, jobs, undefined);
  }

  list(filter: JobFilter): Paged<Job> {
    const j = jobs;
    const condition = allOf([
      filter.search ? contains(j.number, filter.search) : undefined,
      filter.productId === undefined ? undefined : eq(j.productId, filter.productId),
      filter.status === undefined ? undefined : eq(j.status, filter.status),
      filter.isOverEstimate === undefined ? undefined : eq(j.isOverEstimate, filter.isOverEstimate),
      filter.dueBy === undefined ? undefined : lte(j.dueOn, filter.dueBy),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(j).where(condition).orderBy(desc(j.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, j, condition));
  }

  costsByProduct(from: DateOnly, to: DateOnly): ProductJobCosts[] {
    const j = jobs;
    const rows = this.db
      .select({
        productId: j.productId,
        jobs: count(),
        quantityMade: sum(j.quantityMade).mapWith(Number),
        estimatedCost: sum(j.estimatedCost).mapWith(Number),
        actualCost: sum(j.actualCost).mapWith(Number),
      })
      .from(j)
      .where(and(isNotNull(j.completedOn), between(j.completedOn, from, to)))
      .groupBy(j.productId)
      .orderBy(asc(j.productId))
      .all();
    return rows.map((row) => ({ ...row, estimatedCost: round(row.estimatedCost), actualCost: round(row.actualCost) }));
  }

  #restore(rows: readonly (typeof jobs.$inferSelect)[]): Job[] {
    const [m, o] = [plannedMaterials, plannedOperations];
    const ids = rows.map((row) => row.id);
    const needed = groupBy(this.db.select().from(m).where(inArray(m.jobId, ids)).orderBy(asc(m.id)).all(), (row) => row.jobId);
    const steps = groupBy(this.db.select().from(o).where(inArray(o.jobId, ids)).orderBy(asc(o.id)).all(), (row) => row.jobId);
    return rows.map((row) => this.loaded(row.id, () => restoreJob(row, needed.get(row.id) ?? [], steps.get(row.id) ?? [])));
  }
}

export class SqliteIssueRepository extends Repository<MaterialIssue> implements IssueRepository {
  protected readonly mapping = issueMapping;

  ofJob(jobId: number): MaterialIssue[] {
    return this.#restore(
      this.db.select().from(materialIssues).where(eq(materialIssues.jobId, jobId)).orderBy(asc(materialIssues.id)).all(),
    );
  }

  list(filter: IssueFilter): Paged<MaterialIssue> {
    const m = materialIssues;
    const condition = allOf([
      filter.jobId === undefined ? undefined : eq(m.jobId, filter.jobId),
      filter.materialId === undefined ? undefined : eq(m.materialId, filter.materialId),
      filter.from === undefined ? undefined : gte(m.issuedOn, filter.from),
      filter.to === undefined ? undefined : lte(m.issuedOn, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(m).where(condition).orderBy(desc(m.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, m, condition));
  }

  #restore(rows: readonly (typeof materialIssues.$inferSelect)[]): MaterialIssue[] {
    return rows.map((row) => this.loaded(row.id, () => MaterialIssue.restore(row)));
  }
}

export class SqliteLabourRepository extends Repository<LabourBooking> implements LabourRepository {
  protected readonly mapping = labourMapping;

  get(id: number): LabourBooking | undefined {
    return this.#find(eq(labourBookings.id, id))[0];
  }

  ofJob(jobId: number): LabourBooking[] {
    return this.#find(eq(labourBookings.jobId, jobId));
  }

  list(filter: LabourFilter): Paged<LabourBooking> {
    const l = labourBookings;
    const condition = allOf([
      filter.jobId === undefined ? undefined : eq(l.jobId, filter.jobId),
      filter.worker ? equalsIgnoringCase(l.worker, filter.worker) : undefined,
      filter.from === undefined ? undefined : gte(l.workedOn, filter.from),
      filter.to === undefined ? undefined : lte(l.workedOn, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(l).where(condition).orderBy(desc(l.workedOn), desc(l.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, l, condition));
  }

  #find(condition: SQL): LabourBooking[] {
    return this.#restore(this.db.select().from(labourBookings).where(condition).orderBy(asc(labourBookings.id)).all());
  }

  #restore(rows: readonly (typeof labourBookings.$inferSelect)[]): LabourBooking[] {
    return rows.map((row) => this.loaded(row.id, () => LabourBooking.restore(row)));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    materials: new SqliteMaterialRepository(context),
    products: new SqliteProductRepository(context),
    costChanges: new SqliteCostChangeRepository(context),
    jobs: new SqliteJobRepository(context),
    issues: new SqliteIssueRepository(context),
    labour: new SqliteLabourRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
