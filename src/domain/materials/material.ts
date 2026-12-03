import { switchActive } from "../common/active.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

export interface MaterialState {
  id: number;
  version: number;
  code: string;
  name: string;
  unit: string;
  /** What one unit costs. */
  cost: number;
  isActive: boolean;
}

export class Material extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly UnitMaxLength = 20;
  static readonly MaxCost = 1_000_000;

  readonly state: Readonly<MaterialState>;
  readonly #state: MaterialState;

  private constructor(state: MaterialState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, name: string, unit: string, cost: number): Material {
    return new Material({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Material.CodeMaxLength),
      name: Guard.text(name, "Name", Material.NameMaxLength),
      unit: Guard.text(unit, "Unit", Material.UnitMaxLength),
      cost: Guard.range(cost, "Cost", 0, Material.MaxCost),
      isActive: true,
    });
  }

  static restore(state: MaterialState): Material {
    return new Material(state);
  }

  get code(): string {
    return this.#state.code;
  }

  rename(name: string): void {
    this.#state.name = Guard.text(name, "Name", Material.NameMaxLength);
  }

  setCost(cost: number): void {
    this.#state.cost = Guard.range(cost, "Cost", 0, Material.MaxCost);
  }

  /** <users> are the active products that need it. */
  setActive(isActive: boolean, users: readonly string[]): void {
    const next = switchActive(this.#state.isActive, isActive, "Material", this.code);
    ensureNotNeeded(next, this.code, users);
    this.#state.isActive = next;
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("material_inactive", `Material ${this.code} is inactive.`);
    }
  }
}

export function ensureNotNeeded(isActive: boolean, code: string, users: readonly string[]): void {
  if (!isActive && users.length > 0) {
    throw new BusinessRuleError("in_use", `${code} is needed for ${users.join(", ")}.`, { extensions: { products: users } });
  }
}
