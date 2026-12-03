import { asc, desc, eq, gte, inArray, lt, or, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  CostChangeFilter,
  CostChangeRepository,
  ItemFilter,
  MaterialRepository,
  ProductRepository,
} from "../../application/repositories.js";
import { addDays, atTime } from "../../domain/common/dates.js";
import { Material } from "../../domain/materials/material.js";
import type { CostChange } from "../../domain/products/cost-change.js";
import type { Product } from "../../domain/products/product.js";
import { costChangeMapping, materialMapping, productMapping, restoreCostChange, restoreProduct } from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { components, costChanges, materials, operations, products } from "./schema.js";

function itemCondition(t: typeof materials | typeof products, { search, isActive }: ItemFilter): SQL | undefined {
  return allOf([
    search ? or(contains(t.code, search), contains(t.name, search)) : undefined,
    isActive === undefined ? undefined : eq(t.isActive, isActive),
  ]);
}

export class SqliteMaterialRepository extends Repository<Material> implements MaterialRepository {
  protected readonly mapping = materialMapping;

  get(id: number): Material | undefined {
    return this.#restore(this.db.select().from(materials).where(eq(materials.id, id)).all())[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, materials, eq(materials.code, code)) > 0;
  }

  all(): ReadonlyMap<number, Material> {
    return new Map(this.#restore(this.db.select().from(materials).all()).map((material) => [material.id, material]));
  }

  list(filter: ItemFilter): Paged<Material> {
    const condition = itemCondition(materials, filter);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(materials).where(condition).orderBy(asc(materials.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, materials, condition));
  }

  #restore(rows: readonly (typeof materials.$inferSelect)[]): Material[] {
    return rows.map((row) => this.loaded(row.id, () => Material.restore(row)));
  }
}

export class SqliteProductRepository extends Repository<Product> implements ProductRepository {
  protected readonly mapping = productMapping;

  get(id: number): Product | undefined {
    return this.#restore(this.db.select().from(products).where(eq(products.id, id)).all())[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, products, eq(products.code, code)) > 0;
  }

  all(): ReadonlyMap<number, Product> {
    const rows = this.db.select().from(products).orderBy(asc(products.id)).all();
    return new Map(this.#restore(rows).map((product) => [product.id, product]));
  }

  list(filter: ItemFilter): Paged<Product> {
    const condition = itemCondition(products, filter);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(products).where(condition).orderBy(asc(products.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, products, condition));
  }

  #restore(rows: readonly (typeof products.$inferSelect)[]): Product[] {
    const [c, o] = [components, operations];
    const ids = rows.map((row) => row.id);
    const parts = groupBy(this.db.select().from(c).where(inArray(c.productId, ids)).orderBy(asc(c.id)).all(), (row) => row.productId);
    const steps = groupBy(this.db.select().from(o).where(inArray(o.productId, ids)).orderBy(asc(o.id)).all(), (row) => row.productId);
    return rows.map((row) => this.loaded(row.id, () => restoreProduct(row, parts.get(row.id) ?? [], steps.get(row.id) ?? [])));
  }
}

export class SqliteCostChangeRepository extends Repository<CostChange> implements CostChangeRepository {
  protected readonly mapping = costChangeMapping;

  list(filter: CostChangeFilter): Paged<CostChange> {
    const c = costChanges;
    const condition = allOf([
      filter.kind === undefined ? undefined : eq(c.kind, filter.kind),
      filter.itemId === undefined ? undefined : eq(c.itemId, filter.itemId),
      filter.from === undefined ? undefined : gte(c.changedAt, atTime(filter.from, 0)),
      filter.to === undefined ? undefined : lt(c.changedAt, atTime(addDays(filter.to, 1), 0)),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(c).where(condition).orderBy(desc(c.id)).limit(size).offset(offset).all();
    const changes = rows.map((row) => this.loaded(row.id, () => restoreCostChange(row)));
    return paged(changes, page, size, countRows(this.db, c, condition));
  }
}
