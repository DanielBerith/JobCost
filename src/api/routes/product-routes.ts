import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function materialRoutes(app: FastifyInstance, { materials }: Services): void {
  const base = "/api/materials";
  const one = `${base}/:id`;
  app.get(base, async (request) => materials.list(request.query));
  app.get(one, async (request) => materials.get(idParam(request)));
  app.get(`${one}/where-used`, async (request) => materials.whereUsed(idParam(request)));
  app.get(`${one}/cost-preview`, async (request) => materials.preview(idParam(request), request.query));
  app.post(base, async (request, reply) => created(reply, base, await materials.create(actorOf(request), request.body)));
  app.put(one, async (request) => materials.rename(actorOf(request), idParam(request), request.body));
  app.put(`${one}/cost`, async (request) => materials.changeCost(actorOf(request), idParam(request), request.body));
  app.post(`${one}/replace`, async (request) => materials.replace(actorOf(request), idParam(request), request.body));
  app.post(`${one}/activate`, async (request) => materials.setActive(actorOf(request), idParam(request), true));
  app.post(`${one}/deactivate`, async (request) => materials.setActive(actorOf(request), idParam(request), false));
  app.put("/api/material-costs", async (request) => materials.changeCosts(actorOf(request), request.body));
  app.get("/api/cost-changes", async (request) => materials.costChanges(request.query));
}

export function productRoutes(app: FastifyInstance, { products }: Services): void {
  const base = "/api/products";
  const one = `${base}/:id`;
  const component = `${one}/components/:componentId`;
  const operation = `${one}/operations/:operationId`;
  app.get(base, async (request) => products.list(request.query));
  app.get(one, async (request) => products.get(idParam(request)));
  app.get(`${one}/cost`, async (request) => products.costSheet(idParam(request)));
  app.get(`${one}/where-used`, async (request) => products.whereUsed(idParam(request)));
  app.get(`${one}/requirements`, async (request) => products.requirements(idParam(request), request.query));
  app.get(`${one}/requirements/export`, async (request, reply) =>
    reply
      .type("text/csv")
      .header("content-disposition", 'attachment; filename="materials.csv"')
      .send(products.exportRequirements(idParam(request), request.query)),
  );
  app.post(base, async (request, reply) => created(reply, base, await products.create(actorOf(request), request.body)));
  app.put(one, async (request) => products.change(actorOf(request), idParam(request), request.body));
  app.post(`${one}/copy`, async (request, reply) =>
    created(reply, base, await products.copy(actorOf(request), idParam(request), request.body)),
  );
  app.post(`${one}/activate`, async (request) => products.setActive(actorOf(request), idParam(request), true));
  app.post(`${one}/deactivate`, async (request) => products.setActive(actorOf(request), idParam(request), false));

  app.post(`${one}/components`, async (request) => products.addComponent(actorOf(request), idParam(request), request.body));
  app.put(component, async (request) =>
    products.changeComponent(actorOf(request), idParam(request), idParam(request, "componentId"), request.body),
  );
  app.delete(component, async (request) => products.removeComponent(actorOf(request), idParam(request), idParam(request, "componentId")));

  app.post(`${one}/operations`, async (request) => products.addOperation(actorOf(request), idParam(request), request.body));
  app.put(operation, async (request) =>
    products.changeOperation(actorOf(request), idParam(request), idParam(request, "operationId"), request.body),
  );
  app.delete(operation, async (request) => products.removeOperation(actorOf(request), idParam(request), idParam(request, "operationId")));
}
