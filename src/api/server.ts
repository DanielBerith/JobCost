import type { JobCompleted, JobOverEstimate } from "../domain/jobs/job.js";
import type { CostChanged } from "../domain/products/cost-change.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5102, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "jobcost.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<CostChanged>("CostChanged", (e) => server.log.info(`${e.kind} ${e.code} costs ${e.newCost} instead of ${e.oldCost}.`));
events.register<JobOverEstimate>("JobOverEstimate", (e) =>
  server.log.info(`Job ${e.jobNumber} costs ${e.actualCost}, more than the estimated ${e.estimatedCost}.`),
);
events.register<JobCompleted>("JobCompleted", (e) => server.log.info(`Job ${e.jobNumber} is completed with ${e.quantityMade} made.`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
