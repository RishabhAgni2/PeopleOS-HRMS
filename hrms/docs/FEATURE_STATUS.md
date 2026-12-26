# Feature status

Status reflects code verified in this workspace, not roadmap intent. A fresh disposable local PostgreSQL 18 database has all 16 migrations applied; migration references below mean other databases, including the previously configured remote database, still need their own safe rollout.

## Completed in current starter

- Firebase Google/phone client integration and backend Firebase token verification.
- Company creation, membership, three roles, invite creation/claim, directory and active/inactive status.
- Named backend permissions for the three legacy roles; admin profile, employee role/status and invitation management.
- Employee directory search/pagination, same-company assignment validation, manager cycle prevention, and admin department setup UI.
- ADMIN CSV employee onboarding for up to 100 rows with strict header/field checks, tenant-scoped assignments, all-or-nothing database writes and one-time invitations returned to the admin.
- Attendance punch-in/out, GPS/geofence validation, history and monthly summary. Admin/manager reports include paged employee summaries, department totals, late arrivals, bounded date-range attendance detail and CSV export.
- Missed-punch regularization for the previous 30 days, with same-company MANAGER/ADMIN review, direct-report authorization, attendance conflict checks and transactional time correction/recalculation.
- ADMIN-triggered, cursor-paginated absence reconciliation for completed company workdays; it skips holidays, weekly offs, rostered offs, approved leave and existing attendance, and writes only missing ABSENT rows.
- Company-time-zone attendance work dates, overnight-shift date handling, bounded monthly aggregation, accuracy-config validation and conditional punch writes that reject concurrent duplicate check-in/check-out attempts.
- Idempotent online punches and append-only PostgreSQL punch events are implemented. Optional offline sync uses bounded IndexedDB batches, per-event idempotency, server timestamp-window validation, geofence checks and a persistent review flag. Both paths require the punch ledger migration and regenerated Prisma Client before runtime use.
- ADMIN-only compensation, decimal-safe monthly payroll snapshots, review/finalize transitions and CSV export are coded. The payroll migration is pending safe rollout; statutory calculations and payroll-specific database tests are not present.
- Shift creation, seven-day responsive roster UI with admin per-day override and manager direct-report read scope, departments, locations, holidays and company settings.
- Partner-accepted shift swaps with scoped manager/admin approval, date/leave/holiday/attendance eligibility checks and transactional reciprocal roster overrides. The additive migration and generated Prisma client are still pending rollout.
- Transactional leave request/approval balance reservations, company leave types, adjustment ledger and in-app notification APIs/UX are coded. Leave types support upfront or monthly accrual, capped carry-forward, an append-only accrual ledger and an idempotent CLI job; the new additive migration still needs safe rollout and the CLI still needs an external schedule.
- Comp-off earn and redeem requests, manager/admin approvals, future attendance marking, conflict checks against leave, configurable credit expiry, transactional reservations and an append-only balance ledger are coded. The daily maintenance CLI expires unused credits in bounded, repeatable batches; the additive migration and regenerated Prisma Client are still pending safe rollout.
- ADMIN offboarding cases retain employee history, seed a six-item checklist, record task and case audits, prevent duplicate open cases, block completion before the last day or with active reports/pending work, expire unused invitations, cancel pending shift swaps and then revoke access by deactivating the employee.
- ADMIN rehire reuses the retained employee profile, restores an existing membership or rotates an unclaimed invitation, and records a new employment period. Initial hire periods are created during manual/CSV onboarding; offboarding closes the active period.
- Company asset inventory includes tenant-unique asset codes/serials, paginated search, ADMIN assignment/return/retirement actions, retained assignment history and Mongo audit events. Offboarding cannot complete while the employee still has an active asset assignment.
- PostgreSQL-backed audit delivery queue with idempotent append to MongoDB, capped retry intervals, a one-shot scheduled-runner command, and append-only Mongo retention. The audit event is queued after most business mutations rather than in the same transaction; strict atomic audit coverage remains incomplete.
- Optional browser push notifications using Firebase Cloud Messaging, authenticated per-user device registration, a PostgreSQL transactional outbox with bounded retries, generic privacy-safe message text, and best-effort Mongo delivery logs. Requires Firebase web/admin setup and the new migration before runtime use; delivery may pause while a free API instance sleeps.
- ADMIN company announcements publish a bounded in-app notification to active company members and attempt to enqueue audit metadata containing recipient/length counts only; no new notification-schema migration is required.
- Expense claims record amount, currency, category, date, merchant and description; employees/managers submit, employees cancel pending claims, and direct-report managers or admins review with self-approval prevention, notification, audit event and bounded paginated history. The additive expense migration is pending rollout; receipts and reimbursement payout are not included.
- Helpdesk tickets store employee requests and chronological replies in PostgreSQL; employees see their own tickets, managers see their own and direct reports, and admins see company-wide tickets. Managers/admins can triage scoped tickets, status changes and notifications are recorded, employees can reopen a resolved ticket by replying, and closed tickets cannot receive replies. The additive migration is pending rollout; attachments, SLA timers and private staff-only notes are not included.
- Company surveys support ADMIN-created drafts with text, 1–5 rating and single-choice questions, publish/close transitions, one validated submission per active employee, and paginated named response review restricted to ADMIN. Response text stays in PostgreSQL; MongoDB audit metadata contains no answers. Anonymous responses, scheduled windows, editing published surveys and aggregate charts are not included.
- Offline attendance review notifications go to the linked direct manager, or company admins when the employee has no linked manager account.
- PostgreSQL readiness endpoint, graceful shutdown and Render build/start configuration with no automatic migration execution.
- Production startup validation for required PostgreSQL/MongoDB/Firebase configuration, HTTPS CORS origins, port range and disabled auth bypass.
- GitHub Actions CI workflow for disposable PostgreSQL migration deployment, schema/client validation, backend tests and frontend build; hosted run is still pending.

## In progress / incomplete

- Granular OWNER/HR_ADMIN/PAYROLL_ADMIN/AUDITOR roles, configurable permission administration, and explicit ownership transfer require a reviewed additive schema migration.
- Effective-dated history for department, manager, shift and compensation changes remains unavailable; employment periods only track hire/rehire through offboarding.
- Database-backed manager/cross-tenant tests and strict atomic audit enqueue with business mutations.
- Automated scheduled attendance close/reconciliation and database-backed verification for punch idempotency/event history/reconciliation; full attendance policy engine and effective-dated roster history.
- External scheduling for the daily maintenance CLI and database-backed balance race verification.
- Half-day comp-off redemption and PostgreSQL concurrency verification are not implemented. Expiry is also applied lazily on reads as a fallback.
- Offboarding is completed manually by an admin; automatic date-triggered access revocation is not implemented because free web services may sleep.
- Payroll dual-control roles, effective-dated compensation history, proration, benefits, payslip delivery and database-backed payroll transaction tests.
- Asset depreciation, purchase orders, maintenance, vendor tracking and bulk asset import are not implemented.
- Expense receipt upload, reimbursement settlement/payout and company-specific expense limits are not implemented.
- Helpdesk attachments, service-level timers, and internal-only staff notes are not implemented.
- Survey anonymous mode, scheduled publish windows, response editing, and aggregate charts/exports are not implemented.

## Not implemented

- Database-managed permission grants, owner transfer, payroll/auditor role profiles and effective-dated HR history beyond hire/rehire/offboarding periods.
- Payslip delivery, performance reviews and document workflow.
- Automatic attendance reconciliation scheduling and final payroll-period attendance locks. Admins can currently run bounded reconciliation from the Attendance page.
- OpenAPI/Swagger UI, hosted CI execution, PostgreSQL-backed workflow/concurrency tests, frontend/E2E coverage, external metrics/alerting and load/performance results.

## Feature-gated / external setup

- Google and phone sign-in require Firebase project/provider/domain configuration; phone SMS delivery is controlled by Firebase.
- Mongo audit persistence requires a valid MongoDB URI and the audit outbox migration. Events remain queued in PostgreSQL through Mongo outages; free-instance sleep can delay delivery unless the scheduled CLI is configured.
- Browser push requires the Firebase Cloud Messaging Web Push VAPID key in Vercel, Firebase Admin credentials in Render, and the push-device/outbox migration. The PostgreSQL notification stays available when push is disabled or delayed.
- Selfie attendance should be disabled; no secure upload flow exists.
- File uploads should remain unavailable until persistent secure object storage is configured.

## Compliance review

- Payroll/statutory calculations are not implemented. Any Indian PF/ESI/TDS/professional tax logic requires independent compliance review.
- Current payroll snapshots only sum configured monthly base pay and allowances, subtract an explicit manual deduction, and preserve the result. They do not calculate statutory or tax amounts.
- GPS geofencing can be spoofed and is not a fraud-proof mechanism.
