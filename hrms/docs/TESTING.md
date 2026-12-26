# Testing

Sixty Node built-in tests pass. They cover validation, permissions, tenant checks, employee directory behavior, employee CSV format/validation, attendance work-date rules, absent-day reconciliation policy, missed-punch time validation/overnight/off-day handling, shift-swap windows/overlap/roster transitions, punch row races/idempotency, leave workday calculation/balance reservation/approval, and mocked payroll decimal snapshots, required compensation, currency consistency and run transitions. Prisma calls in this suite are mocked. The root `.github/workflows/ci.yml` is configured to generate the client, validate and apply all migrations to a disposable PostgreSQL 16 service, then run tests and build the frontend. It has not been executed by a hosted GitHub run yet; DB-backed application concurrency, frontend component and E2E tests are still absent. The app has not been performance or load tested. Run the local unit suite with `npm test` from `backend`.

## Planned test layers

- Unit: input validators, geofence distance, shift duration/time-zone calculations, approval transitions, leave balances and decimal-safe payroll policies.
- Integration: Firebase verification boundary, onboarding, employee invitation, tenant isolation, employee assignments, attendance concurrency, leave approvals and rate limiting.
- Frontend: sign-in states, employee assignment form, punch/leave flows, company switching and errors.
- End-to-end: company setup through employee joining and manager approvals using synthetic data.
- Load: reproducible 10/25/50 concurrent request and punch bursts, with P95/P99, error rate, memory and connection counts.

Tests must use isolated databases or Firebase emulators/mocks. Do not run destructive tests against `.env`-configured Neon/Postgres. Add commands to `package.json` as each test layer is implemented.
