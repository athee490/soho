# ID-011 — record and field scope

ID-011 adds self/team row visibility and field masking to the business-record API. Sensitive fields are masked before JSON and CSV serialization. List, search, record mutations, special CRM workflows, and export apply the same ownership, team, tenant, workspace, and branch scope.

## Implementation

- Migration `024_record_field_masks_and_team_scope.sql` adds permission keys for team-scoped People, CRM, and Books access, personal identifiers, bank details, and customer secrets. It also adds recursive searchable JSON that excludes unauthorized sensitive values before matching.
- Migration `025_sensitive_field_classification.sql` broadens sensitive-field name classification. It was applied and its recorded checksum was preserved.
- Migration `026_wildcard_sensitive_search.sql` makes searchable JSON honor the existing wildcard permission without exposing sensitive fields to users lacking permission. This is a forward migration; applied migrations 024 and 025 were not edited.
- `record-policy.ts` recursively masks payroll, bank, personal-ID, and secret fields. Its SQL predicate restricts People records to an employee's own profile and employee-linked records, or a manager's scoped team. Unlinked HR rows default to hidden. CRM and Books use owner/team scope; bank-field permission does not grant access to all Books rows.
- API list/search scope is applied in SQL before pagination and search results are serialized only after masking. Record detail-equivalent paths, create/update responses, delete, CRM conversion, and deal handoff use the same scope. Search matches `soho_searchable_json`, so protected values do not reveal records through search.
- `GET /api/v1/records/export` requires module read and export permission. It applies the same module/entity, tenant, workspace, branch, and row-visibility filters as record listing, masks each record before CSV serialization, protects spreadsheet formula prefixes, and caps export size.

## Acceptance evidence

The PostgreSQL-backed ID-011 case verifies that an employee sees only their profile and employee-linked records, with salary, bank details, personal identifiers, and secrets masked when the employee lacks their permissions. It verifies that managers see their own/team HR, CRM, and Books records, but not unrelated records. It verifies payroll denial and private-value search exclusion for accountants, while an accountant can read bank fields on an owned Books record without seeing another owner's Books records. CSV exports are checked for the same row scope and field masks as API results. A database test verifies wildcard-authorized sensitive search and default exclusion for restricted permissions.

A separate unit test checks sensitive-field classification and recursive masking. `authz.test.ts` continues to cover role/action/resource policy behavior.

## Verification

- `pnpm test` passes. The API test run reports **70 tests across 14 files**, including 16 PostgreSQL-backed identity/API integration tests.
- The focused authorization, record-policy, and PostgreSQL integration run passes **27 tests across 3 files**.
- `pnpm typecheck` passes across contracts, web, and API.
- `VITE_AUTH_MODE=server pnpm build` passes for contracts, web, API, and worker.
- Migrations 001–026 are applied to the isolated PostgreSQL acceptance database.
- `git diff --check` passes.

## Boundaries at this task close

No server-side aggregate/report endpoint exists in the API inventory, so aggregate authorization is not exercised through a server endpoint. Existing report widgets and CSV buttons operate on the synthetic local demo state; the new API export endpoint is covered directly, but those demo controls are not a server-backed export consumer. The visible preview remains synthetic and is not a production or VPS deployment.
