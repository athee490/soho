# File scanning implementation

Uploads are written atomically to the configured filesystem storage root and recorded as `pending` metadata in PostgreSQL. The API inserts a `file.scan` durable job in the same tenant transaction, using an idempotency key derived from organisation, object key, and version. Downloads remain blocked unless the metadata row is `clean`.

The worker claims jobs with `FOR UPDATE SKIP LOCKED`, sets the metadata to `scanning` under the organisation/workspace RLS context, verifies the stored SHA-256 checksum, and sends the bytes to ClamAV using the private `INSTREAM` protocol. `stream: OK` produces `clean`; a `FOUND` response produces `infected`; checksum errors, scanner outages, malformed responses, and timeouts produce `error`. All non-clean states remain unavailable to download. Failed jobs are retried with bounded exponential delay and move to `dead_letter` after `max_attempts`.

Production configuration uses `SOHO_SCANNER_HOST=clamav`, port `3310`, a private Compose network, and a mounted shared storage volume. The worker must run with the same `SOHO_STORAGE_ROOT` as the API. Scanner failures are intentionally fail-closed: operators should inspect durable jobs, scanner health, and `file_objects.scan_detail` before manually retrying or repairing an object.
