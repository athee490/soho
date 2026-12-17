# Local backup and restore

The standard profile creates local PostgreSQL backup archives with a machine-readable manifest and SHA-256 checksum. It also records an explicit warning: a same-server backup does not protect against VPS loss, disk loss, ransomware, or provider-account compromise. Copy verified archives to an independently controlled encrypted location for disaster recovery.

## Create and verify

```sh
SOHO_BACKUP_ROOT=/var/backups/soho bash infra/backup/backup.sh
bash infra/backup/verify.sh /var/backups/soho/soho-<timestamp>.tar.gz
```

Archives contain a custom-format PostgreSQL dump, checksum, and sanitised manifest. Secrets are never added to the archive. Keep recovery/encryption material outside the VPS and do not put it in support bundles or logs.

For production, create a root-readable key file through the host secret-management procedure and keep it off the application data volume. The backup script then emits only an encrypted archive and refuses to run without encryption when required:

```sh
SOHO_BACKUP_ROOT=/var/backups/soho \
SOHO_BACKUP_KEY_FILE=/etc/soho/backup.key \
SOHO_REQUIRE_ENCRYPTION=true \
bash infra/backup/backup.sh
SOHO_BACKUP_KEY_FILE=/etc/soho/backup.key bash infra/backup/verify.sh /var/backups/soho/soho-<timestamp>.tar.gz.enc
```

The application database credential cannot decrypt these archives. Keep the key under a separate backup-operator control and audit key access. Use `infra/backup/retention.sh` in dry-run mode first; the default policy keeps seven recent archives, weekly samples, and monthly samples.

## Staging restore only

```sh
SOHO_RESTORE_CONFIRM=RESTORE_TO_STAGING \
  SOHO_BACKUP_KEY_FILE=/etc/soho/backup.key \
  MIGRATION_DATABASE_URL='postgres://postgres:...@localhost/soho' \
  bash infra/backup/restore.sh /var/backups/soho/soho-<timestamp>.tar.gz.enc soho_restore_test
```

The helper rejects live database names. Restore first into an isolated staging database, verify migrations, tenant counts, file manifests, representative Books totals, login, and file links. A live cutover requires a fresh verified backup, a maintenance window, and explicit administrator approval; it is not automated by this helper.

## Retention and recovery

Use a daily schedule with seven daily, four weekly, and three monthly verified restore points. Never prune the only verified restore point. Keep at least one off-host copy. After a restore, rotate sessions as appropriate, review audit history and credentials, verify `/health/live`, `/health/ready`, login, tenant isolation, and a representative read/write operation.
