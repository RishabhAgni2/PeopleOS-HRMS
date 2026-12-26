# PeopleOS implementation plan

Work is organized as working vertical slices. Keep JavaScript, JSX, Express, PostgreSQL/Prisma, MongoDB audit sink, Firebase Auth, Render and Vercel. Do not reset the configured database or apply a migration to it without reviewing the generated SQL and confirming the target is safe.

## Phase 1 — Security, tenant access and core employee management

Dependencies: existing Prisma schema and Firebase membership flow.

- Verify identity and membership on every request; reject production auth bypass and protect company-scoped resources.
- Add employee profile assignments and safe onboarding UI; validate all selected IDs against the active tenant and prevent invalid manager assignments.
- Add query bounds, pagination and search to employee directory; preserve existing API behavior where feasible.
- Add role/permission groundwork without granting new privileges implicitly; maintain `ADMIN`, `MANAGER`, `EMPLOYEE` compatibility.
- Add tests around pure authorization/validation logic and isolated tenant access where a test database can be configured.

Acceptance: admin can configure an employee’s department, reporting manager, shift and eligible work locations when creating the invite; managers can only see direct reports; malformed or cross-company references are rejected; the app builds and API validation succeeds.

Progress (2026-12-14 checkpoint): Phase 1 used the existing schema. Firebase identity and company membership checks, named permissions for the three legacy roles, same-company employee assignments, safe Employee/Manager role changes, invitation management and a searchable paginated directory were implemented. Twenty unit tests covered policy, validation and query construction. At that checkpoint, granular roles, employment history and bulk onboarding/offboarding remained future work; later phase updates record subsequent implementation.

## Phase 2 — Attendance and roster

- Separate immutable punch events from calculated daily attendance; add durable request idempotency, policy calculation, time-zone-aware work dates, and reconciliation.
- Add shift editing, effective assignments, roster UI, regularization and approval history.
- Keep overtime calculation tied to the configured shift and attendance policy; the comp-off credit/approval ledger is implemented in the leave/approval phase update below.

Progress (2026-12-16): The attendance flow now has company-local/overnight work dates, bounded monthly aggregation, and conditional attendance writes. This increment adds a PostgreSQL idempotency record and append-only punch event in the same transaction as each successful punch, stores the response for exact retries, and rejects reuse of a key with a changed request. The browser retains the key and original payload after network/5xx failures. An additive migration has been authored but not applied; Prisma client regeneration is also pending because a running Node process holds the Windows query-engine DLL. Review the migration against an isolated database, stop the backend, regenerate the client, then apply it before using the new punch flow. Real PostgreSQL concurrency and recovery tests remain outstanding.

Progress (2026-12-16): Added missed-punch requests using the existing PunchRequest schema, strict company-local date/time validation, a 30-day correction window, holiday/weekly-off/roster/approved-leave checks, notifications, direct-report MANAGER/Admin approval, conflict-safe attendance updates and server-side worked/overtime recalculation. No new schema migration is needed for this path. Unit/policy tests cover overnight timestamps and missing-time rules; database-backed concurrent approval verification remains outstanding.

Progress (2026-12-16): Added ADMIN-triggered company-day absence reconciliation with a two-calendar-day safety delay, 250-employee UI batches (API cap 500), cursor continuation, joining-date filtering, approved-leave/holiday/roster/weekly-off exclusion and `createMany(skipDuplicates)` writes. The operation only inserts missing ABSENT rows, is retry-safe, and records an audit event per batch. Automated scheduling and PostgreSQL race verification remain future work.

Progress (2026-12-19): Added offline attendance syncing after normal punches. The browser keeps up to 20 idempotency-keyed events in IndexedDB, scoped to the Firebase user and selected company, and syncs them chronologically when online. The backend validates ISO client times (maximum 36 hours old, five minutes future skew), coordinates, GPS accuracy, assigned geofences and per-item request keys; each successful event is stored in the append-only punch ledger and the attendance row is flagged for manager review. Rejections remain on-device with their time/reason for a manual regularization; transient failures remain retryable. This uses the existing punch migration, which still must be reviewed/applied before the flow can run against PostgreSQL.

Progress (2026-12-16): Added a seven-day roster API/UI with manager direct-report read scope, paged employee lists, admin day-level shift/off overrides, and company-timezone date bounds (today through 90 days ahead). Shift/employee lookups remain tenant-scoped. Effective-dated roster history and team bulk assignment are still future work.

Progress (2026-12-16): Added employee-to-partner-to-manager/admin shift swaps. The partner explicitly accepts before approval; the backend enforces active same-company participants, future scheduled dates, no leave/holiday/attendance/conflicting swap, self-approval protection, manager scope and stale shift snapshot checks. Final approval applies both roster changes atomically. An additive migration with database tenant-scope checks is authored but remains pending review/application and Prisma Client regeneration.

Acceptance: duplicate/concurrent punch requests cannot create a second active session; corrections preserve original data; past attendance can be recalculated safely.

## Phase 3 — Leave, approvals and notifications

- Add leave types/policies, balance ledger, pending reservations, accrual jobs and cancellation.
- Build reusable transactional approval transitions and PostgreSQL-backed notifications.

Acceptance: approval decisions are atomic, authorized, auditable, and balances cannot go negative under concurrent requests.

Progress (2026-12-16): Added company-configurable leave types with half-day annual allowances, server-calculated working days (employee shift weekly offs and company holidays excluded), yearly employee balances, atomic balance reservations, adjustments, approval/rejection/cancellation ledger entries, and append-only decision history. Pending requests reserve balance; approval consumes it; rejection or eligible cancellation restores it. Request, balance, ledger, decision and in-app notification writes share PostgreSQL transactions.

Progress (2026-12-17): Added upfront or monthly leave accrual, annual entitlement caps, optional unused-balance carry-forward caps and the append-only ledger actions for each credit. Current-month credits use the company timezone and idempotent year/month ledger keys. `npm run jobs:daily-maintenance` initializes active employees' balances, credits due monthly accruals and expires comp-off credits in bounded batches; reruns are safe. New leave policies preserve existing behavior by default and cannot be changed after balances exist. The additive `20261216080000_leave_accrual_carry_forward` migration is authored but not applied; Prisma Client refresh, isolated database review and an external production schedule remain prerequisites.

Progress (2026-12-19): Added company-configurable leave approval modes. New requests snapshot either manager-or-admin final approval or a manager-then-admin sequence; the manager's approval records stage history and advances to admin without consuming the reserved balance. Missing manager account links route requests directly to admins. Managers only receive actionable items for their current approval stage; admins may finalize either stage. The additive `20261219020000_leave_multi_step_approvals` migration is authored but not applied; database-backed race and authorization verification remain outstanding.

Progress (2026-12-19): Added a responsive leave month calendar with a month-scoped request query, employee/manager/admin tenant scope, bounded 100-row response, visible status and approval-stage labels, and a loading/error path. No database migration was needed.

Progress (2026-12-19): Added opt-in Firebase browser push for in-app notification events. Device tokens are user-owned, never returned or logged, and use a SHA-256 unique hash; generic push messages avoid exposing HR details on lock screens. Notification and per-device outbox rows are created in the same PostgreSQL transaction, dispatch claims use expiring leases and bounded exponential retries, invalid tokens are disabled, and MongoDB stores best-effort attempt logs. The UI lets each signed-in user enable or disable the current browser. The additive `20261219000000_notification_push_delivery` migration is authored but not applied; Firebase VAPID/Admin configuration and a wakeful API process are prerequisites, and free-instance sleep may delay delivery.

Progress (2026-12-16): Added a separate comp-off lifecycle for earning one day after completed full-day work on an off-day/holiday and redeeming credits for one future scheduled day. Redemptions reserve earliest-expiring eligible credit units atomically, approvals consume them and add `COMP_OFF` attendance, rejections release units, and expired available units are recorded in an append-only PostgreSQL ledger. Employees can cancel pending requests and restore an approved redemption before its scheduled date. Company admins configure credit validity from 30 to 365 days. Leave requests and comp-off requests/attendance are checked for conflicting dates. A later daily maintenance command now processes expiry in bounded batches in addition to lazy expiry on reads. The additive `20261216040000_compoff_lifecycle` migration is authored but not applied; PostgreSQL concurrency verification and generated Prisma Client refresh remain outstanding.

## Phase 4 — Payroll and reports

- Add permission-restricted compensation, payroll draft/review/finalization, immutable snapshots and reports/exports.
- Use decimal-safe financial calculations; legal payroll formulas require independent compliance review.

Progress (2026-12-16): Added ADMIN-only compensation setup, exact decimal monthly pay values, same-currency monthly payroll snapshots, conditional DRAFT -> REVIEWED -> FINALIZED transitions, snapshot CSV export and audit events. Runs require every active employee to have compensation effective at the period start; historical periods are blocked because effective-dated employment history is not yet available. No statutory tax, PF, ESI or other legal formulas are calculated. The additive snapshot migration has not been applied and needs regenerated Prisma client plus isolated-database review.

Progress (2026-12-19): Expanded attendance reporting with company-timezone month selection, paged employee summaries, department totals, approved leave-day and weekly-off calculations, bounded late-arrival lists, and up-to-31-day detail ranges. Managers remain scoped to direct reports. The existing attendance index supports these queries; no schema migration was added. Real database performance and report reconciliation still need verification against synthetic company data.

Acceptance: duplicate payroll periods are prevented and historical payslips remain immutable.

## Phase 5 — Onboarding and additional HR modules

- Add employee lifecycle flows and, incrementally, performance, expenses, assets, helpdesk, announcements, surveys and document metadata.
- Feature-gate uploads unless secure persistent storage is configured.

Progress (2026-12-16): Added an ADMIN CSV onboarding flow with a downloadable template, exact header/order validation, a 100-row and 256 KB cap, field/date/role checks, same-company department/shift/manager validation, atomic all-or-nothing employee+invite writes, and one-time invitation codes shown after successful import. The importer does not match or merge user identities by email/phone. Performance, survey and document modules remain outstanding; helpdesk, asset inventory and expense claims are tracked separately below.

Progress (2026-12-16): Added ADMIN-managed offboarding cases with a retained employee record, one-open-case database uniqueness, a default exit checklist, date-gated completion, task/action audit events and cancellation history. Completion preserves attendance/payroll/leave history, blocks active manager reports and unresolved attendance/leave/comp-off work, expires unclaimed invitations and cancels pending shift swaps with participant notifications before setting the employee inactive. Completed cases cannot be reactivated through the ordinary status endpoint. Scheduled auto-deactivation remains future work. The additive `20261216050000_employee_offboarding` migration is authored but not applied.

Progress (2026-12-16): Added an ADMIN company asset register with tenant-unique asset/serial identifiers, bounded search and pagination, available/assigned/retired states, single-active-assignment enforcement, return history, and Mongo audit events. Employees see their own assignments and managers see their own plus direct reports. Offboarding completion now also requires all company assets to be returned. The additive `20261216060000_asset_inventory` migration is authored but not applied. Depreciation, maintenance, purchasing and bulk asset import remain future work.

Progress (2026-12-17): Added hire/rehire employment periods, a date-gated ADMIN rehire endpoint and People-page action, and period history for admins. New manual/CSV hires create their initial period; offboarding closes it atomically with deactivation; rehire opens a new period and either restores the existing Firebase-linked membership or rotates a one-time invite if it was never claimed. Migration backfill covers active employees and employees with completed formal offboarding; legacy inactive employees without an offboarding case have no reliable end date and are not assigned invented history. Effective-dated changes to compensation, department, manager or shift remain future work. The additive `20261216070000_employment_periods` migration is authored but not applied.

Progress (2026-12-19): Added an ADMIN company announcement composer. The server validates title/message length, selects active tenant members, caps a publish at 5,000 recipients, bulk-creates in-app notification rows and attempts to queue audit metadata with counts only. Recipients see the announcement in their normal notification list; no new notification-schema migration or push delivery is used for announcements.

Progress (2026-12-19): Added employee expense claims with decimal-safe monetary input, company-timezone purchase dates limited to the prior 180 days, employee/manager/admin data scopes, manager or admin approval, rejection reasons, employee cancellation while pending, transactional status and notification updates, audit events and bounded pagination. A new additive migration creates the claim table, indexes, state/amount/currency constraints and tenant-scope trigger. Receipt upload and payment settlement are not included; migration deployment and PostgreSQL-backed workflow checks remain pending.

Progress (2026-12-20): Added employee helpdesk tickets with company-scoped access, direct-report manager triage, chronological PostgreSQL conversation messages, status updates, notifications, and audit events. Employees can reopen resolved tickets by replying and close resolved tickets; closed tickets reject further replies. A new additive migration creates ticket/message tables, query indexes, status checks and tenant-scope triggers. Attachments, SLA timers, internal-only notes, migration rollout and PostgreSQL-backed workflow verification remain outstanding.

Progress (2026-12-20): Added named company surveys. ADMIN can create bounded drafts with text, 1–5 rating and single-choice questions, publish/close them, and review named responses in pages. Active linked employees can submit one server-validated response per published survey; audit metadata records only IDs and answer counts, while answers remain in PostgreSQL. The new additive migration adds normalized survey, question, response and answer tables with uniqueness and tenant-scope constraints. Anonymous mode, scheduling, response editing, charts/exports, migration rollout and PostgreSQL-backed workflow verification remain outstanding.

## Phase 6 — Quality and deployment

- Add unit/integration/frontend/E2E coverage against isolated synthetic data, CI, load scripts, API docs, structured logging, readiness checks and graceful shutdown.
- Measure latency and resource use before making performance claims.

Progress (2026-12-16; updated 2026-12-20): Added `/api/ready` with a PostgreSQL probe, graceful HTTP/Prisma/Mongo shutdown and a root Render Blueprint that generates Prisma Client but does not auto-apply migrations. Vercel SPA rewrite is configured. Added a GitHub Actions workflow for backend tests, Prisma generation/schema validation, clean PostgreSQL migration deployment/status, and frontend build. Sixty mocked/unit tests passed before the comp-off, offboarding, asset and employment-period increments; the hosted workflow has not run yet. Application DB integration/E2E, load/performance measurements and external structured observability remain outstanding. Fourteen additive migrations require isolated review and rollout to the actual deployment database.

Progress (2026-12-19): Added server-generated `X-Request-Id` values, request ID echo in safe errors, and structured request logs containing only route template, method, status and duration. The API does not log authorization headers, query values, request bodies or full error objects. The ID can be included in support reports; a hosted log/metrics service and latency measurements are not configured.

Progress (2026-12-19): Added a one-shot `npm run jobs:dispatch-push` command that drains up to 100 due outbox rows with the same claim leases as the API worker. It can be run by a managed scheduler when a free web instance sleeps; no separate scheduler has been configured.

Progress (2026-12-19): Added a PostgreSQL audit-event delivery queue, stable event IDs with a sparse unique Mongo index (preserving existing documents), capped-backoff retries, one-shot `npm run jobs:dispatch-audit`, and bounded cleanup of delivered queue metadata after 30 days. Existing important admin/approval actions now survive Mongo outages once `20261219010000_audit_event_delivery` is applied. Most event enqueue calls still happen after the business operation commits, so same-transaction coverage and database-backed outage/recovery checks remain outstanding.

Progress (2026-12-19): Added production startup validation for PostgreSQL URLs, MongoDB URI, Firebase project/admin credentials, exact HTTPS frontend origins, port bounds and the development auth bypass. Validation errors report setting names only; no environment values are logged.

## Migration and environment safety

- Prefer additive migrations and review generated SQL before deployment.
- Never use `prisma migrate reset`, `db push --force-reset`, or destructive SQL against configured data.
- Use a local/isolated PostgreSQL database or Neon branch for schema validation and migration tests.
- Real `.env` files are user-owned secrets and must not be overwritten.
