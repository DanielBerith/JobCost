import { customType, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** A moment stored as ISO text, so it sorts and compares in SQL. */
const moment = customType<{ data: Date; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => value.toISOString(),
  fromDriver: (value) => new Date(value),
});

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const materials = sqliteTable(
  "materials",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    cost: real("cost").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("ux_materials_code").on(t.code)],
);

export const products = sqliteTable(
  "products",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    overheadPercent: real("overhead_percent").notNull(),
    cost: real("cost").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("ux_products_code").on(t.code)],
);

export const components = sqliteTable(
  "components",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    materialId: integer("material_id").references(() => materials.id),
    subAssemblyId: integer("sub_assembly_id").references(() => products.id),
    quantity: real("quantity").notNull(),
    scrapPercent: real("scrap_percent").notNull(),
  },
  (t) => [index("ix_components_product").on(t.productId)],
);

export const operations = sqliteTable(
  "operations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    name: text("name").notNull(),
    minutes: real("minutes").notNull(),
    hourlyRate: real("hourly_rate").notNull(),
  },
  (t) => [index("ix_operations_product").on(t.productId)],
);

export const costChanges = sqliteTable(
  "cost_changes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    kind: text("kind").notNull(),
    itemId: integer("item_id").notNull(),
    oldCost: real("old_cost").notNull(),
    newCost: real("new_cost").notNull(),
    reason: text("reason").notNull(),
    changedAt: moment("changed_at").notNull(),
    changedBy: text("changed_by").notNull(),
  },
  (t) => [index("ix_cost_changes_item").on(t.kind, t.itemId)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    number: text("number").notNull(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    quantity: integer("quantity").notNull(),
    dueOn: text("due_on"),
    status: text("status").notNull(),
    estimatedCost: real("estimated_cost").notNull(),
    actualCost: real("actual_cost").notNull(),
    isOverEstimate: integer("is_over_estimate", { mode: "boolean" }).notNull(),
    startedOn: text("started_on"),
    completedOn: text("completed_on"),
    quantityMade: integer("quantity_made"),
  },
  (t) => [uniqueIndex("ux_jobs_number").on(t.number), index("ix_jobs_product").on(t.productId)],
);

export const plannedMaterials = sqliteTable(
  "planned_materials",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    materialId: integer("material_id")
      .notNull()
      .references(() => materials.id),
    quantity: real("quantity").notNull(),
    unitCost: real("unit_cost").notNull(),
  },
  (t) => [index("ix_planned_materials_job").on(t.jobId)],
);

export const plannedOperations = sqliteTable(
  "planned_operations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    name: text("name").notNull(),
    hours: real("hours").notNull(),
    hourlyRate: real("hourly_rate").notNull(),
    overheadPercent: real("overhead_percent").notNull(),
  },
  (t) => [index("ix_planned_operations_job").on(t.jobId)],
);

export const materialIssues = sqliteTable(
  "material_issues",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    materialId: integer("material_id")
      .notNull()
      .references(() => materials.id),
    quantity: real("quantity").notNull(),
    unitCost: real("unit_cost").notNull(),
    issuedOn: text("issued_on").notNull(),
    issuedBy: text("issued_by").notNull(),
  },
  (t) => [index("ix_material_issues_job").on(t.jobId), index("ix_material_issues_issued_on").on(t.issuedOn)],
);

export const labourBookings = sqliteTable(
  "labour_bookings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    operationId: integer("operation_id")
      .notNull()
      .references(() => plannedOperations.id),
    worker: text("worker").notNull(),
    workedOn: text("worked_on").notNull(),
    hours: real("hours").notNull(),
    hourlyRate: real("hourly_rate").notNull(),
    overheadPercent: real("overhead_percent").notNull(),
    bookedBy: text("booked_by").notNull(),
  },
  (t) => [index("ix_labour_bookings_job").on(t.jobId), index("ix_labour_bookings_worked_on").on(t.workedOn)],
);
