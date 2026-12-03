import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { Job } from "../../../src/domain/jobs/job.js";
import { Material } from "../../../src/domain/materials/material.js";
import { CostChange } from "../../../src/domain/products/cost-change.js";
import { Product } from "../../../src/domain/products/product.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

const material = (code: string) => Material.create(code, "Material 001", "kg", 10);

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("CostChanged", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => void tx.materials.add(material("STEEL")));
  });

  afterEach(() => {
    database.close();
  });

  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);
  const changeOf = (item: Material) => CostChange.of("Material", item, 12, "New price list", "user1", StartTime);

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      const added = tx.materials.add(material("PAINT"));
      tx.save();
      tx.costChanges.add(changeOf(added));
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => [tx.materials.codeTaken("PAINT"), tx.costChanges.list({}).totalCount])).toEqual([false, 0]);
    expect([audits(), recorder.events]).toEqual([1, []]);
  });

  it("publishes events once the work is saved", async () => {
    await uow.write("user1", (tx) => {
      tx.costChanges.add(changeOf(found(tx.materials.get(1), "Material", 1)));
      tx.save();
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("CostChanged")).toMatchObject([{ code: "STEEL", oldCost: 10, newCost: 12 }]);
  });

  it("refuses a record that points nowhere", async () => {
    const needs = { materials: [{ materialId: 1, quantity: 1, unitCost: 10 }], operations: [] };
    const job = Job.plan(1, Product.create("LEG", "Leg", 0), { quantity: 1, dueOn: null }, needs);
    await expect(uow.write("user1", (tx) => void tx.jobs.add(job))).rejects.toThrow();
    expect(uow.read((tx) => tx.jobs.count())).toBe(0);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const loaded = found(tx.materials.get(1), "Material", 1);
      database.db.run(sql`update materials set version = version + 1 where id = 1`);
      loaded.rename("Steel");
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(uow.read((tx) => tx.materials.get(1)?.state.name)).toBe("Material 001");
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => void tx.materials.add(material("STEEL")));
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.materials.get(1), "Material", 1).rename("Material 001"));
    expect([audits(), uow.read((tx) => tx.materials.get(1)?.version)]).toEqual([1, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.materials.get(1)).toBe(tx.materials.all().get(1)));
  });
});
