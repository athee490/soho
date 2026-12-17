# Soho One single-VPS production profile

The default profile is local-first: local email/password authentication, PostgreSQL, VPS filesystem storage, bundled ClamAV, Caddy HTTPS, in-app notifications, Internal Mail, native Cliq persistence, local backups, and built-in health diagnostics. OAuth, SMTP/IMAP, S3/MinIO, remote scanners, DNS APIs, external telemetry, and remote backup credentials are not required for core operation.

Run `bash infra/installer/preflight.sh` before mutation. Generate secrets once with `bash infra/installer/generate-secrets.sh .env`; the script refuses to overwrite an existing file and writes mode 0600. Do not regenerate JWT, encryption, or invitation keys on restart.

Only Caddy publishes ports 80/443 in the production topology. PostgreSQL, API, worker, scanner, and diagnostics remain on private networks. Never use `docker compose down -v` during routine upgrades because it destroys persistent data.

Health states are READY, WARNING, DEGRADED, and BLOCKED. Scanner outage keeps new files quarantined; worker outage leaves committed business data intact while durable jobs remain queued; backup verification failure retains the last good archive and blocks risky upgrade work; disk pressure rejects unsafe writes without exposing partial objects.

Operational commands:

```sh
soho status
soho doctor
soho logs --service api
soho backup list
soho backup verify --latest
soho update check
```

The repository scripts are intentionally read-only unless an operator supplies an explicit staging restore confirmation. Every release should run a clean install, local auth, invitation replay/tamper, file scan failure, backup verification, restore rehearsal, tenant isolation, and interrupted-upgrade test before pilot approval.
