import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { MaterialNeed, OperationNeed, Requirements } from "../products/cost-book.js";
import type { Product } from "../products/product.js";
import { costOf } from "./job-costs.js";

export const JobStatuses = ["Planned", "InProgress", "Completed", "Closed"] as const;
export type JobStatus = (typeof JobStatuses)[number];

export interface JobDetails {
  quantity: number;
  dueOn: DateOnly | null;
}

export interface JobState extends JobDetails {
  id: number;
  version: number;
  number: string;
  productId: number;
  status: JobStatus;
  estimatedCost: number;
  actualCost: number;
  isOverEstimate: boolean;
  startedOn: DateOnly | null;
  completedOn: DateOnly | null;
  /** How many good ones were made. */
  quantityMade: number | null;
}

export class PlannedMaterial extends Entity {
  readonly state: Readonly<MaterialNeed>;

  constructor(id: number, state: MaterialNeed) {
    super(id);
    this.state = state;
  }
}

export class PlannedOperation extends Entity {
  readonly state: Readonly<OperationNeed>;

  constructor(id: number, state: OperationNeed) {
    super(id);
    this.state = state;
  }
}

export interface JobOverEstimate extends DomainEvent {
  readonly type: "JobOverEstimate";
  readonly jobId: number;
  readonly jobNumber: string;
  readonly estimatedCost: number;
  readonly actualCost: number;
}

export interface JobCompleted extends DomainEvent {
  readonly type: "JobCompleted";
  readonly jobId: number;
  readonly jobNumber: string;
  readonly quantityMade: number;
  readonly actualCost: number;
}

/** An order to make a quantity of a product. Its estimate is fixed when it starts. */
export class Job extends AggregateRoot {
  static readonly MaxQuantity = 100_000;
  static readonly Transitions = new StatusTransitions<JobStatus>("Job")
    .allow("Planned", "InProgress", "Closed")
    .allow("InProgress", "Completed")
    .allow("Completed", "Closed");

  readonly state: Readonly<JobState>;
  readonly #state: JobState;
  #materials: readonly PlannedMaterial[];
  #operations: readonly PlannedOperation[];

  private constructor(state: JobState, materials: readonly PlannedMaterial[], operations: readonly PlannedOperation[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#materials = materials;
    this.#operations = operations;
  }

  static plan(sequence: number, product: Product, details: JobDetails, needs: Requirements): Job {
    product.ensureActive();
    const job = new Job(
      {
        id: 0,
        version: 0,
        number: `JOB-${String(sequence).padStart(5, "0")}`,
        productId: product.id,
        ...checkedDetails(details),
        status: "Planned",
        estimatedCost: 0,
        actualCost: 0,
        isOverEstimate: false,
        startedOn: null,
        completedOn: null,
        quantityMade: null,
      },
      [],
      [],
    );
    job.#estimate(needs);
    return job;
  }

  static restore(state: JobState, materials: readonly PlannedMaterial[], operations: readonly PlannedOperation[]): Job {
    return new Job(state, materials, operations);
  }

  get number(): string {
    return this.#state.number;
  }

  get materials(): readonly PlannedMaterial[] {
    return this.#materials;
  }

  get operations(): readonly PlannedOperation[] {
    return this.#operations;
  }

  /** Changes a planned job. <needs> is what the new quantity takes, at the costs of now. */
  change(details: JobDetails, needs: Requirements): void {
    if (this.#state.status !== "Planned") {
      throw new BusinessRuleError("job_started", `The estimate of ${this.number} is fixed since it started.`);
    }
    Object.assign(this.#state, checkedDetails(details));
    this.#estimate(needs);
  }

  start(now: Date): void {
    this.#moveTo("InProgress");
    this.#state.startedOn = dateOf(now);
  }

  complete(quantityMade: number, now: Date): void {
    const made = Guard.range(quantityMade, "Quantity made", 0, Job.MaxQuantity);
    this.#moveTo("Completed");
    this.#state.quantityMade = made;
    this.#state.completedOn = dateOf(now);
    const { actualCost } = this.#state;
    this.raise((): JobCompleted => ({
      type: "JobCompleted",
      occurredAt: now,
      jobId: this.id,
      jobNumber: this.number,
      quantityMade: made,
      actualCost,
    }));
  }

  /** Nothing can be booked on a closed job. A planned job that won't be made is closed as well. */
  close(): void {
    this.#moveTo("Closed");
  }

  operationWith(id: number): PlannedOperation {
    const operation = this.#operations.find((candidate) => candidate.id === id);
    if (!operation) {
      throw new BusinessRuleError("unknown_operation", `Job ${this.number} has no operation ${id}.`);
    }
    return operation;
  }

  /** Costs can be booked from the start until the job is closed, as some arrive late. */
  ensureTakesCosts(): void {
    const { status } = this.#state;
    if (status !== "InProgress" && status !== "Completed") {
      throw new BusinessRuleError("job_not_open", `Nothing can be booked on ${this.number}, which is ${status}.`);
    }
  }

  setActualCost(actualCost: number, now: Date): void {
    const { estimatedCost, isOverEstimate } = this.#state;
    this.#state.actualCost = actualCost;
    this.#state.isOverEstimate = actualCost > estimatedCost;
    if (this.#state.isOverEstimate && !isOverEstimate) {
      this.raise((): JobOverEstimate => ({
        type: "JobOverEstimate",
        occurredAt: now,
        jobId: this.id,
        jobNumber: this.number,
        estimatedCost,
        actualCost,
      }));
    }
  }

  #estimate({ materials, operations }: Requirements): void {
    if (materials.length + operations.length === 0) {
      throw new BusinessRuleError("nothing_needed", "The product has no components or operations yet.");
    }
    this.#materials = materials.map((need) => new PlannedMaterial(0, need));
    this.#operations = operations.map((need) => new PlannedOperation(0, need));
    this.#state.estimatedCost = costOf(materials, operations).total;
  }

  #moveTo(status: JobStatus): void {
    Job.Transitions.ensureCanTransition(this.#state.status, status);
    this.#state.status = status;
  }
}

function checkedDetails({ quantity, dueOn }: JobDetails): JobDetails {
  return { quantity: Guard.range(quantity, "Quantity", 1, Job.MaxQuantity), dueOn };
}
