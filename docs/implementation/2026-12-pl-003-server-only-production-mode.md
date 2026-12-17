# PL-003 — Server-only production mode

**Status:** Complete. **Stage:** 2/8. **Progress:** 20/32 Stage 2 tasks and 20/170 tasks overall. **Next:** `PL-004`, organisation, workspace and branch context.

## Implementation and acceptance

Vite now rejects production builds, production-mode server starts, and production previews unless `VITE_AUTH_MODE=server`. It also rejects unsupported authentication modes. The build defines `__SOHO_DEMO_ENABLED__` as false for production artifacts and only enables demo behavior in an explicit non-production development server. The Docker build stage independently rejects a non-server auth mode before building the production images.

The workspace shell now gates demo fixtures and all demo localStorage reads and writes on that compile-time flag. Server workspace loading clears previous server data and replaces the business shell with a persistent retry/sign-out error screen when the API fails. Authentication failures remain on the sign-in screen. The API client rejects non-JSON SPA fallbacks and malformed successful session payloads instead of treating them as empty data.

Added `pnpm test:production-auth`, a Chromium-backed production smoke test. It verifies demo/local production builds and production-mode server starts, plus demo preview startup, are rejected. It visits all 13 feature routes with a simulated authentication API outage, asserts the business shell is absent, checks for visible synthetic sentinels, and records any attempt to read demo localStorage. It then returns a valid session and simulates a workspace API outage, asserting the persistent error is shown without demo storage reads. The smoke runner launches a direct Vite process and cleans it up on exit.

## Verification

- `pnpm test` passes: contracts **7/7**, UI **4/4**, web **16/16**, and API **60 passed / 28 skipped**. The skipped API integration tests require the PostgreSQL integration environment.
- `pnpm typecheck` passes across contracts, UI, web, and API.
- `VITE_AUTH_MODE=server pnpm build` passes for contracts, web, API, and worker.
- `pnpm test:production-auth` passes: production demo/local build and server-start rejection, production preview rejection, all **13/13** feature-route authentication checks, no demo storage reads or synthetic records, and persistent workspace error behavior after authentication.
- `git diff --check` passes. The existing preview on port 5173 remains available and responds HTTP 200.

No production or VPS deployment occurred. Docker image execution was not part of this task's acceptance run.
