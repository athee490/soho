# Offline password recovery

Soho One does not send recovery email. A signed-in user can create a set of ten offline recovery codes from Account security after re-entering the current password. Each code is generated randomly, shown once, and stored only as a SHA-256 digest. Codes expire after one year and can be used once. A successful password recovery changes the password and revokes every active session.

The unauthenticated recovery endpoint returns the same `202` response whether the email and code match an active account, an unknown account, a disabled account, or an already-used code. Attempts are rate-limited. Recovery responses use `Cache-Control: no-store, private`.

## Reset a password from the host console

Use this path only after verifying the requester out of band. Apply pending database migrations before the reset command. From the Soho repository directory, run:

```sh
sudo ./bin/sohoctl user reset-password
```

The command requires root or sudo and an interactive terminal. It asks for the account email twice and requires an exact match. It asks for the new password twice without echoing it. The password is sent to the one-shot maintenance container through standard input, not through command arguments or environment variables.

The command uses `MIGRATION_DATABASE_URL` from the protected Compose environment. The `soho_app` runtime role and `PUBLIC` cannot execute the database reset function. The host operator label, reset time, and target account are recorded in append-only authentication security events; a tenant audit entry is added for each active workspace. The password itself is never written to either audit log. Every existing database session is revoked. Resetting a disabled account does not reactivate it.

There is no public HTTP route for administrator password reset. The user-facing offline recovery endpoint remains separate and requires a valid unused code.
