# Database design

PostgreSQL/Prisma is the canonical data store. The schema includes company membership, employee/shift/location records, employment periods, roster and punch history, daily attendance, leave and comp-off requests/ledgers, expense claims and decisions, helpdesk tickets and conversation messages, named company surveys and employee responses, offboarding cases/checklists, company assets and assignment/return history, holidays, payroll snapshots, notifications, push-device registrations, push-delivery outbox and a durable audit-event delivery queue. Queue rows are transport records, not canonical HR records; leases avoid concurrent dispatch and allow stale jobs to recover. Successfully delivered audit queue metadata is removed after 30 days; MongoDB remains the append-only audit store and also holds best-effort notification delivery-attempt logs.

Tenant-scoped records generally carry `companyId`; indexes exist for common company/status/date and employee/date lookups. Existing uniqueness includes Firebase UID, company slug, company/user membership, company/employee code, employee/work date attendance, employee/date roster, company/holiday date and company/department name.

Membership separates provider identity from an employee record. This supports company membership without automatic email/phone matching. MongoDB is not a canonical record store.

## Known model limitations

- Roles are a fixed enum; permission grants and owner/auditor/payroll roles are not modeled.
- Several child foreign keys are individually valid but not constrained as composite `(companyId, id)` references; application validation must prevent cross-tenant links.
- Attendance remains a mutable daily aggregate; successful punches also have a separate append-only event record.
- Annual leave request `days` is stored as a float, though balance units and accounting entries use integers representing half-days.
- Leave policies preserve the existing `UPFRONT` behavior by default. Monthly accrual is capped at the configured annual allowance and credits the current company-local month; ledger keys make scheduled reruns idempotent. Carry-forward copies only the prior year's unused available units up to the configured cap; reserved pending requests do not carry.
- Comp-off supports full-day earning and redemption only. Daily maintenance records expiration in bounded batches; schedule the maintenance CLI externally.
- Offboarding keeps completed employee records and uses a nullable unique open-case key to enforce at most one active case per employee. Access revocation is admin-triggered rather than scheduled.
- Push preferences are opt-in per browser only; there are no per-company or per-notification delivery preferences.
- Shifts/manager/department/location assignments are not effective-dated.

## Migration rules

Review `schema.prisma`, migration history and generated SQL before every schema change. Use additive migrations and test only against an isolated database/branch. Do not reset, drop or overwrite existing data. All fifteen feature migrations have been applied to a fresh disposable local database; the configured remote database history remains unverified and was not modified.
