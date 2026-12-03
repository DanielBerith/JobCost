import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { Guard } from "../common/guard.js";

export const ItemKinds = ["Material", "Product"] as const;
export type ItemKind = (typeof ItemKinds)[number];

export interface CostChangeState {
  id: number;
  version: number;
  kind: ItemKind;
  itemId: number;
  /** 0 for something new. */
  oldCost: number;
  newCost: number;
  reason: string;
  changedAt: Date;
  changedBy: string;
}

export interface CostChanged extends DomainEvent {
  readonly type: "CostChanged";
  readonly kind: ItemKind;
  readonly code: string;
  readonly oldCost: number;
  readonly newCost: number;
}

interface CostedItem {
  id: number;
  code: string;
  /** The cost before the change. */
  state: { cost: number };
}

/** A line in the cost history of a material or product. */
export class CostChange extends AggregateRoot {
  static readonly ReasonMaxLength = 200;

  readonly state: Readonly<CostChangeState>;

  private constructor(state: CostChangeState) {
    super(state.id, state.version);
    this.state = state;
  }

  static of(kind: ItemKind, item: CostedItem, newCost: number, reason: string, actor: string, now: Date): CostChange {
    const oldCost = item.state.cost;
    const change = new CostChange({
      id: 0,
      version: 0,
      kind,
      itemId: item.id,
      oldCost,
      newCost,
      reason: Guard.text(reason, "Reason", CostChange.ReasonMaxLength),
      changedAt: now,
      changedBy: actor,
    });
    if (oldCost > 0) {
      change.raise((): CostChanged => ({ type: "CostChanged", occurredAt: now, kind, code: item.code, oldCost, newCost }));
    }
    return change;
  }

  static restore(state: CostChangeState): CostChange {
    return new CostChange(state);
  }
}
