# Self-host Soho One

Soho One is a TypeScript monorepo with a React/Vite browser client, an Express API, shared business-rule contracts, and PostgreSQL persistence. The Docker Compose profile is designed for a single organisation deployment behind a trusted TLS reverse proxy. The API listens on its configured `PORT` (Compose sets `8080`); Nginx serves the client and proxies `/api/` to the API container.

## Prerequisites

Install Docker Engine with the Compose plugin, Git, and OpenSSL. The supported base is Node.js 22 in containers and PostgreSQL 16. The repository build uses pnpm 10 from the root `packageManager` declaration.

Copy the non-secret template and create independent credentials:

```sh
cp .env.example .env
openssl rand -hex 32   # generate separate values for POSTGRES_PASSWORD, SOHO_APP_DB_PASSWORD, and JWT_SECRET
```

Set each generated value separately in `.env`; do not reuse values. Set `SOHO_PUBLIC_HOSTNAME` to the exact primary DNS hostname and set `BOOTSTRAP_OWNER_EMAIL`, `BOOTSTRAP_OWNER_NAME`, and a strong one-time `BOOTSTRAP_OWNER_PASSWORD`. Keep `.env` private and never commit it. If database credentials contain URL-reserved characters, percent-encode them in the connection URL. For a public host, add its exact origin to `APP_ORIGINS`, set `SOHO_WEB_PORT` only for the local listener, and terminate HTTPS at a maintained reverse proxy. Configure forwarded headers only when the API is reachable exclusively through that trusted proxy.

## Initial deployment

Build the images and start PostgreSQL:

```sh
docker compose build
docker compose up -d db
```

Prepare a restricted `soho_app` login, apply schema migrations, then run the explicitly gated first-owner bootstrap:

```sh
docker compose --profile maintenance run --rm db-migrate
docker compose --profile maintenance run --rm owner-bootstrap
docker compose up -d api web
```

The migration role is a maintenance credential with schema privileges. The API uses `DATABASE_URL` with the separate `soho_app` role; migrations enable forced row-level security on business data. After the initial bootstrap, remove or unset the one-time owner password and keep the migration URL unavailable to the running API. The bootstrap command refuses to run if any user already exists.

Open `http://localhost:${SOHO_WEB_PORT:-3000}` for a local smoke test. The API probes are `GET /api/v1/health` (process liveness) and `GET /api/v1/ready` (database readiness). Compose waits for readiness before starting the web service. Validate sign-in, organisation switching, an authorised record create, an unauthorised operation, and a logout/session revocation before allowing business users in.

## Deployment host identity

The API accepts the exact `SOHO_PUBLIC_HOSTNAME` as the configured primary host and binds it to the organisation created by owner bootstrap. Bootstrap prints a one-time TXT challenge. Publish it at `_soho-verification.<hostname>`, sign in through the primary host, then verify it with `POST /api/v1/admin/deployment-domains/<hostname>/verify`. The database stores the verification timestamp and only the challenge digest.

An organisation super administrator can add a custom hostname with `POST /api/v1/admin/deployment-domains` using `{"hostname":"alias.example.com"}`. Publish the returned TXT record, then call the same verify route for that hostname. Unverified aliases and unknown Host headers are rejected. To serve a verified alias, add a matching site block to the trusted reverse proxy and add its exact browser origin to `APP_ORIGINS` when the client is cross-origin. Keep the proxy's `Host` header intact.

## Development

```sh
pnpm install --frozen-lockfile
pnpm dev        # builds shared contracts, starts the Vite client and API
pnpm test       # pure business-rule and authorization/record-rule tests
pnpm typecheck
pnpm build
```

The local preview defaults to **Local demo** mode. It uses clearly labelled synthetic sample data and browser storage; it is not a secure multi-user system and must not be used for real business data. For authenticated self-hosted UI development, set `VITE_AUTH_MODE=server`, configure the API base URL when the API is on a different origin, and set exact allowed `APP_ORIGINS` on the server.

## Tenant, access, and Indian settings

The authenticated API requires active membership and `X-Organisation-Id` and `X-Workspace-Id` on scoped requests. Branch access is checked when a branch is assigned. Writes require explicit role permissions; hiding navigation is only a convenience, not a security boundary. PostgreSQL RLS scopes business records, settings, and audit events to the active organisation and workspace. Audit rows are append-only. Sign-in uses an HTTP-only, same-site session cookie; set HTTPS before enabling production access. The built-in in-process login throttle is suitable only for a single API process; for multiple replicas, add a shared rate limiter at the trusted proxy/edge.

The initial organisation is configured for INR, Asia/Kolkata, GST enabled, 18% default GST, CGST/SGST mode, and an April financial-year start. Provide and verify the real legal GSTIN, state/place of supply, HSN/SAC codes, invoice numbering, tax applicability, and company-specific tax treatment before using tax outputs in statutory or customer-facing filings. The sample catalogue and demo tax records are synthetic.

## Connected services

Mail transport and external chat/realtime delivery are optional by design. Soho Mail drafts/inbox surfaces do not send or fetch real external mail until a trusted IMAP/SMTP/OAuth provider adapter is implemented and configured. Soho Cliq stores workspace messages through the local application API; it does not provide external relay, WebSockets, mobile push, or guaranteed real-time delivery. Do not enter provider passwords into the UI, commit them, or expose provider tokens to the browser. Use a dedicated server-side secret store and provider-specific adapters before connecting a real mailbox or transport.

## Updates

Back up first. Pull the reviewed Git commit, rebuild the images, run the maintenance migration profile, then restart the API and web containers. Migrations are checksummed; editing an already-applied migration is rejected. Add a new numbered migration for each schema change. Monitor health/readiness, container logs, free disk, and the database backup schedule.

## Operational boundary

The current API schema and interfaces are a self-hosted foundation, not a certified accounting, payroll, tax-filing, HR-compliance, ticket SLA, or mail-delivery system. Payroll is limited to payroll-lite records and estimates; no statutory payroll calculations or submissions are performed. Validate business rules with qualified specialists and integrate operational providers before processing regulated, statutory, or customer-delivery workflows.
