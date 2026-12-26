# PeopleOS current state

Inspection date: 2026-12-26. This document reflects the workspace code, not behavior verified against a production database. The workspace root has no Git metadata, so prior and current local changes cannot be separated with Git status. No `.env` file was edited or its values displayed; Prisma loaded the existing environment for schema validation/generation without connecting to a database.

## Stack and structure

- Frontend: React 18, JSX, Vite, Firebase JS SDK and responsive CSS.
- Backend: Node.js, readable CommonJS JavaScript and Express. API routes, controllers, middleware and services use separate directories.
- Canonical HR data, push-delivery outbox and audit-delivery queue: PostgreSQL through Prisma. MongoDB/Mongoose stores append-only audit events and best-effort notification delivery logs.
- Authentication: Firebase Google and phone sign-in; the API verifies Firebase ID tokens and resolves company membership in PostgreSQL. A local-only dev sign-in is also available when Vite is in development mode and the backend explicitly uses `NODE_ENV=development` plus `AUTH_DEV_BYPASS=true`.
- Deployment: root `render.yaml` for Render, `frontend/vercel.json` for Vercel SPA routing.

## Implemented code paths

- Company onboarding, membership and `ADMIN`/`MANAGER`/`EMPLOYEE` access checks.
- Employee directory/profile assignments, departments, work locations and invitations. Admins can bulk-onboard up to 100 employees by CSV using company-validated, atomic writes and one-time invite codes.
- Attendance work dates aware of company time zones and overnight shifts, GPS checks, bounded monthly aggregation, and conditional punch writes.
- Missed-punch requests and direct-report/admin decisions use the existing PunchRequest table; approved corrections fill missing punch times and recalculate attendance in one database transaction.
- Admins can reconcile past dates in bounded cursor batches to create missing ABSENT rows while skipping approved leave, holidays, weekly offs, rostered offs and existing attendance.
- Employee-requested shift swaps now wait for the named partner and then a scoped manager/admin decision; approval writes reciprocal roster overrides after revalidating both dates and shifts.
- Admins can browse a seven-day company-timezone roster, assign per-day overrides, and reconcile completed dates in bounded batches.
- Punch idempotency, saved response replay and append-only punch-event handling are implemented in code.
- Leave types, half-day balance units, working-day calculation using holidays/weekly offs/roster overrides, atomic balance reservations, one-step approval/rejection, cancellation, adjustment ledger and notifications are implemented in code.
- Leave policies now support upfront or company-timezone monthly accrual, annual caps and a configurable carry-forward cap. Balance creation and the scheduled CLI use unique append-only ledger keys, so retries do not grant the same month twice; accrual policies lock after balances exist.
- Comp-off earning/redemption is a separate workflow: full-day work on holidays/offs earns a credit after approval; future redemption reserves earliest-expiring credits, then consumes or releases them on decision. Credits expire under a company policy, append-only balance entries track changes, and approved redemption records `COMP_OFF` attendance without touching annual leave quotas. Daily maintenance now expires credits in bounded batches, alongside the lazy expiry fallback.
- ADMIN offboarding cases preserve employee records, add a six-task checklist, block completion until the last date and open work is resolved, revoke active access on completion and retain cancellation/completion audit history.
- Company asset inventory supports unique asset codes/serials, paginated list/search, ADMIN assignment/return/retirement and assignment history; employees see their own assets, managers see direct reports, and offboarding blocks until active assignments are returned.
- Formal ADMIN rehire reuses the employee record, restores a prior membership or rotates an invite for an unclaimed profile, and records employment periods from hire through offboarding. Admin directory rows show period history.
- ADMIN-only current compensation, monthly payroll snapshots, review/finalize transitions and finalized CSV export are implemented in code.
- CSV attendance reports, in-app notifications, opt-in Firebase browser push with a PostgreSQL outbox and bounded retry worker, server-generated request IDs with redacted structured request logs, API readiness checks and graceful shutdown are implemented.
- Important company, admin and approval audit events are queued in PostgreSQL and appended to MongoDB by a retrying worker; one-shot scheduled dispatch commands are available for push and audit delivery.
- Attendance reporting now includes timezone-aware monthly employee summaries, department totals, approved leave-day and weekly-off calculations, late arrivals and bounded date-range details; managers remain limited to direct reports.
- Leave now has a responsive month calendar using a tenant-scoped, bounded monthly request query; the existing leave table and decision history remain available beneath it.
- Admins can publish company announcements to active company members; notifications are bulk-created in PostgreSQL and audit metadata contains counts rather than announcement text when the audit queue is available.
- Employee expense claims support decimal amounts, categories, a 180-day date window, scoped manager/admin decisions, employee cancellation while pending, and audit/notification history. Receipt upload and payment settlement are not included.
- Employee helpdesk tickets support scoped ticket history, chronological replies, manager/admin triage, notifications and audit events. Employees can reopen resolved requests by replying and close them after resolution; attachments and private staff notes are not included.
- Company surveys support admin drafts and publish/close, three validated question types, one named response per active employee and paginated admin review; audit metadata does not include response text.
- Production startup validates required PostgreSQL/MongoDB/Firebase settings, exact HTTPS CORS origins and disabled auth bypass without printing secret values.
- `npm run jobs:dispatch-push` provides a bounded one-shot dispatcher for a separate scheduled runner; outbox leases keep it safe alongside the API's in-process worker.
- GitHub Actions workflow is authored for client generation, schema validation, a clean PostgreSQL migration run, backend tests and the frontend build; hosted execution is pending.

## Local verification state

A fresh disposable PostgreSQL 18 cluster is running on `127.0.0.1:55432` with database `peopleos_local`. All 16 checked-in migrations applied successfully and `npx prisma migrate status` reports the local schema is up to date. The demo seed includes an admin, a manager and a direct-report employee; the local IDs are `peopleos-local-admin`, `peopleos-local-manager` and `peopleos-local-employee`. No Firebase or paid SMS credentials are needed for these local sign-ins. MongoDB is optional for core workflows and is not connected in this local run.

The existing environment files were not edited or displayed. Migrations were not run against the previously configured remote database; its migration history is still unverified because the earlier read-only Prisma status attempt failed in Prisma's schema engine. Keep any future migration command pointed at a fresh local database or reviewed free-tier branch until that remote history is confirmed.

## Verified checks and limits

- Backend suite: 64 tests passed. Prisma validation and client generation passed; JavaScript syntax checks passed for backend source, tests and seed code.
- Frontend production build passed. The Vite development server starts with the native config loader; `http://127.0.0.1:5173` serves successfully.
- Local API runs at port 4000; `/api/health` and `/api/ready` passed. Smoke checks verified first-user company onboarding as ADMIN, employee invitation claim, admin/manager/employee sign-in, admin directory, manager direct-report scope, employee attendance dashboard, survey list and the `X-Dev-Uid` CORS preflight.
- These checks do not replace full browser/E2E, PostgreSQL concurrency, load or production latency testing. Hosted CI has not run.
- Payroll stores configured monthly base pay/allowances and a manual deduction; it does not calculate PF/ESI/TDS or other statutory amounts. Effective-dated salary history, proration and separate payroll roles are outstanding.
- The daily maintenance CLI has no external schedule. Offline punch sync uses a 20-event IndexedDB queue and a 36-hour timestamp window; verify the location in browser geolocation to exercise punches. Firebase push and Google/phone sign-in still require Firebase setup. Mongo audit delivery requires a MongoDB URI.
- Performance reviews and document workflows are absent. Expense receipts/payment settlement, helpdesk attachments/private notes/SLA timers, anonymous survey results/charts and asset depreciation/maintenance/purchasing are also absent.
