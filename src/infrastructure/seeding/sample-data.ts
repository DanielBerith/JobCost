import type { Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf } from "../../domain/common/dates.js";
import { ManualClock } from "../time/clocks.js";

const engineer = "user1";
const planner = "user2";
const foreman = "user3";

/** Replays three months of jobs, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).materials.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const past = new ManualClock(atTime(addDays(today, -90), 8));
  const { materials, products, jobs, bookings } = servicesAt(past);
  const goBack = (days: number) => past.set(atTime(addDays(today, -days), 8));

  const material = async (code: string, name: string, unit: string, cost: number) =>
    (await materials.create(engineer, { code, name, unit, cost })).id;
  const tube = await material("TUBE-25", "Steel tube 25 mm", "m", 3.2);
  const board = await material("BOARD-18", "Oak board 18 mm", "m2", 28.5);
  const screw = await material("SCREW-5X40", "Screw 5 x 40", "piece", 0.04);
  const paint = await material("PAINT-BLACK", "Black paint", "l", 14.75);
  const cap = await material("CAP-25", "Plastic cap 25 mm", "piece", 0.15);
  const glue = await material("GLUE-PVA", "Wood glue", "l", 6.9);

  const product = async (code: string, name: string, overheadPercent: number) =>
    (await products.create(engineer, { code, name, overheadPercent })).id;
  const frame = await product("FRAME-100", "Table frame", 40);
  await products.addComponent(engineer, frame, { materialId: tube, quantity: 6.4, scrapPercent: 5 });
  await products.addComponent(engineer, frame, { materialId: paint, quantity: 0.25, scrapPercent: 10 });
  await products.addComponent(engineer, frame, { materialId: cap, quantity: 4 });
  await products.addOperation(engineer, frame, { name: "Welding", minutes: 25, hourlyRate: 42 });
  await products.addOperation(engineer, frame, { name: "Painting", minutes: 12, hourlyRate: 36 });

  const top = await product("TOP-100", "Table top", 30);
  await products.addComponent(engineer, top, { materialId: board, quantity: 1.12, scrapPercent: 12 });
  await products.addComponent(engineer, top, { materialId: glue, quantity: 0.1 });
  await products.addOperation(engineer, top, { name: "Sawing and sanding", minutes: 30, hourlyRate: 38 });

  const table = await product("TABLE-100", "Dining table", 30);
  await products.addComponent(engineer, table, { subAssemblyId: frame, quantity: 1 });
  await products.addComponent(engineer, table, { subAssemblyId: top, quantity: 1 });
  await products.addComponent(engineer, table, { materialId: screw, quantity: 12, scrapPercent: 3 });
  await products.addOperation(engineer, table, { name: "Assembly", minutes: 15, hourlyRate: 34 });

  const plan = async (productId: number, quantity: number, dueInDays: number) =>
    jobs.plan(planner, { productId, quantity, dueOn: addDays(dateOf(past.now()), dueInDays) });
  type PlannedJob = Awaited<ReturnType<typeof plan>>;

  /** Issues the planned materials and books the planned hours, both times <factor>. */
  const work = async (job: PlannedJob, factor: number) => {
    for (const { materialId, quantity } of job.materials) {
      await bookings.issue(foreman, job.id, { materialId, quantity: Math.ceil(quantity * factor) });
    }
    for (const [index, { id: operationId, hours }] of job.operations.entries()) {
      for (let left = Math.ceil(hours * factor * 2) / 2; left > 0; left -= 8) {
        await bookings.bookLabour(foreman, job.id, {
          operationId,
          worker: `Employee ${String(index + 1).padStart(3, "0")}`,
          workedOn: dateOf(past.now()),
          hours: Math.min(left, 8),
        });
      }
    }
  };

  goBack(80);
  const first = await plan(table, 20, 14);
  await jobs.start(planner, first.id);
  goBack(78);
  await work(first, 0.9);
  goBack(70);
  await jobs.complete(foreman, first.id, { quantityMade: 20 });
  await jobs.close(planner, first.id);

  goBack(60);
  await materials.changeCosts(engineer, {
    reason: "New price list",
    costs: [
      { materialId: tube, cost: 3.45 },
      { materialId: board, cost: 31.2 },
    ],
  });
  const second = await plan(table, 30, 20);
  await jobs.start(planner, second.id);
  goBack(55);
  await work(second, 1.15);
  await bookings.issue(foreman, second.id, { materialId: glue, quantity: 4 });
  await bookings.takeBack(foreman, second.id, { materialId: screw, quantity: 40 });
  goBack(45);
  await jobs.complete(foreman, second.id, { quantityMade: 28 });

  goBack(20);
  await plan(frame, 10, 10);
  const dropped = await plan(top, 5, 10);
  await jobs.close(planner, dropped.id);
  const running = await plan(frame, 40, 30);
  await jobs.start(planner, running.id);
  goBack(6);
  await work(running, 0.5);
  await materials.changeCost(engineer, paint, { cost: 15.5, reason: "Supplier A raised its price" });
  return true;
}
