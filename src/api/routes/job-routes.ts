import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function jobRoutes(app: FastifyInstance, { jobs }: Services): void {
  const base = "/api/jobs";
  const one = `${base}/:id`;
  app.get(base, async (request) => jobs.list(request.query));
  app.get(one, async (request) => jobs.get(idParam(request)));
  app.get(`${one}/variance`, async (request) => jobs.variance(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await jobs.plan(actorOf(request), request.body)));
  app.put(one, async (request) => jobs.change(actorOf(request), idParam(request), request.body));
  app.post(`${one}/start`, async (request) => jobs.start(actorOf(request), idParam(request)));
  app.post(`${one}/complete`, async (request) => jobs.complete(actorOf(request), idParam(request), request.body));
  app.post(`${one}/close`, async (request) => jobs.close(actorOf(request), idParam(request)));
  app.get("/api/job-costs", async (request) => jobs.costsByProduct(request.query));
}

export function bookingRoutes(app: FastifyInstance, { bookings }: Services): void {
  const job = "/api/jobs/:id";
  app.get("/api/material-issues", async (request) => bookings.issues(request.query));
  app.post(`${job}/material-issues`, async (request, reply) =>
    reply.code(201).send(await bookings.issue(actorOf(request), idParam(request), request.body)),
  );
  app.post(`${job}/material-returns`, async (request, reply) =>
    reply.code(201).send(await bookings.takeBack(actorOf(request), idParam(request), request.body)),
  );
  app.get("/api/labour", async (request) => bookings.labour(request.query));
  app.post(`${job}/labour`, async (request, reply) =>
    reply.code(201).send(await bookings.bookLabour(actorOf(request), idParam(request), request.body)),
  );
  app.delete("/api/labour/:id", async (request, reply) => {
    await bookings.removeLabour(actorOf(request), idParam(request));
    return reply.code(204).send();
  });
}
