# ID-022 — Offline recovery and administrator password reset

**Status:** Complete. **Stage:** 2/8. **Progress:** 16/32 Stage 2 tasks and 16/170 tasks overall. **Next:** ID-023, QR member invitation lifecycle.

## Implementation

The user-facing password-recovery flow keeps its single-use offline codes. Codes are generated once, shown once, and stored as SHA-256 digests with a one-year expiry. Recovery responses are generic for unknown accounts, invalid codes, replays, and disabled accounts. Recovery-code issuance and completion responses use `Cache-Control: no-store, private`.

Migration 031 replaces the runtime-accessible password-reset function with a host-maintenance function. The reset stores an Argon2id hash, revokes active database sessions, preserves a disabled account’s status, and writes an append-only authentication event with the operator label and database timestamp. The corresponding tenant audit entry does not identify a user actor. Neither audit entry stores the password. `PUBLIC` and `soho_app` cannot execute the reset function.

`sudo ./bin/sohoctl user reset-password` now requires root or sudo and an interactive terminal. It asks the operator to repeat the exact account email and the new password. Password input is hidden. The NUL-delimited input reaches the maintenance container only over standard input; the password is not passed in process arguments or environment variables. There is no public HTTP administrator-reset route.

See the [offline password recovery runbook](../operations/offline-password-recovery.md) for the operator procedure.

## Acceptance evidence

- The PostgreSQL-backed auth/session suite passes **24/24 tests**, including generic recovery responses, single-use behavior, concurrent code consumption, no-store headers, session revocation, administrator audit, disabled-account preservation, reset-function ACLs, and the absence of a public reset route.
- The complete API suite passes **88/88 tests across 16 files**. Contracts pass **7/7 tests**. Web tests pass **6/6 tests across 3 files**.
- Monorepo typechecking passes. The contracts, web, API, and worker production build passes with `VITE_AUTH_MODE=server`.
- The CLI wrapper passes a pseudo-terminal test using a safe mock Docker executable. The test covers non-root refusal, exact email confirmation, hidden password entry, stdin transport, and absence of the test password from terminal output, command arguments, and environment variables.
- The compiled reset program was executed against the isolated PostgreSQL acceptance database using a random password delivered through stdin. The resulting Argon2id hash verified, and the database contained the operator label and audit timestamp. The local `soho_app` verifier was restored. The temporary ID-022 admin role and its private credential files were removed.
- Migration `031_host_console_password_reset.sql` SHA-256: `b88d40eb9a0fd887deca5840b1d2d07485f8a991d3616f2928038b7a01097c30`.
- Local and forwarded preview endpoints returned HTTP 200. The preview remains synthetic and is not a production or VPS deployment.

## Deployment boundary

Migration 031 was applied only to the isolated acceptance database. Docker Compose itself was not launched in this environment; the host wrapper was exercised with a safe Docker mock, and the compiled CLI entry point was tested directly against the isolated database. No production or VPS deployment has occurred. The preview remains available for review.
