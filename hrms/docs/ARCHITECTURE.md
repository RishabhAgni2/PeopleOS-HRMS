# Architecture

PeopleOS is a modular monolith: one Express API process serves feature routers and controllers. PostgreSQL accessed through Prisma is the authority for business records and tenant membership. Firebase proves identity; it does not assign company roles. MongoDB receives append-only audit events and best-effort notification delivery logs.

## Request flow

1. Express assigns a server-generated request ID and records a redacted structured request log, then applies headers, CORS, request size bounds and rate limiting.
2. `authenticate` verifies the Firebase ID token and resolves/creates the local user identity.
3. `requireCompany` resolves the requested company only after checking a PostgreSQL membership for that user.
4. Route role middleware and feature controller checks authorize the operation and scope database queries by company and, for managers/employees, reporting/ownership scope.
5. Controllers validate inputs and call Prisma. Important actions queue redacted audit events in PostgreSQL; a retrying service appends them to MongoDB.
6. Central error middleware returns safe errors with the request ID for support lookup; it does not log request bodies, authentication headers or full error objects.

## Current folder responsibilities

- `src/routes`: HTTP paths and middleware composition.
- `src/controllers`: request validation, query orchestration and HTTP responses; business rules are currently mixed in some controllers.
- `src/middleware`: request context, Firebase authentication and company/role checks.
- `src/services`: Mongo audit integration and transactional attendance write/idempotency logic.
- `src/services/audit.service.js`: PostgreSQL-backed audit delivery queue, idempotent Mongo append, and best-effort push delivery logs.
- `src/services/leave.service.js`: transactional leave balance reservations, decisions, cancellations and ledger accounting.
- `src/jobs/runDailyMaintenance.js`: bounded daily leave balance/accrual and comp-off expiry command for an external scheduled runner.
- `src/services/payroll.service.js`: ADMIN-scoped compensation setup and immutable monthly payroll snapshots.
- `src/config`: Prisma, Firebase and external setup.
- `src/utils`: validation and error helpers.
- `prisma`: canonical models, migrations and seed.
- `PunchEvent` is an append-only PostgreSQL ledger; `PunchIdempotency` stores request fingerprints and response snapshots so retrying a completed request does not repeat the punch.
- `frontend/src/lib`: Firebase and reusable API calls.

## Constraints and next architecture steps

Avoid introducing microservices or Redis for the free-tier pilot. Keep one Prisma client per process and bounded DB connections. Move transaction-heavy policies into services as they are implemented. The PostgreSQL outbox makes delivery retryable; enqueue should be moved into the same transaction as each critical business mutation before claiming atomic audit coverage. Keep Render's temporary disk out of employee document workflows.
