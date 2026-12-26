# PeopleOS HRMS

Multi-company attendance and workforce management starter. The frontend uses React, JSX and Vite. The backend uses readable JavaScript with Express; API route files are separate from controllers, middleware, services and configuration. PostgreSQL is the canonical store for users, company membership, employees, shifts, locations, attendance, leave, holidays, invitations, push-delivery outbox and audit-delivery queue. MongoDB stores append-only audit events and best-effort notification delivery logs, never canonical HR records. Authentication is delegated to Firebase Authentication; API authorization is enforced on the server for every company-scoped route.

## Local setup

Requirements for local testing: Node.js 20+ and PostgreSQL. MongoDB and Firebase are optional for the local development flow. Firebase is needed only to test real Google/phone sign-in; MongoDB is needed only to verify audit-event delivery.

1. Create `hrms/backend/.env` and `hrms/frontend/.env` from their `.env.example` files. Set backend `DATABASE_URL` and `DIRECT_URL` to a **new local database**, for example `postgresql://postgres:YOUR_LOCAL_PASSWORD@localhost:5432/peopleos_local?schema=public`. With the local auth bypass, set `MONGODB_URI=disabled` so dotenv cannot load a remote URI from an existing `.env` file.
2. For local testing without paid provider credentials, set backend `AUTH_DEV_BYPASS=true` and `DEMO_FIREBASE_UID=peopleos-local-admin`. In frontend `.env`, set `VITE_AUTH_DEV_BYPASS=true` and keep `VITE_AUTH_DEV_UID=peopleos-local-admin`. This shortcut is accepted only by the development backend and Vite dev server; never enable it in production.
3. In `hrms/backend`, run `npm install`, `npx prisma generate`, `npm run prisma:migrate`, and `npm run prisma:seed`. The seed creates Acme Studio, a day shift, an office geofence, demo leave types/balances and admin, manager and employee identities. Do not point this setup at a database with important data.
4. In `hrms/frontend`, run `npm install`. Start the API with `npm run dev` in `hrms/backend`, then start the web app with `npm run dev` in `hrms/frontend`. Open the Vite URL and use **Local test sign-in**. Use `peopleos-local-admin`, `peopleos-local-manager`, or `peopleos-local-employee` to open each seeded role. The manager has one direct report, and all three users have leave balances and the Acme office geofence assignment. For a punch test, grant browser location permission and use Chrome DevTools Sensors to set `12.9716, 77.5946` (Acme office). A different ID can test company onboarding.
5. To test real Google and phone OTP, turn both development bypass flags off and configure Firebase as described below. SMS delivery and its free quota are controlled by Firebase and may have provider limits.

For local PostgreSQL without a hosted database, install PostgreSQL and create a dedicated `peopleos_local` database. For a cloud free-tier test, use a fresh Neon project/branch and set both database URLs to that target. Never run migrations against an existing database until its migration history is confirmed.
## Environment variables

### Backend (`hrms/backend/.env`)

| Variable | Required | Purpose |
|---|---:|---|
| `DATABASE_URL` | Yes | PostgreSQL runtime URL. Use a pooled URL and low `connection_limit` (for example 5) when the provider supplies a pooler. |
| `DIRECT_URL` | Yes | Direct PostgreSQL connection used by Prisma migrations. If your provider gives only one URL, use that same URL for both. |
| `MONGODB_URI` | Yes in production | MongoDB Atlas URI for append-only audit events and notification delivery attempts. Optional for local core workflows; when absent, audit events queue in PostgreSQL after the audit migration. |
| `PORT` | No | API port; Render supplies this automatically. |
| `FRONTEND_ORIGIN` | Yes in production | Exact Vercel production URL(s), comma-separated for preview/custom domains. CORS credentials are enabled. |
| `NODE_ENV` | Yes in production | Set to `production`. |
| `FIREBASE_PROJECT_ID` | Firebase sign-in/production | Firebase project ID used to verify ID tokens. Not needed when testing with local dev bypass. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Yes on Render | Firebase Admin service-account JSON as one JSON string. A `GOOGLE_APPLICATION_CREDENTIALS` secret-file path can be used instead. Never put it in Vite variables or Git. |
| `AUTH_DEV_BYPASS` | No | Keep `false` except for local tests. The shortcut works only when this is `true` and `NODE_ENV=development`; production startup rejects it. |
| `MAX_PUNCH_ACCURACY_METERS` | No | Maximum acceptable browser GPS accuracy; defaults to 100. |
| `DEMO_FIREBASE_UID` | Seed only | Identity UID linked to the sample admin. Use `peopleos-local-admin` with the local bypass, or the real Firebase UID when testing Firebase sign-in. |

When `NODE_ENV=production`, startup validates PostgreSQL URL formats, Firebase Admin credentials, MongoDB configuration, exact HTTPS frontend origins, port bounds, and the disabled auth bypass. Failure messages show setting names only and never print secret values.

### Frontend (`hrms/frontend/.env`)

Set `VITE_API_URL` to the API base including `/api`. For local-only bypass, set `VITE_AUTH_DEV_BYPASS=true` and `VITE_AUTH_DEV_UID=peopleos-local-admin`; Vite ignores this shortcut outside dev mode. For real sign-in, also set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID`. Push is optional; its sender ID and VAPID key are needed only to test Firebase browser push. `VITE_AUTH_DEV_BYPASS` must be false in production. Vite values become part of the browser bundle and must not contain server secrets.

## Deploy

### Render API

Use the repository-root `render.yaml` blueprint. It builds the API with `npm ci && npm run prisma:generate` and starts it with `npm start`; it does not apply database migrations on every restart. Add the backend environment values above in Render. Set `FRONTEND_ORIGIN` to the deployed Vercel URL, including scheme and no trailing slash. Add Firebase Admin credentials as a Render secret. Render readiness check: `/api/ready`.

Before deployment, back up PostgreSQL and verify its migration history. Apply the checked-in migrations to a separate Neon branch first and inspect the resulting schema/data. Only then apply those same reviewed migrations to production with a one-off Render shell/release operation using `npm run prisma:migrate`. Do not put migration deployment in the API start command. Browser push requires `20261219000000_notification_push_delivery`; durable Mongo audit delivery requires `20261219010000_audit_event_delivery`.

For managed Postgres, use Render's internal connection URL from the API service when both resources are in Render; if using an external free Postgres provider, use its pooled connection URL for the runtime. On free plans, services can sleep and cold starts/database limits affect response time; the app keeps list queries bounded and indexes frequent tenant/date filters, but free-tier latency is provider-dependent.

### Vercel frontend

Import the repository, set the project root to `hrms/frontend`, framework to Vite, and add all seven `VITE_*` variables above. `vercel.json` rewrites SPA routes to `index.html`. Redeploy after setting the final Render API URL and ensure that exact Vercel domain is in Render's `FRONTEND_ORIGIN`.

## API overview

All authenticated routes expect `Authorization: Bearer <Firebase ID token>`. Company routes also expect `X-Company-Id`, which is checked against the signed-in user's membership.

- `GET /api/health`, `GET /api/auth/me`, `POST /api/auth/onboard`
- `GET /api/employees` (search/filter/pagination), `POST /api/employees`, `POST /api/employees/claim`, `PATCH /api/employees/:id` and `/:id/role` and `/:id/status`, invite listing/rotation/revocation, and location assignment
- `GET /api/attendance/today|history|summary|regularizations`, `POST /api/attendance/punch-in|punch-out|sync|regularizations|reconcile`
- `POST /api/requests/leave`, `GET /api/requests`, `PATCH /api/requests/:requestId/decision`
- `GET /api/compoff`, `POST /api/compoff/earn|redeem|:requestId/cancel`, `PATCH /api/compoff/:requestId/decision`
- `GET /api/notifications`, `POST /api/notifications/announcements` (ADMIN-only, 5,000 active-recipient cap), notification read status and push-device registration
- `GET|POST /api/expenses`, `POST /api/expenses/:claimId/cancel`, `PATCH /api/expenses/:claimId/decision`
- `GET|POST /api/helpdesk`, `GET /api/helpdesk/:ticketId`, `POST /api/helpdesk/:ticketId/messages|close`, `PATCH /api/helpdesk/:ticketId/status`
- `GET|POST /api/surveys`, `POST /api/surveys/:surveyId/publish|close|responses`, `GET /api/surveys/:surveyId/results`
- `GET|POST /api/offboarding`, `PATCH /api/offboarding/:caseId/tasks/:taskId`, `POST /api/offboarding/:caseId/complete|cancel`
- `GET|POST /api/assets`, `POST /api/assets/:assetId/assign`, `POST /api/assets/assignments/:assignmentId/return`, `POST /api/assets/:assetId/retire`
- `POST /api/employees/:id/rehire` records a new employment period; an unclaimed employee receives a new one-time invitation code
- `GET|POST /api/shifts`, `GET|POST /api/shifts/roster`
- `GET|POST /api/company/departments|locations|holidays`, `GET|PATCH /api/company/settings`

### Current scope and next integrations

The current code includes tenant onboarding, employee profile/assignment management and CSV import, formal offboarding and rehire with employment periods, an asset register with assignment/return history, expense claims with manager/admin approval, employee helpdesk tickets with scoped manager/admin triage and replies, named employee surveys with draft/publish/close and paginated admin results, attendance with GPS checks, idempotent online punches and bounded offline sync, missed-punch approvals and absent-day reconciliation, leave balances and configurable manager-or-admin or manager-then-admin approvals, upfront/monthly accrual and capped carry-forward, partner-accepted shift swaps, comp-off earning/redemption with an independent expiring credit ledger, admin compensation and monthly payroll snapshots, company settings, in-app notifications and company announcements, opt-in Firebase browser push, and CSV exports. Fifteen additive migrations are applied in the disposable local test database; apply them separately to any other database only after reviewing its migration history. The app does not calculate statutory payroll deductions, provide payroll/auditor role profiles, upload selfies, or produce PDF/spreadsheet exports. Firebase handles Google and phone sign-in; no auth provider secrets are stored in the repository.

Developer documentation is in `docs/` (current state, implementation plan, architecture, API, security, testing, performance and deployment). Run backend unit tests with `cd hrms/backend && npm test`. The repository-root GitHub Actions workflow also applies migrations to disposable PostgreSQL before checking the test suite and Vite build; it needs no Firebase, MongoDB or production database secrets.

## Performance and safety notes

The API returns bounded directory and history results, indexes tenant, status, employee and date lookups, applies input validation and a global request rate limit, and uses Helmet plus an explicit CORS allowlist. PostgreSQL is the only source of truth for HR records. Mongo is the append-only audit sink and delivery-log store, never used for authorization; audit events queue durably in PostgreSQL while Mongo is unavailable. Use pooled PostgreSQL connections on serverless/free tiers, keep Render and databases in the same region where possible, and avoid raising the default connection limit on free plans.
