# Soho One

Soho One is a self-hosted, organisation-aware business operations workspace for growing teams. It brings Books, CRM, People, Inventory, Desk, Projects, Cliq and Mail into one responsive web application with shared identity, tenant scope, audit history, search and cross-module workflows.

The repository is a modular monolith: a Vite/React web application, an Express/TypeScript API, shared business contracts, PostgreSQL migrations and Docker packaging. Core workflows do not require an AI provider, SMTP/IMAP account or external SaaS service.

## Production quick start

Requirements: Docker Engine 24+ and Docker Compose v2.20+ on a Linux server or compatible Docker host.

```sh
git clone https://github.com/athee490/soho.git
cd soho
chmod +x install.sh
./install.sh
```

The installer asks for the public domain, first-owner email, organisation name and a strong password. It generates independent database and session secrets, builds the stack, runs migrations, creates the first organisation/workspace/branch, and prints the URL. Put TLS in front of the web container using Caddy, Traefik, nginx or the cloud load balancer of your choice; do not expose PostgreSQL directly.

For a manual installation:

```sh
cp .env.example .env
# Replace every placeholder with generated values.
docker compose build
docker compose --profile maintenance run --rm db-migrate
docker compose --profile maintenance run --rm owner-bootstrap
docker compose up -d
```

To seed clearly labelled synthetic Indian demo data after bootstrapping:

```sh
DEMO_SEED_CONFIRM=YES docker compose --profile maintenance run --rm demo-seed
```

## Services and persistence

The reference stack contains `web`, `api` and PostgreSQL. PostgreSQL is the source of truth and is persisted in the `soho-one-postgres` named volume. The API exposes `/api/v1/health` for liveness and `/api/v1/ready` for dependency readiness. The web container exposes `/healthz` and proxies `/api/` to the API.

Redis, MinIO, external mail transport and an AI provider are optional integration boundaries. They are intentionally not required for core CRUD, Books calculations, CRM, People, Inventory, Desk, Projects, Cliq or Mail demo workflows. Add them only when the corresponding production capability has been configured and tested.

## Verification

```sh
pnpm typecheck
pnpm test
pnpm build
```

The test suite covers GST/money calculations, invoice lifecycle and journal invariants, RBAC, rate limiting, tenant-aware record validation, optimistic concurrency and update rules. Before a real release, add a clean Compose install, backup/restore drill, cross-tenant API test and browser E2E run to the release evidence.

## Security baseline

Use a unique high-entropy `POSTGRES_PASSWORD`, `SOHO_APP_DB_PASSWORD` and `JWT_SECRET`; never commit `.env`. Terminate TLS at a trusted reverse proxy, set `APP_ORIGINS` to the exact public origin, keep PostgreSQL on the internal Docker network, restrict server access with a firewall, and retain encrypted off-host backups. The first-owner bootstrap is intentionally refused once any user exists.

Payroll-lite, GST-oriented reports and invoice output are operational aids. They are not statutory payroll, tax filing or professional accounting advice and require qualified review before production filing or payment decisions.

## Operations

- Installation and upgrades: `docs/operations/deployment.md`
- Backup and restore: `docs/operations/backup-restore.md`
- Requirements traceability: `docs/requirements-traceability.md`
- Product specification extract used for implementation review: `/home/ubuntu/soho-audit/soho-spec.txt` in the build workspace

## Architecture

- `apps/web`: responsive shell, module screens, local demo mode and authenticated server mode
- `apps/api`: authentication, tenant context, RBAC, validated records, business workflows and health endpoints
- `packages/contracts`: shared types and deterministic business rules
- `apps/api/migrations`: PostgreSQL schema, RLS policies, runtime grants and workflow support

The initial release uses a modular monolith so transactions and self-hosting stay simple. Domain boundaries remain explicit so worker processes, realtime gateways and object storage adapters can be added without turning the first installation into a distributed-systems project.
