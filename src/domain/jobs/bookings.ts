import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { round, sumBy } from "../common/numbers.js";
import type { Material } from "../materials/material.js";
import { UnitDecimals } from "../products/cost-book.js";
import type { Job } from "./job.js";

export interface MaterialIssueState {
  id: number;
  version: number;
  jobId: number;
  materialId: number;
  /** Negative for material that came back. */
  quantity: number;
  unitCost: number;
  issuedOn: DateOnly;
  issuedBy: string;
}

/** Material that went to a job, at what it cost then. */
export class MaterialIssue extends AggregateRoot {
  readonly state: Readonly<MaterialIssueState>;

  private constructor(state: MaterialIssueState) {
    super(state.id, state.version);
    this.state = state;
  }

  static issue(job: Job, material: Material, quantity: number, actor: string, now: Date): MaterialIssue {
    material.ensureActive();
    return MaterialIssue.#of(job, material, quantity, material.state.cost, actor, now);
  }

  /** Takes back material that wasn't used, at the average of what was issued. */
  static takeBack(
    job: Job,
    material: Material,
    issues: readonly MaterialIssue[],
    quantity: number,
    actor: string,
    now: Date,
  ): MaterialIssue {
    const own = issues.map((issue) => issue.state).filter((issue) => issue.materialId === material.id);
    const issued = sumBy(own, (issue) => issue.quantity, UnitDecimals);
    if (quantity > issued) {
      throw new BusinessRuleError("not_issued", `${job.number} has ${issued} ${material.state.unit} of ${material.code}, not ${quantity}.`);
    }
    const unitCost = round(sumBy(own, (issue) => issue.quantity * issue.unitCost, UnitDecimals) / issued, UnitDecimals);
    return MaterialIssue.#of(job, material, -quantity, unitCost, actor, now);
  }

  static restore(state: MaterialIssueState): MaterialIssue {
    return new MaterialIssue(state);
  }

  static #of(job: Job, material: Material, quantity: number, unitCost: number, actor: string, now: Date): MaterialIssue {
    job.ensureTakesCosts();
    const moved = { materialId: material.id, quantity, unitCost };
    return new MaterialIssue({ id: 0, version: 0, jobId: job.id, ...moved, issuedOn: dateOf(now), issuedBy: actor });
  }
}

export interface LabourDetails {
  worker: string;
  workedOn: DateOnly;
  hours: number;
  /** The rate of the operation when it isn't given. */
  hourlyRate: number | null;
}

export interface LabourBookingState {
  id: number;
  version: number;
  jobId: number;
  operationId: number;
  worker: string;
  workedOn: DateOnly;
  hours: number;
  hourlyRate: number;
  overheadPercent: number;
  bookedBy: string;
}

/** Hours that somebody worked on an operation of a job. */
export class LabourBooking extends AggregateRoot {
  static readonly WorkerMaxLength = 100;
  static readonly MaxHours = 24;

  readonly state: Readonly<LabourBookingState>;

  private constructor(state: LabourBookingState) {
    super(state.id, state.version);
    this.state = state;
  }

  static book(job: Job, operationId: number, details: LabourDetails, actor: string, now: Date): LabourBooking {
    job.ensureTakesCosts();
    const { hourlyRate, overheadPercent } = job.operationWith(operationId).state;
    const { workedOn } = details;
    if (workedOn > dateOf(now) || workedOn < (job.state.startedOn ?? workedOn)) {
      throw new BusinessRuleError("outside_job", `${job.number} started on ${job.state.startedOn}; nobody worked on it on ${workedOn}.`);
    }
    return new LabourBooking({
      id: 0,
      version: 0,
      jobId: job.id,
      operationId,
      worker: Guard.text(details.worker, "Worker", LabourBooking.WorkerMaxLength),
      workedOn,
      hours: Guard.range(details.hours, "Hours", 0, LabourBooking.MaxHours),
      hourlyRate: details.hourlyRate ?? hourlyRate,
      overheadPercent,
      bookedBy: actor,
    });
  }

  static restore(state: LabourBookingState): LabourBooking {
    return new LabourBooking(state);
  }
}
