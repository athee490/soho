# ID-023 — QR member invitation lifecycle

**Status:** Complete. **Stage:** 2/8. **Progress:** 17/32 Stage 2 tasks and 17/170 tasks overall. **Next:** `PL-001`, refactor `App.tsx` into route and shell boundaries.

## Implementation and acceptance

Invitation issuance uses 32 random bytes encoded as a URL-safe bearer token. The database stores only its SHA-256 digest. Existing invitation records bind the organisation, workspace, role, branch list, optional exact email, expiry, revocation state, use count and one-use limit. The browser renders the QR locally as an accessible SVG; it does not call an external QR service.

The PostgreSQL claim function locks the invitation row and checks the validated deployment organisation, email restriction, expiry, revocation, remaining uses, active inviter, workspace and branch scope. It creates or links the account, inserts only the stored membership policy, consumes the invitation and writes the audit event in one database transaction. A signed-in existing account keeps its password.

The acceptance suite now exercises altered tokens through the claim endpoint and rejects a claim on a second verified organisation hostname. It also tests an unrestricted-email invitation, denial of an ungranted branch and member-administration permission, and rollback after a forced failure during invitation consumption. The rollback check confirms the user, use count and claim audit remain unchanged. The invitation panel refreshes its expiry clock every 30 seconds; expired previews hide the QR and bearer URL, and expired list entries no longer show resend or revoke actions.

## Verification

- The PostgreSQL-backed identity/session suite passes **24/24 tests**, including the one-winner concurrent claim, expiry, revocation, replay, email and scope checks, altered and cross-organisation tokens, and rollback atomicity.
- The complete API suite passes **88/88 tests across 16 files**. Contracts pass **7/7 tests**. Web tests pass **7/7 across 3 files**.
- Monorepo typechecking passes. The contracts, web, API and worker production build passes with `VITE_AUTH_MODE=server`.
- Local and forwarded preview endpoints return HTTP 200. The preview uses synthetic demo data. No VPS or production deployment has occurred.

No database migration was required; the claim transaction uses the existing invitation functions in migrations 020–022.
