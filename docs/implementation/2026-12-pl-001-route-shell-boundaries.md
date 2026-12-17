# PL-001 — Refactor App.tsx into route and shell boundaries

**Status:** Complete. **Stage:** 2/8. **Progress:** 18/32 Stage 2 tasks and 18/170 tasks overall. **Next:** `PL-002`, reusable design system.

## Implementation and acceptance

`apps/web/src/App.tsx` now only mounts a browser-history router and `WorkspaceShell`. The explicit route table maps all 13 feature screens to stable URLs. Navigation anchors push history entries, `popstate` restores browser Back/Forward, and `/` is replaced with `/home`.

The shell owns authentication gating, tenant context, organisation/workspace selection, permitted branch selection, permission-aware navigation, global overlays, and route-level error recovery. Data loading and the existing module workflows stay in the shell boundary rather than `App.tsx`. Every feature screen is loaded through its own lazy import and loading state. Reports, Calendar, and Files now live in separate feature modules.

A selected branch is used for workspace loading, search, exports, creates, patches, and refreshes. The authenticated membership response provides branch IDs but no branch display names, so the selector labels each option with its position and shortened ID. The API scope carries the exact selected permitted ID.

Unknown paths render an in-app not-found view. Direct routes for users without the corresponding module permission render an access restriction. Each feature route has an error boundary with a Home recovery action. Vite SPA fallback is explicit; the production nginx configuration already falls back to `index.html` while keeping `/api/` proxied separately.

## Verification

- Web tests pass **13/13**, including explicit route mapping and branch-scope helper cases.
- Contracts tests pass **7/7**. API tests report **60 passed and 28 skipped** in this run; the skipped cases require the PostgreSQL integration environment.
- Monorepo TypeScript checks pass. `VITE_AUTH_MODE=server pnpm build` passes for contracts, web, API, and worker. The build emits separate lazy chunks for all 13 feature screens.
- Chromium verifies direct `/crm` load and refresh, navigation to `/books`, browser Back and Forward, unknown-route rendering, `/` canonicalization, and a role-restricted direct `/settings` route.
- An isolated server-auth browser run verifies an unauthenticated direct `/books` request displays sign-in while preserving the requested path. A forced CRM lazy-import failure displays the route error boundary and recovery action.
- Local and forwarded synthetic preview endpoints return HTTP 200 with the SPA shell for feature paths. The preview remains available and synthetic. No production or VPS deployment has occurred.

No database migration was required.
