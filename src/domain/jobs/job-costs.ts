import { round, sumBy } from "../common/numbers.js";
import { UnitDecimals, type CostParts } from "../products/cost-book.js";
import type { LabourBooking, MaterialIssue } from "./bookings.js";
import type { Job } from "./job.js";

interface MaterialCost {
  quantity: number;
  unitCost: number;
}

interface LabourCost {
  hours: number;
  hourlyRate: number;
  overheadPercent: number;
}

/** The cost of materials and labour, estimated or booked. */
export function costOf(used: readonly MaterialCost[], worked: readonly LabourCost[]): CostParts {
  const materials = sumBy(used, ({ quantity, unitCost }) => round(quantity * unitCost));
  const labour = sumBy(worked, ({ hours, hourlyRate }) => round(hours * hourlyRate));
  const overhead = sumBy(worked, ({ hours, hourlyRate, overheadPercent }) => round((hours * hourlyRate * overheadPercent) / 100));
  return { materials, labour, overhead, total: round(materials + labour + overhead) };
}

export function actualCostOf(issues: readonly MaterialIssue[], bookings: readonly LabourBooking[]): CostParts {
  return costOf(
    issues.map((issue) => issue.state),
    bookings.map((booking) => booking.state),
  );
}

/** Costs above the estimate are positive. */
export interface Variance {
  estimatedQuantity: number;
  estimatedCost: number;
  actualQuantity: number;
  actualCost: number;
  /** Because more or less was used, at the estimated price. */
  quantityVariance: number;
  /** Because the price was higher or lower. */
  priceVariance: number;
  variance: number;
}

interface Amount {
  quantity: number;
  price: number;
}

/** Compares what was booked with the estimate, which is missing for something nobody planned. */
export function varianceOf(estimated: Amount | undefined, booked: readonly Amount[]): Variance {
  const estimatedCost = estimated ? round(estimated.quantity * estimated.price) : 0;
  const actualCost = sumBy(booked, ({ quantity, price }) => round(quantity * price));
  const actualQuantity = sumBy(booked, ({ quantity }) => quantity, UnitDecimals);
  const variance = round(actualCost - estimatedCost);
  const priceVariance = estimated ? round(actualCost - actualQuantity * estimated.price) : 0;
  return {
    estimatedQuantity: estimated?.quantity ?? 0,
    estimatedCost,
    actualQuantity,
    actualCost,
    quantityVariance: round(variance - priceVariance),
    priceVariance,
    variance,
  };
}

/** One line for each material that was planned or issued. */
export function materialVariances(job: Job, issues: readonly MaterialIssue[]): (Variance & { materialId: number })[] {
  const planned = new Map(job.materials.map(({ state }) => [state.materialId, { quantity: state.quantity, price: state.unitCost }]));
  const ids = new Set([...planned.keys(), ...issues.map((issue) => issue.state.materialId)]);
  return [...ids].map((materialId) => {
    const own = issues.map((issue) => issue.state).filter((issue) => issue.materialId === materialId);
    const booked = own.map(({ quantity, unitCost }) => ({ quantity, price: unitCost }));
    return { materialId, ...varianceOf(planned.get(materialId), booked) };
  });
}

/** One line for each operation, in hours and without overhead. */
export function labourVariances(job: Job, bookings: readonly LabourBooking[]): (Variance & { operationId: number; name: string })[] {
  return job.operations.map(({ id, state }) => {
    const own = bookings.map((booking) => booking.state).filter((booking) => booking.operationId === id);
    const booked = own.map(({ hours, hourlyRate }) => ({ quantity: hours, price: hourlyRate }));
    return { operationId: id, name: state.name, ...varianceOf({ quantity: state.hours, price: state.hourlyRate }, booked) };
  });
}
