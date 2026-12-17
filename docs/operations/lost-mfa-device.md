# Lost authenticator device

## If at least one MFA recovery code remains

1. At sign-in, enter the account email and password, then enter one unused offline recovery code in the second-factor field.
2. A recovery code is consumed atomically at sign-in; it cannot be reused. Do not send it to support or paste it into a ticket.
3. If the authenticator device is lost, open **Account security** and disable MFA by re-entering the password plus a different unused recovery code. This consumes that code, clears the encrypted secret and revokes all sessions.
4. Sign in again with the password, set up the replacement authenticator, confirm a current TOTP, and save the newly issued ten recovery codes offline. Re-enrollment replaces the previous recovery-code set.
5. Sign in again with the new authenticator. Soho One does not remember or trust a browser to bypass MFA; each new login requires a TOTP or one-time recovery code. Normal session expiry, revocation, CSRF and device-session controls still apply.

## If every recovery code is lost or consumed

A server operator with the restricted migration/database credentials must verify the requester out of band, record the reason, and run the audited host-console reset. This resets only MFA, revokes every active session, clears old recovery hashes and the encrypted TOTP secret, and writes the operator, reason and timestamp to `auth_security_events`.

Build the API first, then run from `apps/api` with `MIGRATION_DATABASE_URL` set to the restricted migration connection:

```sh
pnpm user:reset-mfa -- owner@example.com "Operator Name" "Authenticator device lost; identity verified by callback" --confirm
```

The email, operator name, reason and literal `--confirm` flag are all required. The command refuses to use the restricted `soho_app` runtime connection as its administrative credential; use the same migration-only connection used for schema administration. After reset, the user must sign in with the password, enroll a new authenticator, and store fresh offline codes. Record the incident and any identity-verification evidence in the organisation's approved incident system; never include passwords, TOTP secrets, recovery codes or encryption keys.

## Key handling

Set `SOHO_MFA_ENCRYPTION_KEY` to a dedicated random 32-byte key encoded as 64 hexadecimal characters (for example, generate one with `openssl rand -hex 32`). Back it up through the host's secrets-management process, separately from database backups. Losing or changing this key makes existing encrypted authenticator secrets undecryptable; a controlled key-rotation procedure must be completed before replacing it. The application does not log the key or TOTP material.
