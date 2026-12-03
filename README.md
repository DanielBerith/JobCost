# JobCost

Bills of materials and job costing. It knows what a product costs through all its sub-assemblies, and compares that with what a job
really took.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How a cost is worked out

| Part | Rule |
| --- | --- |
| Material | Quantity, plus its scrap percentage, at the cost of the material |
| Sub-assembly | The same, at the cost of everything in it. Scrap of a sub-assembly also counts for what it is made of |
| Labour | Minutes of each operation at its hourly rate |
| Overhead | A percentage of the labour cost, set per product |
| Job estimate | All materials and hours for the quantity of the job, at the costs when it was planned or last changed. Fixed once the job starts |
| Actual cost | Materials at their cost when they were issued, and hours at the rate they were booked with, plus overhead |

A variance is positive when a job costs more than estimated. It is split into a part because more was used and a part because the price
was higher. Costs per unit have four decimals, and amounts on a job two.

## What is built

- **Materials** with a unit and a cost. A material can be replaced in every product at once.
- **Products** with a multi-level bill of materials and labour operations. A product that would need itself is rejected, with the path
  that leads back to it.
- **Cost updates**: a change of a material, component or operation calculates every product that uses it again, in the same transaction.
  Several costs can be changed together, and a preview shows what another cost would do.
- **Cost history** of materials and products, with the reason of each change.
- **Where used**: the products that need a material or sub-assembly, also indirectly.
- **Requirements** for any quantity of a product, with a CSV of the materials.
- **Jobs** with the statuses `Planned`, `InProgress`, `Completed` and `Closed`. Any other change of status is rejected with
  `409 Conflict`. A planned job that won't be made can be closed as well.
- **Bookings**: materials issued and returned, and hours worked, from the start of a job until it is closed.
- **Variance report** per job with a line for each material and operation, and totals per product for a period.
- **One writer at a time**: every write runs in one SQLite transaction that takes the write lock before it reads, so two changes can't
  make products need each other. Saving a stale copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Material`, `Product`, `Component`, `Operation`, `CostChange`, `Job`, `PlannedMaterial`, `PlannedOperation`, `MaterialIssue` and
  `LabourBooking`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `CostChanged`, for a material and for every product that changes with it;
  - `JobOverEstimate`, when a job starts to cost more than estimated;
  - `JobCompleted`, with the quantity made and its cost so far.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: a table with two sub-assemblies, two price changes, and jobs in every status, below and above their estimate.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Production scheduling
- Stock reservation
- Alternative versions of a bill of materials
- By-products
- Quoting with margin

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and records.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5102`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `jobcost.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5102` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `jobcost.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: product 3 is the table, and job 5 is in progress.

```bash
TODAY=$(date -u +%F)

# What a table costs, and what ten of them take
curl http://localhost:5102/api/products/3/cost
curl "http://localhost:5102/api/products/3/requirements?quantity=10"
curl "http://localhost:5102/api/products/3/requirements/export?quantity=10"

# See what a new steel price would do, then change it
curl "http://localhost:5102/api/materials/1/cost-preview?cost=3.80"
curl -X PUT http://localhost:5102/api/materials/1/cost -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"cost":3.80,"reason":"New price list"}'
curl "http://localhost:5102/api/cost-changes?kind=Product&itemId=3"

# The frame is part of the table, so the table can't be part of the frame
curl -X POST http://localhost:5102/api/products/1/components -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"subAssemblyId":3,"quantity":1}'

# Create a stool from a frame and a material
curl -X POST http://localhost:5102/api/products -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"code":"STOOL-100","name":"Stool","overheadPercent":30}'
curl -X POST http://localhost:5102/api/products/4/components -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"subAssemblyId":1,"quantity":1}'
curl -X POST http://localhost:5102/api/products/4/components -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"materialId":2,"quantity":0.2,"scrapPercent":15}'
curl -X POST http://localhost:5102/api/products/4/operations -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"name":"Assembly","minutes":10,"hourlyRate":34}'

# Plan and start a job for it
curl -X POST http://localhost:5102/api/jobs -H "X-Actor: user2" -H "Content-Type: application/json" -d '{"productId":4,"quantity":25}'
curl -X POST http://localhost:5102/api/jobs/6/start -H "X-Actor: user2"

# Book materials and hours on the job that was already running, and see how it does
curl http://localhost:5102/api/jobs/5
curl -X POST http://localhost:5102/api/jobs/5/material-issues -H "X-Actor: user3" -H "Content-Type: application/json" \
     -d '{"materialId":1,"quantity":140}'
curl -X POST http://localhost:5102/api/jobs/5/labour -H "X-Actor: user3" -H "Content-Type: application/json" \
     -d '{"operationId":12,"worker":"Employee 001","workedOn":"'$TODAY'","hours":7.5}'
curl -X POST http://localhost:5102/api/jobs/5/complete -H "X-Actor: user3" -H "Content-Type: application/json" -d '{"quantityMade":39}'
curl http://localhost:5102/api/jobs/5/variance

# Costs per product, and what happened to a job
curl http://localhost:5102/api/job-costs
curl "http://localhost:5102/api/audit?entityType=Job&entityId=5"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/materials` | List (`search`, `isActive`, paging) |
| GET | `/api/materials/{id}` | One material |
| GET | `/api/materials/{id}/where-used` | Products that need it |
| GET | `/api/materials/{id}/cost-preview` | What products would cost with another cost (`cost`) |
| POST | `/api/materials` | Create (`code`, `name`, `unit`, `cost`) |
| PUT | `/api/materials/{id}` | Rename |
| PUT | `/api/materials/{id}/cost` | Change the cost (`cost`, `reason`) |
| PUT | `/api/material-costs` | Change several costs (`costs` with `materialId` and `cost`, `reason`) |
| POST | `/api/materials/{id}/replace` | Use another material in every product (`materialId`) |
| POST | `/api/materials/{id}/activate`, `/deactivate` | Change the active flag |
| GET | `/api/cost-changes` | Cost history (`kind`, `itemId`, `from`, `to`, paging) |
| GET | `/api/products` | List (`search`, `isActive`, paging) |
| GET | `/api/products/{id}` | One product with its components and operations |
| GET | `/api/products/{id}/cost` | Cost of one unit, with every level below it |
| GET | `/api/products/{id}/requirements` | Materials and hours (`quantity`) |
| GET | `/api/products/{id}/requirements/export` | The materials as CSV |
| GET | `/api/products/{id}/where-used` | Products that need it |
| POST | `/api/products` | Create (`code`, `name`, optional `overheadPercent`) |
| PUT | `/api/products/{id}` | Change (`name`, `overheadPercent`) |
| POST | `/api/products/{id}/copy` | Make the same product with another code (`code`, `name`) |
| POST | `/api/products/{id}/activate`, `/deactivate` | Change the active flag |
| POST | `/api/products/{id}/components` | Add a component (`materialId` or `subAssemblyId`, `quantity`, optional `scrapPercent`) |
| PUT | `/api/products/{id}/components/{componentId}` | Change it (`quantity`, `scrapPercent`) |
| DELETE | `/api/products/{id}/components/{componentId}` | Remove it |
| POST | `/api/products/{id}/operations` | Add an operation (`name`, `minutes`, `hourlyRate`) |
| PUT | `/api/products/{id}/operations/{operationId}` | Change it |
| DELETE | `/api/products/{id}/operations/{operationId}` | Remove it |
| GET | `/api/jobs` | List (`search`, `productId`, `status`, `isOverEstimate`, `dueBy`, paging) |
| GET | `/api/jobs/{id}` | One job with its estimate |
| GET | `/api/jobs/{id}/variance` | Estimated and actual cost |
| POST | `/api/jobs` | Plan (`productId`, `quantity`, optional `dueOn`) |
| PUT | `/api/jobs/{id}` | Change a planned job and estimate it again |
| POST | `/api/jobs/{id}/start` | Start |
| POST | `/api/jobs/{id}/complete` | Complete (`quantityMade`) |
| POST | `/api/jobs/{id}/close` | Close |
| GET | `/api/job-costs` | Totals of completed jobs per product (`from`, `to`, paging) |
| GET | `/api/material-issues` | List (`jobId`, `materialId`, `from`, `to`, paging) |
| POST | `/api/jobs/{id}/material-issues` | Issue material (`materialId`, `quantity`) |
| POST | `/api/jobs/{id}/material-returns` | Take material back |
| GET | `/api/labour` | List (`jobId`, `worker`, `from`, `to`, paging) |
| POST | `/api/jobs/{id}/labour` | Book hours (`operationId`, `worker`, `workedOn`, `hours`, optional `hourlyRate`) |
| DELETE | `/api/labour/{id}` | Remove a booking |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `circular_reference`,
  `job_started` or `not_issued`.

## Project layout

```
src/
  domain/          Materials, products, cost calculation, jobs, bookings, variances
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
