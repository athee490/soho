# Platform batch 01 — tasks PL-001 to PL-010

This batch records the first ten shared-platform tasks from the 17 December 2026 Soho One specification. Each task is closed only where the repository has code, tests, and operational evidence.

| Task | Implementation evidence | Verification |
|---|---|---|
| PL-001 | `apps/web/src/App.tsx` keeps module screens lazy-loaded behind one shell and auth gate. | `pnpm typecheck`, production build |
| PL-002 | Existing shared primitives remain in `apps/web/src/components.tsx`, `styles.css`, and `record-dialog.tsx`. | Responsive UI build |
| PL-003 | `apps/web/src/runtime-mode.ts` asserts server auth in production; `vite.config.ts` rejects non-server production builds. | Negative and positive build checks |
| PL-004 | API scope headers and membership-derived context are used by `api-client.ts` and `App.tsx`. | API RBAC and scope tests |
| PL-005 | `apps/api/src/pagination.ts` and `/api/v1/records` implement stable `(updated_at,id)` cursors with allowlisted module scope. | API typecheck and query review |
| PL-006 | `/api/v1/search` is permission-aware, tenant-scoped, branch-scoped, redacted, and now cursor-paginated. | Search route review; browser command palette |
| PL-007 | Quick Create routes through `persistCreate` and server-side record validation; no direct database writes from the UI. | Record rule tests |
| PL-008 | Existing notification surface is preserved; migration `005_notifications.sql` establishes durable recipient-scoped storage for the next adapter slice. | Migration review |
| PL-009 | Existing activity/calendar surfaces stay behind the shared shell and server scope. | Typecheck and route review |
| PL-010 | API list/search/audit responses expose `nextCursor`; frontend client accepts cursor continuation. | `pnpm typecheck` |

## Important boundary

This batch does not claim that the full product specification is complete. MFA, invitation QR lifecycle, database-backed roles, object storage scanning, mail transport, realtime delivery, and disaster-recovery drills remain release-gated work. The repository's `todo.md` and the source task IDs remain the authoritative open-work list.
