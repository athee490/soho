# ID-013 — Session/device security center

**Status:** Accepted. **Stage:** 2/8. **Progress:** 13/32 Stage 2 tasks and 13/170 tasks overall. **Next:** ID-014, audit security events.

## Implementation

Migration 028 adds session device metadata, security event storage, personal API-token records, and IP-retention cleanup. Session details expose creation and last-seen times, user-agent, device label, and coarse network data. IPv4 is masked to `/24`; IPv6 is masked to `/48`.

A browser receives a random `soho_device` HttpOnly cookie. The database stores a user-scoped SHA-256 hash of that key, not the raw cookie. Login on an unrecognized browser creates a security event and returns a notice that the web app displays immediately. Tests verify first-browser notification, same-browser recognition, notification for a second browser, and hashed-only storage.

Users can list sessions, revoke one session, or revoke all other sessions. Authentication checks session validity on API requests and WebSocket handshakes. Revoking a session closes its active WebSocket in the running API process. Tests verify that a revoked session is rejected by the next API request and that its live socket closes; a new handshake is also rejected.

The security center lists personal API tokens and supports creation and revocation. Token secrets are displayed once, stored as SHA-256 digests, and limited to read-only access. Raw IP values in security events are cleared after 30 days; the coarse network value remains.

## Acceptance evidence

- The PostgreSQL-backed identity/session integration suite passes all 20 cases, including device recognition, device notification, session revocation, WebSocket behavior, token controls, and IP cleanup.
- API and contract tests pass: 74 tests across 14 files. Web tests pass: 4 tests across 2 files.
- Monorepo typechecks pass. `VITE_AUTH_MODE=server pnpm build` passes for contracts, web, API, and worker.
- Migration 028 is applied to the isolated acceptance database `soho_id013_acceptance2`. Its recorded SHA-256 matches the migration file: `7a08c833c08bbaec848451966acebd43fcd137f7f0a2cde49bedd4f5fea27ce1`.
- `git diff --check` passes. Local and forwarded preview endpoints return HTTP 200.

## Deployment boundary

The preview is the synthetic Vite demo. It is not a production deployment. No VPS deployment has occurred. Live WebSocket revocation was tested in the single API process; the connection registry is process-local. API requests and new WebSocket handshakes still validate session state against PostgreSQL.
