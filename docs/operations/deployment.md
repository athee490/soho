# Production deployment

## Supported topology

Run the web and API containers on a private Docker network with PostgreSQL on the same host or a managed PostgreSQL service. Place a TLS reverse proxy in front of `web`; only the proxy should be internet-facing. Keep PostgreSQL and the API port private.

The web container serves the compiled UI and proxies `/api/` to the API. The API is stateless apart from PostgreSQL sessions and can be restarted without losing business data.

## First install

1. Copy `.env.example` to `.env` and replace all placeholders.
2. Set `APP_ORIGINS` to the exact browser origin, including scheme and port.
3. Run `docker compose build`.
4. Run `docker compose --profile maintenance run --rm db-migrate`.
5. Run `docker compose --profile maintenance run --rm owner-bootstrap` once.
6. Run `docker compose up -d`.
7. Confirm `curl -fsS https://your-domain.example/healthz` and `curl -fsS https://your-domain.example/api/v1/health`.
8. Sign in with the bootstrap owner and immediately rotate the one-time password through the supported administration workflow.

The bootstrap command is refused if any user already exists. Never solve a failed bootstrap by deleting production rows.

## Reverse proxy checklist

- Forward `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`.
- Set a request body limit compatible with the configured API JSON limit.
- Support WebSocket upgrade if realtime adapters are enabled later.
- Redirect HTTP to HTTPS and enable HSTS only after HTTPS is verified.
- Use `TRUST_PROXY=true` only when the API is behind a trusted proxy that overwrites forwarding headers.
- Do not forward PostgreSQL, Redis or internal maintenance services.

## Upgrade

1. Take and verify a backup using `backup-restore.md`.
2. Pin the repository to a reviewed tag or commit.
3. Run `docker compose build --pull`.
4. Run `docker compose --profile maintenance run --rm db-migrate`.
5. Start the stack with `docker compose up -d`.
6. Verify `/healthz`, `/api/v1/health`, `/api/v1/ready`, login and one read/write flow.
7. Keep the previous image/tag available until the smoke test and rollback window close.

Do not use an unpinned `latest` image in production. A migration that fails must be investigated before the API is restarted against a partially upgraded database.

## Health and diagnostics

- `/healthz`: web container liveness.
- `/api/v1/health`: API process liveness; no database access is required.
- `/api/v1/ready`: API and PostgreSQL readiness.
- `docker compose ps`: container state and health.
- `docker compose logs --since=15m api`: redacted application diagnostics; preserve request IDs when opening an incident.

## Sizing starting point

Use a small production profile only after measuring representative data. As a starting point, use 2 vCPU, 4 GB RAM and 40 GB SSD for a small team, with separate backup capacity. Increase PostgreSQL memory, disk and backup retention based on attachment volume, audit history, search traffic and concurrent users. This is guidance, not an availability or performance guarantee.
