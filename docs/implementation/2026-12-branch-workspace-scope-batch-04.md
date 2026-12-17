# ID-012 — reusable branch and workspace scopes

ID-012 adds reusable multi-workspace branch assignments, default-deny branch access, and a role-access preview that does not impersonate a user.

## Implementation

- Migration `027_reusable_scope_assignments_and_default_deny.sql` adds normalized reusable scope-assignment tables and security-definer functions to list, create, deactivate, apply and preview assignments. Existing empty lists for `super_admin` and `admin` memberships are materialized as explicit lists of that workspace’s active branches. Any empty branch list now grants no branch-specific access.
- Scope presets store one or more workspace/branch assignments. Applying a preset chooses the member role separately and updates only the workspaces listed in that preset. Unlisted memberships remain unchanged. Limited administrators cannot assign workspaces or branches outside their own scope or elevate a member to administrator.
- API routes expose scope listing, creation, deactivation and application, along with role-access preview. Mutating actions require reauthentication. Preview results are private and non-cacheable; they do not alter the authenticated role, credentials, membership or session.
- Authorization now requires explicit branch membership for branch-scoped requests. Record list, search, create, update, delete, CRM workflows and CSV export filter branch-specific rows by the membership allowlist. Branchless rows remain available within the tenant/workspace and existing record-visibility rules.
- Member administration provides reusable-scope creation across available workspaces, branch selection, scope application to a member, deactivation, and a “View as role — preview only” panel. Empty branch selection is labelled as no branch-specific access.

## Acceptance evidence

The PostgreSQL-backed ID-012 integration case verifies creation and application of a two-workspace preset, separate role selection, and preservation of an unrelated workspace membership. It confirms that role preview returns the selected permission set while leaving the current identity and active sessions unchanged.

The same case confirms default-deny behavior for an unassigned branch. Read and create requests are denied with `FORBIDDEN_BRANCH`; update and export do not expose the out-of-scope record. A member can read and export records in an assigned branch and branchless records. Cross-tenant workspace/branch assignment, limited-admin cross-workspace assignment, branch escalation and administrator promotion are rejected.

## Verification

- `pnpm test` passes: **71 tests across 14 files**, including 17 PostgreSQL-backed identity/API integration tests.
- `pnpm typecheck` passes for contracts, web and API.
- `VITE_AUTH_MODE=server pnpm build` passes for contracts, web, API and worker.
- Migration 027 is recorded on the isolated PostgreSQL acceptance database; its stored SHA-256 matches the current migration file.
- `git diff --check` passes.
- Local and forwarded preview endpoints return HTTP 200. The preview uses synthetic demo data and is not a production or VPS deployment.
