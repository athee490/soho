# PL-004 — Organisation, workspace and branch context

**Status:** Complete. **Stage:** 2/8. **Progress:** 21/32 Stage 2 tasks and 21/170 tasks overall. **Next:** `PL-005`, cursor pagination, sorting and filter builder.

## Implementation and acceptance

`TenantContextProvider` now loads the authenticated server session and memberships once, owns the selected organisation/workspace/branch, and restores only a membership returned by the API. It validates branch selections against that membership. Invalid or stale URL scope falls back to a valid membership and branch. Selection updates are atomic from the shell’s perspective: a scope revision changes, registered tenant subscriptions are closed, scoped dialogs/search state are cleared, old workspace data is hidden immediately, and feature screens remount under the new scope.

The selected scope is written to `org`, `workspace` and `branch` query parameters. In-app route navigation preserves those parameters. Browser back/forward revalidates the selection against the current server membership list. Refresh reads the same parameters after `/api/v1/auth/me` succeeds. The shell visibly displays the organisation, workspace and selected branch name.

The client validates organisation, workspace and branch UUIDs before sending scope headers. The API’s existing `requireTenant` middleware independently validates UUIDs and verifies organisation/workspace membership and branch access. Login, `/auth/me` and `/organisations` now return readable branch metadata through a new `SECURITY DEFINER` database function. Migration `032_membership_branch_context.sql` grants only function execution to `soho_app`; it does not grant direct access to membership or branch tables.

Mutation, workspace-load, search and export completions are keyed to the requested context and cannot update the newly selected context. The existing server-side WebSocket authenticates sessions, but neither the web client nor the server currently implements tenant-room subscriptions. The teardown registry closes any tenant subscription registered with it; there were no active tenant rooms to preserve across a switch.

## Verification

- `pnpm typecheck` passes for contracts, UI, web and API.
- `pnpm test` passes: contracts **7/7**, UI **4/4**, web **24/24**, API **60 passed**. The normal run skips **28** database-backed integration tests because no shared `TEST_DATABASE_URL` is configured.
- A disposable local PostgreSQL cluster applied all **32** migrations, including migration 032. The PostgreSQL-backed `auth-session.integration.test.ts` then passed **24/24** tests using the non-superuser `soho_app` runtime role. Login and `/auth/me` assertions confirmed the branch names are returned. The temporary cluster was stopped and removed.
- `pnpm build` passes for contracts, web, API and worker.
- `pnpm test:production-auth` passes. Chromium verified the 13 feature routes remain authentication-gated, simulated outages do not expose demo records, and organisation/branch switching sends the new scope headers. It also verified route navigation preserves scope and browser back/refresh restore valid context.
- `git diff --check` passes. The development preview on port 5173 responds HTTP 200.

No production deployment or VPS deployment occurred.
