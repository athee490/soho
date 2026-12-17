# ID-014 — Audit security events

**Status:** Accepted. **Stage:** 2/8. **Progress:** 14/32 Stage 2 tasks and 14/170 tasks overall. **Next:** ID-021, local-only authentication provider.

## Implementation

Migration 029 adds the `audit:read` permission for super-admin and admin roles, tenant/workspace search indexes, sanitized security-event writers, login and MFA event recording, and append-only protection for authentication security events. The security audit writer sets the RLS organisation/workspace context for each event and restores the caller's prior scope settings. IP-retention cleanup may clear only the source IP; other event fields cannot be changed or deleted.

The API records login success/failure, password recovery/change, MFA changes and recovery-code use, new-device sign-ins, session and API-token actions, MFA operator resets, member/role changes, invitation lifecycle and owner transfer. Domain registration and successful verification are audited. Business exports, audit CSV exports, record updates and soft deletions write tenant audit entries. Audit search supports text and action/module/entity filters with cursor pagination. Search and CSV export require `audit:read`, operate within the active tenant/workspace, and return non-cacheable responses. Export routes log the export before the file is delivered.

Audit summaries, security-event details, user-agent values and operator labels redact credential-like values. Request IDs are retained only when they are valid opaque UUIDs. The MFA reset event stores a generic summary rather than the supplied operator reason.

The Settings audit-history screen provides search, pagination and export. A permission-denied response clears displayed rows, removes the audit navigation entry and disables export. Business CSV downloads require a successful server-side authorization and audit-log request first.

## Acceptance evidence

- The full `pnpm test` suite passes **75 tests across 14 files**. PostgreSQL-backed identity/audit integration passes **21 cases**, including app-role RLS insertion, tenant scoping, manager denial, domain registration audit, export logging, secret redaction, request-ID sanitization and append-only checks for both audit tables.
- Web tests pass **6 tests across 3 files**, including audit permission-error classification and existing account-security/member-administration cases.
- Monorepo typechecks pass. The API production build and `VITE_AUTH_MODE=server` web production build pass. `git diff --check` passes.
- Migration 029 is applied to the isolated acceptance database. Its recorded SHA-256 matches the SQL file: `e43e558f83cf05ae839d65fb6fe67e46a51159552194181be57637e2e732b475`.
- Local and forwarded synthetic preview endpoints return HTTP 200.

## Deployment boundary

The preview contains synthetic demo data and is not a production deployment. Migration 029 was applied only to the isolated acceptance database. No VPS deployment has occurred; clean-host, TLS and production deployment acceptance remain open for their assigned tasks.
