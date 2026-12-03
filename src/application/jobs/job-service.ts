import { z } from "zod";
import { round } from "../../domain/common/numbers.js";
import { Job, JobStatuses, type JobState } from "../../domain/jobs/job.js";
import { actualCostOf, costOf, labourVariances, materialVariances, type Variance } from "../../domain/jobs/job-costs.js";
import type { CostParts, MaterialNeed, OperationNeed } from "../../domain/products/cost-book.js";
import { mapPage, pageOf, type Paged } from "../common/paging.js";
import { periodOf, periodQuery } from "../common/period.js";
import { id, integer, object, optionalDate, pagingShape, parse, query } from "../common/validation.js";
import { costBook } from "../products/costing.js";
import { materialWith } from "../products/material-service.js";
import { productWith } from "../products/product-service.js";
import { found, type AppUnitOfWork, type ProductJobCosts, type Tx } from "../repositories.js";

const details = { quantity: integer(1, Job.MaxQuantity), dueOn: optionalDate() };

const planRequest = object({ productId: id(), ...details });

const changeRequest = object(details);

const completeRequest = object({ quantityMade: integer(0, Job.MaxQuantity) });

const jobQuery = z.object({
  search: query.text(),
  productId: query.id(),
  status: query.oneOf(JobStatuses),
  isOverEstimate: query.boolean(),
  dueBy: query.date(),
  ...pagingShape,
});

const pageQuery = z.object(pagingShape);

export interface JobDto extends Omit<JobState, "version"> {
  productCode: string;
}

export interface JobDetailsDto extends JobDto {
  materials: (MaterialNeed & { materialCode: string })[];
  operations: (OperationNeed & { id: number })[];
}

export interface VarianceReportDto {
  jobId: number;
  number: string;
  estimated: CostParts;
  actual: CostParts;
  /** Positive when the job costs more than estimated. */
  variance: CostParts;
  variancePercent: number;
  estimatedUnitCost: number;
  /** Null as long as nothing was made. */
  actualUnitCost: number | null;
  materials: (Variance & { materialId: number; materialCode: string })[];
  labour: (Variance & { operationId: number; name: string })[];
}

export interface ProductJobCostsDto extends ProductJobCosts {
  productCode: string;
  variance: number;
}

export class JobService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<JobDto> {
    const filter = parse(jobQuery, input);
    return this.#uow.read((tx) => mapPage(tx.jobs.list(filter), (job) => jobDto(tx, job)));
  }

  get(id: number): JobDetailsDto {
    return this.#uow.read((tx) => detailsDto(tx, jobWith(tx, id)));
  }

  variance(id: number): VarianceReportDto {
    return this.#uow.read((tx) => varianceDto(tx, jobWith(tx, id)));
  }

  /** Estimated and actual costs per product, for the jobs that were completed in a period. */
  costsByProduct(input: unknown): Paged<ProductJobCostsDto> {
    const request = parse(periodQuery, input);
    const page = parse(pageQuery, input);
    return this.#uow.read((tx) => {
      const { from, to } = periodOf(request, tx.now);
      return mapPage(pageOf(tx.jobs.costsByProduct(from, to), page), (costs) => ({
        ...costs,
        productCode: productWith(tx, costs.productId).code,
        variance: round(costs.actualCost - costs.estimatedCost),
      }));
    });
  }

  plan(actor: string, input: unknown): Promise<JobDetailsDto> {
    const { productId, quantity, dueOn } = parse(planRequest, input);
    return this.#uow.write(actor, (tx) => {
      const product = productWith(tx, productId);
      const needs = costBook(tx).requirements(productId, quantity);
      const job = tx.jobs.add(Job.plan(tx.jobs.count() + 1, product, { quantity, dueOn }, needs));
      tx.save();
      return detailsDto(tx, job);
    });
  }

  /** Changes a planned job and estimates it again at the costs of now. */
  change(actor: string, id: number, input: unknown): Promise<JobDetailsDto> {
    const { quantity, dueOn } = parse(changeRequest, input);
    return this.#change(actor, id, (job, tx) => job.change({ quantity, dueOn }, costBook(tx).requirements(job.state.productId, quantity)));
  }

  start(actor: string, id: number): Promise<JobDetailsDto> {
    return this.#change(actor, id, (job, tx) => job.start(tx.now));
  }

  complete(actor: string, id: number, input: unknown): Promise<JobDetailsDto> {
    const { quantityMade } = parse(completeRequest, input);
    return this.#change(actor, id, (job, tx) => job.complete(quantityMade, tx.now));
  }

  close(actor: string, id: number): Promise<JobDetailsDto> {
    return this.#change(actor, id, (job) => job.close());
  }

  #change(actor: string, id: number, change: (job: Job, tx: Tx) => void): Promise<JobDetailsDto> {
    return this.#uow.write(actor, (tx) => {
      const job = jobWith(tx, id);
      change(job, tx);
      tx.save();
      return detailsDto(tx, job);
    });
  }
}

export function jobWith(tx: Tx, id: number): Job {
  return found(tx.jobs.get(id), "Job", id);
}

function jobDto(tx: Tx, job: Job): JobDto {
  const { version: _version, ...state } = job.state;
  return { ...state, id: job.id, productCode: productWith(tx, state.productId).code };
}

function detailsDto(tx: Tx, job: Job): JobDetailsDto {
  return {
    ...jobDto(tx, job),
    materials: job.materials.map(({ state }) => ({ ...state, materialCode: materialWith(tx, state.materialId).code })),
    operations: job.operations.map((operation) => ({ id: operation.id, ...operation.state })),
  };
}

function varianceDto(tx: Tx, job: Job): VarianceReportDto {
  const { quantity, quantityMade } = job.state;
  const [issues, bookings] = [tx.issues.ofJob(job.id), tx.labour.ofJob(job.id)];
  const estimated = costOf(
    job.materials.map(({ state }) => state),
    job.operations.map(({ state }) => state),
  );
  const actual = actualCostOf(issues, bookings);
  const difference = (part: keyof CostParts) => round(actual[part] - estimated[part]);
  const total = difference("total");
  return {
    jobId: job.id,
    number: job.number,
    estimated,
    actual,
    variance: { materials: difference("materials"), labour: difference("labour"), overhead: difference("overhead"), total },
    variancePercent: estimated.total === 0 ? 0 : round((total / estimated.total) * 100, 1),
    estimatedUnitCost: round(estimated.total / quantity),
    actualUnitCost: quantityMade ? round(actual.total / quantityMade) : null,
    materials: materialVariances(job, issues).map((line) => ({ ...line, materialCode: materialWith(tx, line.materialId).code })),
    labour: labourVariances(job, bookings),
  };
}
