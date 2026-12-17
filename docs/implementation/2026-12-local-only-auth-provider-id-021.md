# ID-021 — Local-only authentication provider

**Status:** Accepted. **Stage:** 2/8. **Progress:** 15/32 Stage 2 tasks and 15/170 tasks overall. **Next:** ID-022, offline recovery and administrator reset.

## Implementation

The API defaults to the local email/password provider and rejects any configured provider other than `local` at startup. The standard Compose file and `.env.example` select `local` by default. Production Compose and the installer also select `local` explicitly.

Login and reauthentication trim and lowercase email addresses before lookup. Migration 030 updates `soho_login_user(text)` to use `lower(btrim(p_email))`. Existing lowercase validation and the unique normalized-email index remain in place. The isolated database confirms that `PUBLIC` cannot execute the login function and `soho_app` can.

The PostgreSQL acceptance covers owner and member sign-in with mixed case and surrounding spaces, sign-out, Argon2id member password storage, and rejection of sign-in and session use after account disablement. Existing rate limits, session rotation and revocation, CSRF checks, secure cookies, and privileged TOTP MFA remain part of the local authentication path.

Google Fonts references were removed from the web app. The API content security policy permits local/data fonts and local styles. Source and production-bundle scans found no Google Fonts URLs or OAuth login buttons.

## Acceptance evidence

- The API suite passes **82 tests across 15 files**. The PostgreSQL-backed auth acceptance ran against isolated database `soho_id021_acceptance` with migration 030 applied.
- Contract tests pass **7 tests across 1 file**. Web tests pass **6 tests across 3 files**.
- Acceptance ran with a Node preload that blocked non-loopback DNS, TCP, UDP, and Fetch traffic while allowing local API and PostgreSQL connections. Release/update connectivity was not exercised by this auth test.
- Monorepo typechecking and the production build with `VITE_AUTH_MODE=server` pass. Startup rejection for an unsupported provider passes.
- Migration 030 SHA-256: `20d6a54a7ede3d9fe5f9265fc4d18b21e8d60f2b96024f62e2c306292bbf4613`.
- Local and forwarded preview endpoints return HTTP 200. The preview uses synthetic data and remains a development preview.

## Deployment boundary

Migration 030 is applied only to the isolated acceptance database. No production or VPS deployment has occurred. Deployment, clean-host setup, and production acceptance remain open for their assigned tasks.
