import { switchActive } from "../common/active.js";
import { AggregateRoot, Entity } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { ensureNotNeeded, type Material } from "../materials/material.js";
import { ensureNotCircular } from "./circular.js";

export interface ProductState {
  id: number;
  version: number;
  code: string;
  name: string;
  /** Overhead as a percentage of the labour cost. */
  overheadPercent: number;
  /** What one unit costs with everything in it, kept up to date. */
  cost: number;
  isActive: boolean;
}

/** One of <materialId> and <subAssemblyId> is given. */
export interface ComponentState {
  materialId: number | null;
  subAssemblyId: number | null;
  /** For one unit of the product, without scrap. */
  quantity: number;
  scrapPercent: number;
}

export class Component extends Entity {
  readonly state: Readonly<ComponentState>;

  constructor(id: number, state: ComponentState) {
    super(id);
    this.state = state;
  }
}

export interface OperationState {
  name: string;
  /** For one unit of the product. */
  minutes: number;
  hourlyRate: number;
}

export class Operation extends Entity {
  readonly state: Readonly<OperationState>;

  constructor(id: number, state: OperationState) {
    super(id);
    this.state = state;
  }
}

export class Product extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly MaxQuantity = 100_000;
  static readonly MaxScrapPercent = 100;
  static readonly MaxOverheadPercent = 1_000;
  static readonly MaxMinutes = 10_000;
  static readonly MaxRate = 10_000;
  static readonly MaxLines = 200;

  readonly state: Readonly<ProductState>;
  readonly #state: ProductState;
  readonly #components: Component[];
  readonly #operations: Operation[];

  private constructor(state: ProductState, components: readonly Component[], operations: readonly Operation[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#components = [...components];
    this.#operations = [...operations];
  }

  static create(code: string, name: string, overheadPercent: number): Product {
    const state = { id: 0, version: 0, code: Guard.code(code, "Code", Product.CodeMaxLength), cost: 0, isActive: true };
    return new Product({ ...state, ...checkedDetails(name, overheadPercent) }, [], []);
  }

  static restore(state: ProductState, components: readonly Component[], operations: readonly Operation[]): Product {
    return new Product(state, components, operations);
  }

  get code(): string {
    return this.#state.code;
  }

  get components(): readonly Component[] {
    return this.#components;
  }

  get operations(): readonly Operation[] {
    return this.#operations;
  }

  /** A new product made in the same way. */
  copy(code: string, name: string): Product {
    const copy = Product.create(code, name, this.#state.overheadPercent);
    copy.#components.push(...this.#components.map((component) => new Component(0, component.state)));
    copy.#operations.push(...this.#operations.map((operation) => new Operation(0, operation.state)));
    return copy;
  }

  change(name: string, overheadPercent: number): void {
    Object.assign(this.#state, checkedDetails(name, overheadPercent));
  }

  setCost(cost: number): void {
    this.#state.cost = cost;
  }

  /** <users> are the active products that need it. */
  setActive(isActive: boolean, users: readonly string[]): void {
    const next = switchActive(this.#state.isActive, isActive, "Product", this.code);
    ensureNotNeeded(next, this.code, users);
    this.#state.isActive = next;
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("product_inactive", `Product ${this.code} is inactive.`);
    }
  }

  addMaterial(material: Material, quantity: number, scrapPercent: number): void {
    material.ensureActive();
    this.#addComponent({ materialId: material.id, subAssemblyId: null, ...checkedQuantity(quantity, scrapPercent) }, material.code);
  }

  /** <products> are all products, to find out what the sub-assembly is made of. */
  addSubAssembly(part: Product, quantity: number, scrapPercent: number, products: ReadonlyMap<number, Product>): void {
    part.ensureActive();
    ensureNotCircular(this, part, products);
    this.#addComponent({ materialId: null, subAssemblyId: part.id, ...checkedQuantity(quantity, scrapPercent) }, part.code);
  }

  /** Uses another material in the same quantity. */
  replaceMaterial(material: Material, next: Material): void {
    const component = this.#components.find(({ state }) => state.materialId === material.id);
    if (component) {
      const { quantity, scrapPercent } = component.state;
      this.addMaterial(next, quantity, scrapPercent);
      this.removeComponent(component.id);
    }
  }

  changeComponent(id: number, quantity: number, scrapPercent: number): void {
    const index = this.#componentIndex(id);
    const { materialId = null, subAssemblyId = null } = this.#components[index]?.state ?? {};
    this.#components[index] = new Component(id, { materialId, subAssemblyId, ...checkedQuantity(quantity, scrapPercent) });
  }

  removeComponent(id: number): void {
    this.#components.splice(this.#componentIndex(id), 1);
  }

  addOperation(operation: OperationState): void {
    ensureRoom(this.#operations, "operations");
    this.#operations.push(new Operation(0, checkedOperation(operation)));
  }

  changeOperation(id: number, operation: OperationState): void {
    this.#operations[this.#operationIndex(id)] = new Operation(id, checkedOperation(operation));
  }

  removeOperation(id: number): void {
    this.#operations.splice(this.#operationIndex(id), 1);
  }

  #addComponent(added: ComponentState, code: string): void {
    ensureRoom(this.#components, "components");
    const { materialId, subAssemblyId } = added;
    if (this.#components.some(({ state }) => state.materialId === materialId && state.subAssemblyId === subAssemblyId)) {
      throw new BusinessRuleError("duplicate_component", `${this.code} already has ${code} as a component.`);
    }
    this.#components.push(new Component(0, added));
  }

  #componentIndex(id: number): number {
    return indexOf(this.#components, id, "component", this.code);
  }

  #operationIndex(id: number): number {
    return indexOf(this.#operations, id, "operation", this.code);
  }
}

function indexOf(items: readonly Entity[], id: number, noun: string, code: string): number {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) {
    throw new BusinessRuleError(`unknown_${noun}`, `Product ${code} has no ${noun} ${id}.`);
  }
  return index;
}

function ensureRoom(items: readonly Entity[], noun: string): void {
  if (items.length >= Product.MaxLines) {
    throw new BusinessRuleError("too_many_lines", `A product has at most ${Product.MaxLines} ${noun}.`);
  }
}

function checkedDetails(name: string, overheadPercent: number): Pick<ProductState, "name" | "overheadPercent"> {
  return {
    name: Guard.text(name, "Name", Product.NameMaxLength),
    overheadPercent: Guard.range(overheadPercent, "Overhead", 0, Product.MaxOverheadPercent),
  };
}

function checkedQuantity(quantity: number, scrapPercent: number): Pick<ComponentState, "quantity" | "scrapPercent"> {
  if (quantity === 0) {
    throw new BusinessRuleError("out_of_range", "Quantity can't be 0.");
  }
  return {
    quantity: Guard.range(quantity, "Quantity", 0, Product.MaxQuantity),
    scrapPercent: Guard.range(scrapPercent, "Scrap", 0, Product.MaxScrapPercent),
  };
}

function checkedOperation({ name, minutes, hourlyRate }: OperationState): OperationState {
  return {
    name: Guard.text(name, "Name", Product.NameMaxLength),
    minutes: Guard.range(minutes, "Minutes", 0, Product.MaxMinutes),
    hourlyRate: Guard.range(hourlyRate, "Hourly rate", 0, Product.MaxRate),
  };
}
