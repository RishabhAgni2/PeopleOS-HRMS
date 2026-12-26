# Security notes

## Current controls

- Firebase Admin verifies ID tokens and checks revoked/disabled account state before protected API access.
- Local identity is keyed by Firebase UID; company role is read from PostgreSQL membership.
- Company selection is validated against membership on every company-scoped request. Linked employee records must belong to the selected company and remain active.
- Named permission middleware is applied to feature routes while retaining the stored `ADMIN`, `MANAGER`, and `EMPLOYEE` roles. Managers' directory, report, and approval queries are scoped to direct reports.
- Helmet, explicit origin allowlist, JSON body limit, and Express rate limiting are enabled.
- Each response has a server-generated request ID. Structured request logs include only method, route template, status and duration; error logs omit full objects, headers and request bodies.
- Employee invitation tokens are random, stored as SHA-256 hashes, expire after seven days, and are atomically consumed.
- Invitation administration can list, revoke or regenerate unclaimed tokens; list responses select safe fields and never return stored hashes.
- Employee role changes cannot grant ADMIN, demote an administrator, or demote a manager while reports remain. Profile changes validate tenant-owned references and reject reporting cycles.
- Important audit events are queued in PostgreSQL and delivered append-only to MongoDB with an idempotent event ID; metadata does not include authentication tokens. Audit enqueue currently follows the business operation in most controllers, so the DB mutation and audit queue insert are not yet one atomic transaction.
- Push opt-in is per browser and bound to the authenticated PostgreSQL user. Device tokens are never returned by API responses or written to logs; PostgreSQL uniqueness uses a SHA-256 token hash, and invalid provider tokens are deactivated. Push text is generic so HR details do not appear on lock screens. MongoDB delivery logs contain attempt/status and provider error codes, not tokens or notification contents.
- Compensation and payroll endpoints are ADMIN-only; salaries are not included in employee directory responses. Payroll line snapshots and leave balance/approval history have database-level append-only triggers in the pending migrations.
- Punch request replay records are scoped by company, employee, operation and key; the exact response is stored with the attendance transition in PostgreSQL.
- Shift-swap approval checks company membership, partner acceptance, manager scope, self-approval, date/shift snapshots and existing overlapping swaps; the pending migration adds database triggers that reject cross-company participant or shift references.
- Comp-off redemptions reserve credits transactionally, allocate earliest-expiring eligible credits, enforce manager/direct-report scope, and write append-only balance entries. Database checks and triggers enforce units, same-company employee/credit scope, and immutable ledger rows in the pending migration.
- Offboarding is ADMIN-only. Completion retains the employee record, revokes company access by setting inactive status, expires any unclaimed invite, blocks unresolved work and active direct reports, and records checklist/completion actions in Mongo audit events. The database enforces same-company employee scope and one open case per employee.

## Gaps to close

- Review and apply the initial schema plus all fifteen additive migrations on an isolated database, regenerate Prisma Client, and add PostgreSQL-backed cross-tenant, balance/accrual, expense/helpdesk/survey workflows, swap, offboarding, asset-assignment, rehire, audit/push-outbox and punch concurrency tests. The new CI workflow applies all 16 migration directories only to an ephemeral PostgreSQL 16 service; current unit tests use mocked Prisma calls.
- Granular `OWNER`, `HR_ADMIN`, `PAYROLL_ADMIN`, and `AUDITOR` roles and a database-managed permission editor are not available in the current three-role schema. ADMIN cannot be granted through these APIs, and there is no membership deletion endpoint; explicit owner-transfer workflows still need a reviewed schema change.
- Punch idempotency, leave balance/accrual/approval, shift-swap, comp-off, offboarding, asset assignment/return and rehire transitions are coded, but the new Prisma models cannot run until migration rollout and generated-client refresh are complete.
- Add rate limits differentiated by endpoint/user. Basic production configuration validation, request IDs, redacted request logs and safe error responses are now in place.
- Audit events now have a durable PostgreSQL delivery queue with idempotent Mongo inserts and bounded retry intervals. Enqueue is not yet part of the business mutation transaction in most routes, and queue delivery still needs real outage/recovery verification.
- Push delivery is best-effort: its PostgreSQL outbox retries bounded provider failures, but a sleeping free API process delays dispatch and Mongo delivery logging can be unavailable. Configure Firebase Cloud Messaging credentials and apply the push migration before enabling it.
- Browser GPS can be spoofed; geofencing is a location check, not proof of attendance.
- Selfie attendance must remain disabled until a secure end-to-end upload/storage workflow exists.

Never put Firebase service-account JSON, database URIs or other server secrets in Vite variables. Do not log OTPs, tokens, complete sensitive request bodies or private employee data. Never use configured live databases for destructive tests.
