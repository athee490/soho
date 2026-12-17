# ADR-003: production authentication mode and stable cursors

## Decision

Production web bundles must use `VITE_AUTH_MODE=server`. The Vite build fails if production mode is selected without server authentication, and the runtime asserts the same condition before rendering. List, search, and audit APIs use a stable cursor composed of `updated_at` (or `occurred_at`) plus UUID, ordered descending.

## Rationale

Browser-stored demo records and role pickers are useful for local product review but cannot be a production fallback. Offset pagination becomes unstable when records are inserted or updated while a user is paging, so the compound cursor provides a deterministic continuation boundary.

## Consequences

Local demo mode remains available for explicitly non-production development. Existing clients that omit a cursor receive the first page. API consumers must follow `nextCursor` until it is null for complete exports or large lists.
