# ADR-008: persisted notification boundary

Notifications are persisted in PostgreSQL, not browser storage. Every row carries organisation/workspace scope and a recipient user ID. The table is protected by forced row-level security, has a unique recipient/idempotency key, and stores only a short title/body/link plus source references. Delivery adapters may later fan out email, realtime, or digest notifications, but those adapters cannot bypass the same tenant and recipient policy.

The initial migration intentionally does not seed notifications or expose a provider dependency. This keeps self-hosted installs functional while leaving a durable contract for approval, assignment, mention, payment, and stock alerts.
