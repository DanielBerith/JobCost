import { buildApp, type App } from "../../../src/api/app.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, type ApiResponse } from "./client.js";

export const StartTime = new Date("2026-03-16T09:00:00Z");
export const EventTypes = ["CostChanged", "JobOverEstimate", "JobCompleted"] as const;

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: ShopApi;
  events: EventRecorder;
  goTo(date: string): void;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  const goTo = (date: string) => clock.set(new Date(`${date}T09:00:00Z`));
  return { app, clock, client, api: new ShopApi(client), events, goTo, close: () => app.server.close() };
}

/** Shortcuts for materials, products and jobs over HTTP. */
export class ShopApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  as(actor: string): ShopApi {
    return new ShopApi(this.client.as(actor));
  }

  async material(code = "STEEL", cost = 10): Promise<any> {
    return created(await this.client.post("/api/materials", { code, name: `Material ${code}`, unit: "kg", cost }));
  }

  async product(code = "LEG", overheadPercent = 0): Promise<any> {
    return created(await this.client.post("/api/products", { code, name: `Product ${code}`, overheadPercent }));
  }

  postComponent(productId: number, component: Record<string, unknown>): Promise<ApiResponse> {
    return this.client.post(`/api/products/${productId}/components`, { quantity: 1, ...component });
  }

  async component(productId: number, component: Record<string, unknown>): Promise<any> {
    return ok(await this.postComponent(productId, component));
  }

  async operation(productId: number, minutes: number, hourlyRate: number): Promise<any> {
    return ok(await this.client.post(`/api/products/${productId}/operations`, { name: "Welding", minutes, hourlyRate }));
  }

  /** LEG takes 2 STEEL at 10 and half an hour at 40, with 50% overhead: 50 in total. */
  async leg(): Promise<{ steelId: number; legId: number }> {
    const { id: steelId } = await this.material();
    const { id: legId } = await this.product("LEG", 50);
    await this.component(legId, { materialId: steelId, quantity: 2 });
    await this.operation(legId, 30, 40);
    return { steelId, legId };
  }

  async costOf(productId: number): Promise<number> {
    return (await this.client.getOk(`/api/products/${productId}`)).cost;
  }

  async plan(productId: number, quantity = 10, dueOn: string | null = null): Promise<any> {
    return created(await this.client.post("/api/jobs", { productId, quantity, dueOn }));
  }

  async start(productId: number, quantity = 10): Promise<any> {
    const { id } = await this.plan(productId, quantity);
    return ok(await this.jobStep(id, "start"));
  }

  jobStep(jobId: number, step: "start" | "complete" | "close", body?: object): Promise<ApiResponse> {
    return this.client.post(`/api/jobs/${jobId}/${step}`, body);
  }

  moveMaterial(jobId: number, direction: "issues" | "returns", materialId: number, quantity: number): Promise<ApiResponse> {
    return this.client.post(`/api/jobs/${jobId}/material-${direction}`, { materialId, quantity });
  }

  postLabour(jobId: number, booking: Record<string, unknown>): Promise<ApiResponse> {
    return this.client.post(`/api/jobs/${jobId}/labour`, { worker: "Employee 001", workedOn: "2026-03-16", hours: 1, ...booking });
  }
}
