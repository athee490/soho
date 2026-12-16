# Backup and restore

This guide is for a self-host operator with access to the Compose host and PostgreSQL maintenance credentials. The application does not currently schedule backup jobs, upload archives to off-site storage, or store uploaded business attachments. Set up encrypted, access-controlled off-site retention and test restoration before entering production data.

## Backup

Create a restricted backup directory outside the application source tree. A custom-format PostgreSQL dump is compressed and supports point-in-time restore selection at the database level; it does not replace WAL archiving or a complete disaster-recovery plan.

```sh
install -d -m 0700 backups
umask 077
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T db pg_dump -U postgres -d soho --format=custom --no-owner --no-acl > "backups/soho-${stamp}.dump"
sha256sum "backups/soho-${stamp}.dump" > "backups/soho-${stamp}.dump.sha256"
```

Verify the dump can be listed, then copy the dump and checksum to a separately controlled encrypted destination and retain according to your organisation’s policy:

```sh
docker compose exec -T db pg_restore --list < "backups/soho-${stamp}.dump" >/dev/null
sha256sum -c "backups/soho-${stamp}.dump.sha256"
```

The database includes organisations, settings, sessions, business records, and audit events. Session revocation/password resets may be necessary after recovery. The current release has no application-managed attachment/blob storage; if an object store is added later, back up its objects and metadata in a compatible snapshot and update this procedure.

## Restore rehearsal

Never test restore over the active `soho` database. Stop web/API writes during a production cutover, take a fresh pre-restore backup, and restore into a newly created isolated database or separate host first:

```sh
# Create a separate test database from the PostgreSQL maintenance account.
docker compose exec db createdb -U postgres soho_restore_test
# Restore from the verified archive into that isolated target.
docker compose exec -T db pg_restore -U postgres --dbname=soho_restore_test --no-owner --no-acl < backups/VERIFIED.dump
# Inspect schema and row counts before authorizing any cutover.
docker compose exec db psql -U postgres -d soho_restore_test -c '\\dt'
```

Run application migrations and smoke checks against the isolated copy, verify organisation boundaries and expected record counts, then destroy the test database only after its output is no longer needed. For a production recovery, restore to a fresh database, verify checksums and health, and deliberately repoint `DATABASE_URL` only after an authorised maintenance window. Preserve the previous database snapshot until business owners approve the recovered state. Do not use `pg_restore --clean` against the active database as a shortcut.

## Recovery checklist

1. Declare the incident, appoint an authorised operator, and pause business writes.
2. Identify the approved archive, verify SHA-256, record its timestamp and source, and preserve a forensic copy.
3. Restore to an isolated target and verify the application schema, organisation/workspace relationships, settings, audit trail, and sample transaction totals.
4. Rotate session/JWT secrets as appropriate, invalidate active sessions, and review database/network credentials.
5. Cut over only with written approval; retain the pre-incident and pre-restore snapshots.
6. Verify `/api/v1/health`, `/api/v1/ready`, authorised login, tenant-isolation checks, and representative read/write operations.
7. Document recovery point, estimated data loss, approvals, and follow-up controls.
