import { z } from "zod";
import { LabourBooking, MaterialIssue, type LabourBookingState, type MaterialIssueState } from "../../domain/jobs/bookings.js";
import { actualCostOf } from "../../domain/jobs/job-costs.js";
import { UnitDecimals } from "../../domain/products/cost-book.js";
import { Product } from "../../domain/products/product.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, date, id, number, object, optionalNumber, pagingShape, parse, query, text } from "../common/validation.js";
import { materialWith } from "../products/material-service.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { jobWith } from "./job-service.js";

const materialRequest = object({ materialId: id(), quantity: number({ min: 0, max: Product.MaxQuantity, decimals: UnitDecimals }) });

const labourRequest = object({
  operationId: id(),
  worker: text(LabourBooking.WorkerMaxLength),
  workedOn: date(),
  hours: number({ min: 0, max: LabourBooking.MaxHours, decimals: 2 }),
  hourlyRate: optionalNumber({ between: [0, Product.MaxRate], decimals: 2 }),
});

const period = { from: query.date(), to: query.date() };

const issueQuery = z
  .object({ jobId: query.id(), materialId: query.id(), ...period, ...pagingShape })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

const labourQuery = z
  .object({ jobId: query.id(), worker: query.text(), ...period, ...pagingShape })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface MaterialIssueDto extends Omit<MaterialIssueState, "version"> {
  jobNumber: string;
  materialCode: string;
}

export interface LabourBookingDto extends Omit<LabourBookingState, "version"> {
  jobNumber: string;
  operation: string;
}

/** Books what a job really took. */
export class BookingService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  issues(input: unknown): Paged<MaterialIssueDto> {
    const filter = parse(issueQuery, input);
    return this.#uow.read((tx) => mapPage(tx.issues.list(filter), (issue) => issueDto(tx, issue)));
  }

  labour(input: unknown): Paged<LabourBookingDto> {
    const filter = parse(labourQuery, input);
    return this.#uow.read((tx) => mapPage(tx.labour.list(filter), (booking) => labourDto(tx, booking)));
  }

  issue(actor: string, jobId: number, input: unknown): Promise<MaterialIssueDto> {
    const { materialId, quantity } = parse(materialRequest, input);
    return this.#uow.write(actor, (tx) => {
      const issue = MaterialIssue.issue(jobWith(tx, jobId), materialWith(tx, materialId), quantity, tx.actor, tx.now);
      tx.issues.add(issue);
      updateActualCost(tx, jobId);
      return issueDto(tx, issue);
    });
  }

  takeBack(actor: string, jobId: number, input: unknown): Promise<MaterialIssueDto> {
    const { materialId, quantity } = parse(materialRequest, input);
    return this.#uow.write(actor, (tx) => {
      const job = jobWith(tx, jobId);
      const issues = tx.issues.ofJob(jobId);
      const issue = MaterialIssue.takeBack(job, materialWith(tx, materialId), issues, quantity, tx.actor, tx.now);
      tx.issues.add(issue);
      updateActualCost(tx, jobId);
      return issueDto(tx, issue);
    });
  }

  bookLabour(actor: string, jobId: number, input: unknown): Promise<LabourBookingDto> {
    const { operationId, ...request } = parse(labourRequest, input);
    return this.#uow.write(actor, (tx) => {
      const booking = LabourBooking.book(jobWith(tx, jobId), operationId, request, tx.actor, tx.now);
      tx.labour.add(booking);
      updateActualCost(tx, jobId);
      return labourDto(tx, booking);
    });
  }

  removeLabour(actor: string, id: number): Promise<void> {
    return this.#uow.write(actor, (tx) => {
      const booking = found(tx.labour.get(id), "Labour booking", id);
      const { jobId } = booking.state;
      jobWith(tx, jobId).ensureTakesCosts();
      tx.labour.remove(booking);
      updateActualCost(tx, jobId);
    });
  }
}

function updateActualCost(tx: Tx, jobId: number): void {
  tx.save();
  jobWith(tx, jobId).setActualCost(actualCostOf(tx.issues.ofJob(jobId), tx.labour.ofJob(jobId)).total, tx.now);
}

function issueDto(tx: Tx, issue: MaterialIssue): MaterialIssueDto {
  const { version: _version, ...state } = issue.state;
  return {
    ...state,
    id: issue.id,
    jobNumber: jobWith(tx, state.jobId).number,
    materialCode: materialWith(tx, state.materialId).code,
  };
}

function labourDto(tx: Tx, booking: LabourBooking): LabourBookingDto {
  const { version: _version, ...state } = booking.state;
  const job = jobWith(tx, state.jobId);
  return { ...state, id: booking.id, jobNumber: job.number, operation: job.operationWith(state.operationId).state.name };
}
