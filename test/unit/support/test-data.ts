import { expect } from "vitest";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import { Job } from "../../../src/domain/jobs/job.js";
import { Material } from "../../../src/domain/materials/material.js";
import { CostBook } from "../../../src/domain/products/cost-book.js";
import { Product } from "../../../src/domain/products/product.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const Now = new Date("2026-03-16T09:00:00Z");

export function on(date: string): Date {
  return new Date(`${date}T09:00:00Z`);
}

let lastId = 0;

/** Gives new records an id, as saving them does. */
function saved<T extends { isNew: boolean; assignId(id: number): void }>(record: T): T {
  if (record.isNew) {
    lastId += 1;
    record.assignId(lastId);
  }
  return record;
}

/** Materials and products that can be costed without a database. */
export class Workshop {
  readonly materials = new Map<number, Material>();
  readonly products = new Map<number, Product>();

  material(code: string, cost: number): Material {
    const material = saved(Material.create(code, `Material ${code}`, "piece", cost));
    this.materials.set(material.id, material);
    return material;
  }

  /** A product with its components as [item, quantity, scrap] and its operations as [minutes, rate]. */
  product(
    code: string,
    components: [Material | Product, number, number?][],
    operations: [number, number][] = [],
    overheadPercent = 0,
  ): Product {
    const product = saved(Product.create(code, `Product ${code}`, overheadPercent));
    for (const [item, quantity, scrapPercent = 0] of components) {
      if (item instanceof Material) {
        product.addMaterial(item, quantity, scrapPercent);
      } else {
        product.addSubAssembly(item, quantity, scrapPercent, this.products);
      }
    }
    operations.forEach(([minutes, hourlyRate], i) => product.addOperation({ name: `Step ${i + 1}`, minutes, hourlyRate }));
    [...product.components, ...product.operations].forEach(saved);
    this.products.set(product.id, product);
    return product;
  }

  get book(): CostBook {
    return new CostBook(new Map([...this.materials].map(([id, material]) => [id, material.state])), this.products);
  }

  job(product: Product, quantity: number): Job {
    const job = saved(Job.plan(1, product, { quantity, dueOn: null }, this.book.requirements(product.id, quantity)));
    job.operations.forEach(saved);
    return job;
  }
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
