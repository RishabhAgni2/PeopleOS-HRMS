# Deployment

PeopleOS is configured for a Vercel Vite frontend, a Render Express API, PostgreSQL (Neon or Render), MongoDB Atlas and Firebase Authentication. The repository-root `render.yaml` builds and starts the API without automatically applying database changes.

## Configure the providers

1. Create PostgreSQL and MongoDB databases. For PostgreSQL, keep a pooled runtime URL in `DATABASE_URL` and a direct URL in `DIRECT_URL` when the provider supports both. Use low pool limits on free plans.
2. In Firebase, enable Google and Phone sign-in, add the Vercel production domain to authorized domains, and configure phone SMS. In Cloud Messaging, create a Web Push certificate key pair and put its public key in Vercel as `VITE_FIREBASE_VAPID_KEY`. Also add the Firebase web app's `messagingSenderId` to Vercel as `VITE_FIREBASE_MESSAGING_SENDER_ID`. Add a Firebase Admin service account for the same project to Render as the backend-only `FIREBASE_SERVICE_ACCOUNT_JSON` secret; it must be allowed to send Firebase Cloud Messaging messages.
3. Create a Render web service from the repository root blueprint. Add backend variables from `backend/.env.example`; set `FRONTEND_ORIGIN` to exact HTTPS Vercel origin(s), separated by commas if needed. Set `DATABASE_URL`, `DIRECT_URL`, `MONGODB_URI`, `FIREBASE_PROJECT_ID`, and `FIREBASE_SERVICE_ACCOUNT_JSON`. Production startup validates these settings and exits without printing secret values if any are missing or malformed. Render checks `/api/ready`, which returns 503 when PostgreSQL is unavailable.
4. Create a Vercel project with root directory `hrms/frontend`. Set `VITE_API_URL` to the Render API base ending in `/api`, the five public Firebase web configuration values, and `VITE_FIREBASE_VAPID_KEY`. Do not add Firebase Admin or database secrets to Vercel.

## Database rollout

The repository has one initial schema migration plus fifteen additive migrations for attendance punch history/idempotency, leave balances/approval ledgers and accrual policy, payroll snapshots, partner-accepted shift swaps, comp-off, employee offboarding, the company asset register, employment periods/rehire, browser push devices/outbox, durable audit-event delivery, multi-step leave approvals, expense claims, helpdesk tickets and employee surveys (16 migration directories total). All 16 migrations were applied to a fresh disposable PostgreSQL 18 database for local testing. The previously configured remote database was not migrated; its current history is unverified because a read-only `npx prisma migrate status` attempt failed in Prisma's schema engine.

1. Back up the target database and inspect `npx prisma migrate status` to understand its current migration history.
2. Create a separate Neon branch or isolated PostgreSQL database. Point `DATABASE_URL` and `DIRECT_URL` at that target, stop any local Node server that has the Prisma query-engine DLL open on Windows, then run `npm run prisma:generate` and `npm run prisma:migrate` from `hrms/backend`.
3. Review the SQL in `backend/prisma/migrations/`, exercise the app against synthetic data, and verify existing records are preserved.
4. Only after review, apply those same migrations to production with a one-off Render shell/release action. Keep migration deployment out of `startCommand`; API restarts must not implicitly alter the database.
5. Redeploy the API and frontend, verify `/api/health`, `/api/ready`, Firebase sign-in and one test company workflow.

Do not run `prisma migrate reset` or `db push --force-reset` against existing data. If the configured database was initialized without the checked-in migration history, stop and reconcile that history before deployment rather than marking migrations applied blindly.

## Browser push notifications

Push is opt-in per browser. The notification itself remains in PostgreSQL; a transactional PostgreSQL outbox queues a generic push alert, and MongoDB records best-effort delivery attempts without storing device tokens or notification text. Apply and review `20261219000000_notification_push_delivery` before using device registration. Keep the VAPID public key in Vercel and the Firebase Admin credential in Render. While the API process is awake it checks the outbox every ten seconds; a separate scheduler can run `npm run jobs:dispatch-push` from `backend` to drain up to 100 queued deliveries per invocation. Give that job the same PostgreSQL, Firebase Admin and optional MongoDB environment values as the API. A sleeping free web instance can delay its in-process worker; a separate scheduled runner avoids depending on web traffic. In-app notifications remain available independently of browser permission and push-provider availability.

## Audit event delivery

Admin and approval audit events are queued in PostgreSQL, then appended to MongoDB with a stable event ID so retries cannot duplicate the Mongo record. Review and apply `20261219010000_audit_event_delivery` before relying on the durable queue. The API attempts delivery while awake; `npm run jobs:dispatch-audit` can drain up to 100 events from a separate scheduled runner and needs `DATABASE_URL` plus `MONGODB_URI`. Failed Mongo writes retry with capped backoff; delivered queue metadata is removed after 30 days while the Mongo audit record remains. Most controllers enqueue after the primary operation commits, so the mutation and queue insertion are not yet a single atomic write.

## Scheduled leave accrual

The CLI command `npm run jobs:daily-maintenance` (from `hrms/backend`) initializes leave balances for active employees, credits any due monthly accrual and expires unused comp-off credits using each company's local date. It processes leave balances and employees in batches; idempotent ledger keys and conditional writes make reruns safe after a timeout. Configure a daily Render Cron Job or another managed scheduler to run this command with the same pooled `DATABASE_URL` as the API. It does not need Firebase or MongoDB credentials. No scheduler is currently configured in `render.yaml`; the app does not rely on an in-process timer for this maintenance because free web instances can sleep or restart. `npm run jobs:leave-accrual` remains as an alias.

## Free-tier notes

Render and free database plans can sleep, throttle connections and add cold-start latency. Mongo is optional for core API access; audit events remain in PostgreSQL's queue while Mongo is unavailable, while push delivery-attempt logs are best-effort. The API is a single process and does not need Redis for this pilot. Load, failover and production latency have not been measured. For free local feature checks, see the local setup in `README.md`; the local Firebase bypass must never be enabled in a deployed service.
