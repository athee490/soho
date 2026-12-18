# Soho One implementation roadmap

This roadmap sequences the 61-page Product & Engineering Master Specification (v1.0) and Amendment A (v1.1). It treats the amendment as authoritative where it narrows deployment, authentication, communications, storage, scanning, backups, TLS and monitoring. The original module backlog remains in force.

## Baseline and execution rules

- Reviewed repository: `athee490/soho`, source revision `7806926` (`feat: encrypt and verify operational backups`).
- The backlog contains 170 unique task IDs: 144 original tasks and 26 amendment tasks.
- Verification after ID-004: migrations 001–016 applied on a new local PostgreSQL database; all 49 current test cases pass across 13 test files; monorepo TypeScript checks and the production build pass with `VITE_AUTH_MODE=server`. Docker is not installed in this sandbox, so Compose, clean-VPS, TLS and restore acceptance cannot be run here.
- Existing code is treated as partial until each task meets its own definition of done. No task is accepted as complete solely because a screen or script exists.
- Close one task at a time only after code, migration, authorization, tests, docs and required evidence are present. Cross-task dependencies may be prepared, but do not mark dependent work closed early.
- Baseline preview uses explicitly synthetic demo data. It is not the production deployment.

**Current progress:** **Stage 2/8, 21/32 Stage 2 tasks, 21/170 tasks overall.** `ID-001` through `ID-014`, `ID-021` through `ID-023`, and `PL-001` through `PL-004` are complete. `PL-005`, cursor pagination, sorting and filter builder, is next.

## Delivery stages

### Stage 1 — Baseline, architecture and tracking

Freeze the reviewed source revision; inventory routes, entities, migrations and current tests; record ADRs and threat-model v1; establish CI and traceability.

**Exit gate:** Source SHA and reproducible build recorded; migration baseline and issue map exist; CI skeleton is green.

**Task allocation (3):**
`QA-001`, `QA-005`, `SEC-001`

### Stage 2 — Identity, tenancy and platform contracts

Owner bootstrap; local auth/session lifecycle; MFA/recovery; invitation and QR lifecycle; DB-backed policy and audit; RLS contracts; API conventions; global shell, context and shared platform foundation.

**Exit gate:** Owner/member E2E; default-deny and cross-tenant tests; server mode only; API contracts and audit evidence.

**Task allocation (32):**
`AUTO-003`, `ID-001`, `ID-002`, `ID-003`, `ID-004`, `ID-005`, `ID-006`, `ID-007`, `ID-008`, `ID-009`, `ID-010`, `ID-011`, `ID-012`, `ID-013`, `ID-014`, `ID-021`, `ID-022`, `ID-023`, `PL-001`, `PL-002`, `PL-003`, `PL-004`, `PL-005`, `PL-006`, `PL-011`, `QA-002`, `SEC-003`, `SEC-004`, `SEC-005`, `SEC-006`, `SEC-007`, `SEC-011`

### Stage 3 — Single-VPS deployment and recoverability

Installer, domain/DNS, Caddy TLS, Compose topology, secret lifecycle, migration/upgrade path, filesystem + ClamAV, durable worker, scheduled encrypted local backups, restore, health and operator diagnostics.

**Exit gate:** Clean-host install; only 80/443 public; scanner failure is fail-closed; verified backup restores to staging; upgrade/restart evidence.

**Task allocation (38):**
`AUTO-005`, `AUTO-006`, `BKP-021`, `BKP-022`, `BKP-023`, `DEP-001`, `DEP-002`, `DEP-003`, `DEP-004`, `DEP-005`, `DEP-006`, `DEP-007`, `DEP-008`, `DEP-009`, `MON-021`, `MON-022`, `MON-023`, `OPS-001`, `OPS-002`, `OPS-003`, `OPS-004`, `OPS-005`, `OPS-006`, `OPS-007`, `OPS-008`, `OPS-009`, `OPS-021`, `OPS-022`, `REL-002`, `REL-004`, `REL-005`, `REL-006`, `REL-007`, `REL-008`, `SEC-012`, `STO-021`, `STO-022`, `STO-023`

### Stage 4 — Books and Inventory core

Relational accounting and stock ledgers, posting, tax rules, approvals, allocation, warehouse-level availability and cross-module sales-to-stock-to-payment workflow.

**Exit gate:** Balanced ledger and reconciled reports; no oversell/negative warehouse stock; concurrency and end-to-end tests.

**Task allocation (26):**
`AUTO-001`, `BK-001`, `BK-002`, `BK-003`, `BK-004`, `BK-005`, `BK-006`, `BK-007`, `BK-008`, `BK-009`, `BK-010`, `BK-011`, `BK-012`, `BK-013`, `BK-014`, `CRM-006`, `INV-001`, `INV-002`, `INV-003`, `INV-004`, `INV-005`, `INV-006`, `INV-007`, `INV-008`, `INV-009`, `INV-010`

### Stage 5 — CRM and People

Canonical customer identity and lead conversion, sales pipeline/activities/forecasting, employee lifecycle, attendance, leave, restricted HR data and payroll extension boundary.

**Exit gate:** CRM-to-Books identity is idempotent; HR access tests deny peer data; policy versions and approval flows are tested.

**Task allocation (16):**
`CRM-001`, `CRM-002`, `CRM-003`, `CRM-004`, `CRM-005`, `CRM-007`, `CRM-008`, `HR-001`, `HR-002`, `HR-003`, `HR-004`, `HR-005`, `HR-006`, `HR-007`, `HR-008`, `HR-009`

### Stage 6 — Desk, Projects, Files and reporting

Ticket conversations/SLA, project tasks/dependencies/time, secure files/shares/retention, reports/import-export and safe workflow automation.

**Exit gate:** Persistent server-backed workflows; ACL covers search/export/download; SLA, project and report calculations have fixtures.

**Task allocation (25):**
`AUTO-002`, `AUTO-004`, `DSK-001`, `DSK-002`, `DSK-003`, `DSK-004`, `DSK-005`, `DSK-006`, `DSK-007`, `FILE-001`, `FILE-002`, `FILE-003`, `FILE-004`, `FILE-005`, `FILE-006`, `PL-007`, `PL-009`, `PL-010`, `PL-012`, `PRJ-001`, `PRJ-002`, `PRJ-003`, `PRJ-004`, `PRJ-005`, `PRJ-006`

### Stage 7 — Native communications

Cliq and Internal Mail, persistent notifications, channels/DMs, reconnect/search/retention and local attachments. Amendment A supersedes external mailbox/OAuth/SMTP requirements; do not advertise public email.

**Exit gate:** Restart/reconnect persistence; revoked access removed from REST/search/realtime; external provider credentials absent.

**Task allocation (16):**
`CLQ-001`, `CLQ-002`, `CLQ-003`, `CLQ-004`, `CLQ-005`, `COM-021`, `COM-022`, `COM-023`, `MAIL-001`, `MAIL-002`, `MAIL-003`, `MAIL-004`, `MAIL-005`, `MAIL-006`, `MAIL-007`, `PL-008`

### Stage 8 — Security, scale and GA evidence

ASVS mapping, external penetration test/retest, privacy lifecycle, load/soak and accessibility, SBOM/licence/provenance, release evidence and final acceptance.

**Exit gate:** No unresolved critical/high security findings; all P0 gates pass; signed evidence bundle and operator runbooks.

**Task allocation (14):**
`OSS-001`, `OSS-002`, `QA-003`, `QA-004`, `QA-006`, `QA-007`, `REL-001`, `REL-003`, `REL-009`, `REL-010`, `SEC-002`, `SEC-008`, `SEC-009`, `SEC-010`

## Task ledger

| Stage | ID | Priority | Task | State |
|---:|---|---:|---|---|
| 1 | `QA-001` | P0 | CI pipeline for every pull request | Implementation/evidence not yet verified against acceptance criteria |
| 1 | `QA-005` | P1 | Test fixtures and deterministic demo data | Implementation/evidence not yet verified against acceptance criteria |
| 1 | `SEC-001` | P0 | Threat model and data-flow diagrams | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `AUTO-003` | P0 | Transactional outbox and event bus | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `ID-001` | P0 | Create owner bootstrap state machine | **Complete** — PostgreSQL race test produced exactly one winner; rollback/retry test passed; included in the current 44-test suite |
| 2 | `ID-002` | P0 | Implement canonical domain and deployment identity | **Complete** — production host mapping, DNS TXT challenge verification, tenant-scoped login, and primary/custom/pending/unknown Host cases verified; details below |
| 2 | `ID-003` | P0 | Build secure login and session lifecycle | **Complete** — 5-minute access tokens, digest-only rotating refresh secrets, replay revocation, idle/absolute expiry, CSRF, session/device controls and logout covered by PostgreSQL-backed acceptance tests |
| 2 | `ID-004` | P0 | Password policy, reset and account recovery | **Complete** — Argon2id for new/changed passwords, legacy bcrypt upgrade, self-service change, single-use hashed offline recovery codes, generic response, security audit and session revocation; Amendment A supersedes outbound-email reset |
| 2 | `ID-005` | P1 | MFA and recovery codes | **Complete** — AES-256-GCM encrypted TOTP secrets, required-role enforcement with no trusted-device bypass, one-use hashed recovery codes, password-plus-factor reauthentication, account/IP throttling, audit events, legacy-secret upgrade after valid TOTP, and audited console reset; full API acceptance suite passes |
| 2 | `ID-006` | P0 | Member administration API and UI | **Complete** — owner/admin API and UI, tenant/branch guards, reauthentication, invite token lifecycle, owner transfer, and audit acceptance verified; see evidence below |
| 2 | `ID-007` | P0 | Invitation tokens and QR issuance | **Complete** — 256-bit CSPRNG bearer token, digest-only persistence, validated organisation-domain link, non-cacheable response, and local high-correction QR renderer verified; see evidence below |
| 2 | `ID-008` | P0 | Atomic invitation claim and registration | **Complete** — atomic locked claim, strict tenant/email/role/scope checks, one-use consumption, existing-account linking, rate limiting, and no-store responses verified; see evidence below |
| 2 | `ID-009` | P1 | Invitation QR lifecycle UI | **Complete** — preview shows local QR, copyable link and exact policy; lifecycle list shows status/uses/expiry/scope with pending-only resend/revoke; see evidence below |
| 2 | `ID-010` | P0 | Database-backed RBAC and policy engine | **Complete** — migration-backed role/action policy, effective user grants, default-deny evaluator and API/search/file coverage verified; absent export/WebSocket/user-authorized worker surfaces explicitly documented |
| 2 | `ID-011` | P0 | Record-level, field-level and data masking | **Complete** — self/team row scope, recursive field masks, search-safe sensitive values, scoped CSV export, and PostgreSQL acceptance verified; see [`2026-12-record-scope-batch-03.md`](implementation/2026-12-record-scope-batch-03.md) |
| 2 | `ID-012` | P0 | Branch/workspace permission administration | **Complete** — reusable multi-workspace branch scopes, default-deny branch access, non-impersonating role preview, cross-branch read/write/export denial, and PostgreSQL acceptance verified; see [`2026-12-branch-workspace-scope-batch-04.md`](implementation/2026-12-branch-workspace-scope-batch-04.md) |
| 2 | `ID-013` | P1 | Session/device security center | **Complete** — coarse-IP session/device listing, new-device alert, single/all-session revocation, read-only personal API tokens, IP retention, and PostgreSQL/API/WebSocket acceptance verified; see [`2026-12-session-device-security-center-id-013.md`](implementation/2026-12-session-device-security-center-id-013.md) |
| 2 | `ID-014` | P0 | Audit security events | **Complete** — sanitized login/password/MFA/member/invitation/domain/export/deletion/owner events, append-only tenant-scoped records, authorized search/export, PostgreSQL acceptance and permission-gated UI verified; see [`2026-12-audit-security-events-id-014.md`](implementation/2026-12-audit-security-events-id-014.md) |
| 2 | `ID-021` | P0 | Local-only authentication provider | **Complete** — local-only provider guard, normalized email lookup, disabled-account/session rejection, and offline PostgreSQL/API acceptance verified; see [`2026-12-local-only-auth-provider-id-021.md`](implementation/2026-12-local-only-auth-provider-id-021.md) |
| 2 | `ID-022` | P0 | Offline recovery and administrator reset | **Complete** — single-use hashed recovery, generic no-store responses, root-only audited host reset, session revocation and disabled-account preservation verified; see [`2026-12-offline-password-recovery-id-022.md`](implementation/2026-12-offline-password-recovery-id-022.md) |
| 2 | `ID-023` | P0 | QR member invitation lifecycle | **Complete** — 256-bit digest-only tokens, one-time atomic claim and tenant/scope binding, local QR, lifecycle expiry/revocation, rollback and permission boundaries verified; see [`2026-12-qr-invitation-lifecycle-id-023.md`](implementation/2026-12-qr-invitation-lifecycle-id-023.md) |
| 2 | `PL-001` | P1 | Refactor App.tsx into route and shell boundaries | **Complete** — explicit route table and lazy feature routes, auth/tenant/workspace/branch shell, route error boundary, direct URL/history behavior, tests and server-auth build verified; see [`2026-12-pl-001-route-shell-boundaries.md`](implementation/2026-12-pl-001-route-shell-boundaries.md) |
| 2 | `PL-002` | P1 | Create reusable design system | **Complete** — shared tokens and controls, accessible fields/dialog/menu/mobile navigation, markup/accessibility tests and Chromium pixel baseline verified; see [`2026-12-pl-002-reusable-design-system.md`](implementation/2026-12-pl-002-reusable-design-system.md) |
| 2 | `PL-003` | P0 | Server-only production mode | **Complete** — server-only production build/startup/preview guards, compile-time disabled demo storage, persistent API error handling, and Chromium smoke across all 13 business routes; see [`2026-12-pl-003-server-only-production-mode.md`](implementation/2026-12-pl-003-server-only-production-mode.md) |
| 2 | `PL-004` | P0 | Organisation, workspace and branch context | **Complete** — centralized authenticated membership and branch context, validated scope headers, visible org/workspace/branch names, stale-data and subscription invalidation, route/history restoration and Chromium/PostgreSQL acceptance; see [`2026-12-pl-004-tenant-context.md`](implementation/2026-12-pl-004-tenant-context.md) |
| 2 | `PL-005` | P1 | Cursor pagination, sorting and filter builder | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `PL-006` | P1 | Global search and command palette | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `PL-011` | P1 | Global settings and feature flags | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `QA-002` | P0 | Real PostgreSQL integration harness | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `SEC-003` | P0 | RLS on every tenant table | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `SEC-004` | P0 | CSRF, CORS, CSP and browser hardening | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `SEC-005` | P0 | Rate limiting and abuse defence | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `SEC-006` | P0 | Input validation, output encoding and SSRF controls | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `SEC-007` | P0 | Encryption and secret handling | Implementation/evidence not yet verified against acceptance criteria |
| 2 | `SEC-011` | P1 | Admin activity and separation of duties | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `AUTO-005` | P2 | Webhook and API integration management | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `AUTO-006` | P2 | Integration catalogue and health diagnostics | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `BKP-021` | P0 | Scheduled local database and file backup | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `BKP-022` | P0 | Backup encryption and offline recovery material | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `BKP-023` | P0 | Guided restore and restore verification | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-001` | P0 | Supported VPS and OS preflight | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-002` | P0 | Signed release and image provenance verification | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-003` | P0 | Single-VPS Docker Compose production topology | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-004` | P0 | Idempotent installer state machine | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-005` | P0 | Secure secret generation and storage | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-006` | P0 | Domain and DNS preflight | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-007` | P0 | Caddy reverse proxy and automatic HTTPS | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-008` | P0 | First-run owner wizard | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `DEP-009` | P0 | Versioned upgrade and rollback runner | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `MON-021` | P0 | Health, readiness and capability endpoints | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `MON-022` | P1 | System Health admin dashboard | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `MON-023` | P1 | Local log rotation and support bundle | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-001` | P0 | Compose production topology and profiles | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-002` | P0 | Caddy automatic TLS and domain bootstrap | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-003` | P0 | Fix trusted proxy configuration precedence | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-004` | P1 | Guided installer and prerequisite checker | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-005` | P0 | Migration runner and schema compatibility | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-006` | P1 | Versioned releases, rollback and upgrade UI | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-007` | P0 | Secrets management | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-008` | P2 | Tenant onboarding/domain verification screen | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-009` | P2 | Install/update telemetry and support bundle | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-021` | P1 | System doctor and remediation commands | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `OPS-022` | P0 | Clean install / upgrade / restore acceptance pipeline | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `REL-002` | P1 | Connection pooling and DB limits | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `REL-004` | P0 | Background jobs and scheduler | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `REL-005` | P0 | Automatic encrypted backups | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `REL-006` | P0 | Restore wizard and disaster recovery runbook | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `REL-007` | P1 | Health, metrics, tracing and logs | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `REL-008` | P1 | Availability, process supervision and graceful shutdown | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `SEC-012` | P0 | Backup encryption and restore access controls | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `STO-021` | P0 | Persistent local filesystem provider | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `STO-022` | P0 | ClamAV container and signature lifecycle | Implementation/evidence not yet verified against acceptance criteria |
| 3 | `STO-023` | P0 | Fail-closed upload quarantine state machine | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `AUTO-001` | P1 | Approval engine | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-001` | P0 | Create relational Books schema | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-002` | P0 | Chart of accounts and fiscal setup | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-003` | P0 | Invoice lifecycle and numbering | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-004` | P0 | Double-entry general ledger | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-005` | P1 | Estimates, quotes, sales orders and credit notes | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-006` | P1 | Vendor bills and accounts payable | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-007` | P1 | Expenses and reimbursement | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-008` | P0 | Payments, allocations and receipts | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-009` | P1 | Bank accounts and reconciliation | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-010` | P0 | GST rule engine and compliance reports | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-011` | P1 | Financial statements and ageing | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-012` | P2 | Recurring documents and period close | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-013` | P1 | Financial approval matrix | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `BK-014` | P2 | Invoice PDF, email and portal delivery | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `CRM-006` | P0 | Lead conversion and Books handoff | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-001` | P1 | Product catalogue, UOM and variants | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-002` | P0 | Warehouses, bins and stock dimensions | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-003` | P0 | Append-only stock movement ledger | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-004` | P0 | Atomic availability and concurrency control | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-005` | P1 | Reservations, picking and dispatch | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-006` | P1 | Procurement and purchase orders | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-007` | P2 | Lot, batch, expiry and serial tracking | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-008` | P2 | Costing and valuation | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-009` | P2 | Stocktake, adjustments and reorder | Implementation/evidence not yet verified against acceptance criteria |
| 4 | `INV-010` | P2 | Warehouse operations UI and reporting | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-001` | P1 | Relational CRM entities and identity matching | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-002` | P1 | Lead capture, qualification and assignment | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-003` | P1 | Accounts, contacts and relationship timeline | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-004` | P1 | Pipeline and opportunity management | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-005` | P2 | Activities, calendar and follow-up automation | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-007` | P2 | Forecasts, targets and CRM reports | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `CRM-008` | P3 | Campaigns and email sequence integration | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-001` | P1 | Employee master and lifecycle | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-002` | P2 | Departments, positions and org chart | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-003` | P2 | Onboarding and offboarding checklists | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-004` | P1 | Attendance, shift and time policy | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-005` | P1 | Leave management | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-006` | P1 | Payroll engine extension boundary | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-007` | P2 | Payroll approvals and payment export | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-008` | P2 | Self-service employee portal | Implementation/evidence not yet verified against acceptance criteria |
| 5 | `HR-009` | P2 | HR analytics and retention | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `AUTO-002` | P2 | Workflow rules engine | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `AUTO-004` | P1 | Reports engine and saved dashboards | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-001` | P1 | Ticket and conversation schema | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-002` | P1 | Ticket intake channels | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-003` | P1 | Queues, assignment and workflow states | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-004` | P1 | SLA policy and escalation engine | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-005` | P2 | Customer portal and knowledge base | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-006` | P2 | Macros, automations and canned responses | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `DSK-007` | P2 | Desk reports and quality | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `FILE-001` | P0 | Object storage and metadata model | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `FILE-002` | P1 | Resumable upload and secure download | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `FILE-003` | P0 | Malware scanning and quarantine | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `FILE-004` | P1 | Folders, shares and permission inheritance | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `FILE-005` | P2 | Versioning, preview, retention and legal hold | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `FILE-006` | P2 | Content search and module attachments | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PL-007` | P2 | Quick Create and cross-module navigation | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PL-009` | P2 | Calendar and activity feed | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PL-010` | P1 | Import/export framework | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PL-012` | P2 | Custom fields, forms and record layouts | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PRJ-001` | P1 | Project/task relational schema | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PRJ-002` | P1 | Boards, lists and saved views | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PRJ-003` | P2 | Milestones, dependency and critical path | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PRJ-004` | P2 | Time tracking and approvals | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PRJ-005` | P3 | Budget, cost and resource planning | Implementation/evidence not yet verified against acceptance criteria |
| 6 | `PRJ-006` | P2 | Project automation and reporting | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `CLQ-001` | P1 | Channel and membership model | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `CLQ-002` | P1 | Persistent messages, threads and reactions | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `CLQ-003` | P1 | Realtime gateway and delivery receipts | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `CLQ-004` | P2 | Search, notifications and retention | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `CLQ-005` | P3 | Files, integrations and moderation | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `COM-021` | P1 | Native in-app notification centre | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `COM-022` | P1 | Internal Mail module (not public email) | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `COM-023` | P1 | Native Cliq persistence and realtime | Implementation/evidence not yet verified against acceptance criteria |
| 7 | `MAIL-001` | P1 | Mailbox account and provider abstraction | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `MAIL-002` | P1 | IMAP/SMTP and API connector workers | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `MAIL-003` | P1 | Inbox, sent, draft and message model | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `MAIL-004` | P1 | Compose, reply, forwarding and attachments | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `MAIL-005` | P2 | Mailbox search, rules and retention | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `MAIL-006` | P1 | OAuth, MFA and provider security | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `MAIL-007` | P3 | Optional mail-server deployment profile decision | Retarget to Amendment A native Internal Mail; original external-mail scope is superseded |
| 7 | `PL-008` | P1 | Notification center and preferences | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `OSS-001` | P0 | Create software bill of materials and licence gate | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `OSS-002` | P1 | Open-source code intake process | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `QA-003` | P0 | Playwright owner-to-member E2E | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `QA-004` | P0 | Critical business workflow E2E | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `QA-006` | P2 | Visual regression and accessibility suite | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `QA-007` | P0 | Release candidate evidence bundle | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `REL-001` | P1 | Indexes and query review | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `REL-003` | P2 | Cache design and invalidation | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `REL-009` | P1 | Load and soak tests | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `REL-010` | P2 | Retention, archival and partitioning strategy | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `SEC-002` | P0 | ASVS 5.0 control mapping | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `SEC-008` | P1 | Sensitive data and privacy lifecycle | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `SEC-009` | P0 | Security scans and vulnerability management | Implementation/evidence not yet verified against acceptance criteria |
| 8 | `SEC-010` | P0 | Penetration test and remediation | Implementation/evidence not yet verified against acceptance criteria |

## Current next item

`PL-003` is complete: **20/32 Stage 2 tasks and 20/170 tasks overall**. Production builds and previews require server authentication; demo localStorage is disabled at build time, and API failures remain visible instead of falling back to synthetic records. Acceptance evidence is in [`2026-12-pl-003-server-only-production-mode.md`](implementation/2026-12-pl-003-server-only-production-mode.md). **Next item:** `PL-004`, organisation, workspace and branch context.


## Progress update — 2026-12-17

**Step 2/8:** `ID-001` and `ID-002` are complete: **2/32 Stage 2 tasks and 2/170 tasks overall**. ID-002 adds canonical Host parsing, a required production primary hostname, digest-only DNS TXT challenges, verified custom-domain resolution, domain administration endpoints, and organisation-scoped login membership results. HTTP integration tests prove that primary and verified custom hosts return only their mapped organisation, while pending and unknown hosts receive `421`; unit tests reject Host-header injection and invalid TXT proof. A PostgreSQL-backed test exercises the shared DNS-proof-and-recording helper: invalid TXT leaves the alias pending, while valid TXT records verification and enables resolution.

**Verification:** all 41 API tests pass; monorepo TypeScript checks pass; the contracts, web, API and worker production build passes with `VITE_AUTH_MODE=server`. A fresh local PostgreSQL database applied migrations 001–012 successfully. Docker is unavailable here, so Compose and clean-VPS/TLS acceptance remain unverified.

**Resolved migration issue:** migration 011 now drops and recreates the MFA-aware `soho_login_user(text)` function and restores its restricted execute grant. The clean 001–012 migration run passed. **Next item:** `ID-003`, secure login and session lifecycle.


**Step 2/8:** `ID-003` is complete: **3/32 Stage 2 tasks and 3/170 tasks overall**. The API now uses five-minute access tokens and opaque rotating refresh secrets with digest-only database storage, replay-triggered session revocation, 30-minute idle and 12-hour absolute expiry, CSRF validation, and per-session/revoke-all/logout controls. The web API client sends CSRF headers and coordinates a single refresh retry.

**Verification:** all three ID-003 PostgreSQL-backed integration tests pass. The complete suite passes **44 tests across 12 test files**; a clean local PostgreSQL database applied migrations 001–014; monorepo TypeScript checks and the production build with `VITE_AUTH_MODE=server` pass. The synthetic preview and Docker limitation remain as previously noted; no production or VPS deployment has occurred.

**Next item:** `ID-004`, password policy, reset and account recovery. Bootstrap password strength checks already exist, but reset/recovery acceptance remains open.


**Step 2/8:** `ID-004` is complete: **4/32 Stage 2 tasks and 4/170 tasks overall**. New passwords use Argon2id; existing bcrypt hashes are verified and opportunistically upgraded. The server supports password change, authenticated offline-code issuance and non-enumerating recovery with hashed, expiring, single-use codes, session revocation, security-event audit, account/source rate limiting and progressive delay. Amendment A supersedes verified-email links and SMTP in the standard local-only profile; the UI clearly explains the offline-code path.

**Verification:** all **49 tests across 13 test files** pass; migrations 001–016 applied to a clean PostgreSQL database; monorepo TypeScript checks and the `VITE_AUTH_MODE=server` production build pass. ID-022's host-console operator audit remains open for its own task. No production/VPS deployment is claimed.

**Next item:** `ID-005`, MFA and recovery codes. Existing TOTP and hashed-code support need encrypted TOTP storage, trusted-device policy, mandatory role controls and broader verification.


## Progress update — 2026-12-17 (continued)

**Step 2/8 — Stage 2 progress:** `ID-005` is complete: **5/32 Stage 2 tasks and 5/170 tasks overall**. TOTP seeds are stored as authenticated AES-256-GCM ciphertext under a dedicated 256-bit key; privileged roles default to `super_admin,admin,accountant` and are blocked from tenant routes until MFA is enabled. Login accepts a TOTP or a one-use recovery code whose hash is stored; enable/disable requires password plus factor, and no trusted-device bypass is provided. Account/source throttling, security-event audit, post-success legacy-secret upgrade, and the documented audited host-console reset for loss of all factors are implemented.

**Verification:** full API suite passes **56 tests across 13 files**, including all 9 PostgreSQL-backed identity/MFA integration cases. The cases cover ciphertext-at-rest and tag-tamper rejection, required-role access denial and restored access after MFA, TOTP login, single-use recovery/replay rejection, password-and-factor reauthentication, legacy upgrade, audited operator reset and login throttling. Local PostgreSQL 16 has migrations 001–018 applied. `pnpm typecheck`, the `VITE_AUTH_MODE=server` web production build and API production build pass. The web preview remains synthetic and is not a VPS or production deployment; Docker and clean-VPS/TLS acceptance are still outstanding.

**Next item:** `ID-006`, member administration API and UI.


**Stage 2/8 progress:** `ID-006` is complete: **6/32 Stage 2 tasks and 6/170 tasks overall**. The server now exposes scoped list/search/detail, workspace/branch options, invite/create/resend/revoke, role and branch changes, workspace assignment, workspace deactivate/reactivate/remove, last-login and session visibility, and owner transfer. A new Members section in Settings provides search/detail, role and branch controls, invitation token handoff, session display, and reauthentication prompts. Invitation UI explicitly says no email is sent; deactivation/removal affect only the selected workspace membership. PostgreSQL security-definer functions constrain actors, tenant/workspace/branch scope and role escalation, protect the owner, and write audit events; direct runtime-role SELECT on users, memberships and sessions is revoked.

**Verification:** all **59 tests across 13 API test files** pass, including 12 PostgreSQL-backed authentication/member-administration integration cases. New acceptance cases verify member last-login/active-session data, invitation digest storage and token rotation/revocation, invitation audit events, tenant isolation, workspace and branch validation, limited-admin escalation denial, and owner transfer with session revocation/audit. Migrations 001–019 apply to a fresh isolated PostgreSQL 16 database. `pnpm typecheck` and `VITE_AUTH_MODE=server pnpm build` pass (contracts, web, API and worker). The existing preview endpoint responds HTTP 200 but remains synthetic; no VPS or production deployment is claimed. **Next item:** `ID-007`, invitation tokens and QR issuance.

**Step 2/8 — Stage 2 progress:** `ID-007` is complete: **7/32 Stage 2 tasks and 7/170 tasks overall**. Invitation issuance and rotation now return short HTTPS links built only from the validated deployment identity and bound to the same organisation. The 256-bit CSPRNG token is stored only as a SHA-256 digest; invitation policy remains bound to organisation, workspace, inviter, optional email, role, branches, expiry and one-use limit. Links carry the bearer token in a URL fragment (not sent in HTTP requests or access logs), and issue/rotation responses are `Cache-Control: no-store, private`. The Members panel generates a high-error-correction QR entirely in-browser with `qrcode.react`; it calls no external QR service and states that no email is sent.

**Verification:** `pnpm -r typecheck`, `pnpm -r test` and `VITE_AUTH_MODE=server pnpm build` pass. The suite reports **67 tests across 15 test files**: 59 API, 7 contracts and 1 web QR-render test. The 12 PostgreSQL-backed auth/member integration cases additionally verify 32-byte token decoding, digest-only storage, invitation policy binding, deployment-domain URL correctness, fragment placement and no-store headers for issue/rotation. Migrations 001–019 remain applied to the isolated PostgreSQL 16 test database. The preview endpoint remains synthetic; no VPS or production deployment is claimed. **Next item:** `ID-008`, atomic invitation claim and registration.

**Stage 2/8 progress:** `ID-008` is complete: **8/32 Stage 2 tasks and 8/170 tasks overall**. Invitation claims hash the presented bearer token and invoke a PostgreSQL function that locks and validates the invitation, checks its tenant/domain, email restriction, expiry, revocation, remaining uses, active inviter, workspace and branch scope, then atomically creates a new user or links only the authenticated existing user, inserts membership, consumes one use and audits the claim. Client-submitted role/scope is rejected or ignored in favor of stored policy. The route rate-limits claims and sends `Cache-Control: no-store, private` on successful and rejected responses. Existing-account claims require a matching active session and cannot replace the password. Amendment A's local-only flow is explicit: no verification email is sent; the issuing administrator approves the invitation and any email restriction is enforced.

**Verification:** the full API suite passes **61 tests**, contracts pass **7 tests**, and web passes **1 test** (**69 total across 15 test files**). The 14-test PostgreSQL identity integration file covers atomic concurrent claim (one winner), wrong deployment host/email, role tampering, replay, expiry, revocation, existing-account linking without password replacement, stored role/branch scope and denial of an unassigned branch; it also checks no-store headers. Migrations 001–022 are recorded as applied on the isolated PostgreSQL test database. Monorepo typechecks and `VITE_AUTH_MODE=server pnpm build` pass. Preview HTTP 200 is the synthetic Vite demo only; no VPS or production deployment is claimed. **Next item:** `ID-009`, invitation QR lifecycle UI.

**Stage 2/8 progress:** `ID-009` is complete: **9/32 Stage 2 tasks and 9/170 tasks overall**. The Members panel now shows a one-time invitation preview with the locally rendered QR, copyable bearer URL, warning to share privately, restricted email (or unrestricted label), stored role, workspace, exact branch names/scope, pending status, use count/limit, and timezone-qualified expiry. The creation form states single-use/one-person default and lets the owner choose expiry. The invitation list shows email, role, branch scope, pending/claimed/expired/revoked status, uses and expiry; only pending entries offer re-send (rotates/invalidate old token and clearly states the new 72-hour expiry) and revoke (with confirmation). Dismissing the preview or switching workspaces clears the displayed bearer link. QR rendering remains local; no third-party QR service is used.

**Verification:** monorepo typechecks and `VITE_AUTH_MODE=server pnpm build` pass. All **71 tests across 15 files** pass: 61 API, 7 contracts and 3 web, including UI assertions for exact invitation policy, timezone-bearing expiry, local QR, copyable link, private-sharing warning, uses/status and pending-only lifecycle actions. PostgreSQL migrations 001–022 remain applied to the isolated acceptance database. Preview HTTP 200 remains the synthetic Vite demo; no VPS or production deployment is claimed. **Next item:** `ID-010`, database-backed RBAC and policy engine.


**Stage 2/8 checkpoint after ID-010:** `ID-010` was complete at **10/32 Stage 2 tasks and 10/170 tasks overall**. Migration 023 adds database role/permission tables, role assignments, user allow/deny grants and the effective-permission resolver; tenant auth loads those permissions for the selected tenant/workspace/branch. Runtime API authorization is routed through the shared policy evaluator. Role/action/resource unit coverage checks all **624** combinations for eight roles and thirteen resources across six actions. PostgreSQL/API acceptance verifies seeded-role parity, allow/deny precedence, branch-scoped grants, module discovery, search filtering and file-route denial.

**Verification at that checkpoint:** `pnpm -r test` passed **74 tests across 15 files** (64 API, 7 contracts, 3 web); `pnpm -r typecheck` and `VITE_AUTH_MODE=server pnpm build` passed. Migrations 001–023 were applied on the isolated PostgreSQL acceptance database. Repository inventory found no export endpoint, WebSocket gateway, or user-authorized worker path; none was claimed tested, and later tasks must use the shared policy service when adding these surfaces. The visible preview remains synthetic; no VPS or production deployment is claimed. **Next item at that checkpoint:** `ID-011`, record-level, field-level and data masking.

**Stage 2/8 progress:** `ID-012` is complete: **12/32 Stage 2 tasks and 12/170 tasks overall**. Migration 027 materializes existing broad admin/super-admin branch access into explicit active-branch allowlists and changes empty branch lists to no branch-specific access. Reusable scope presets span one or more workspaces; role selection stays separate, and applying a preset leaves unlisted memberships unchanged. The API enforces branch membership across record reads, writes and exports. Administrators can preview role permissions without changing identity or session state.

**Verification:** `pnpm test` passes **71 tests across 14 files**, including the ID-012 PostgreSQL acceptance test. `pnpm typecheck` and `VITE_AUTH_MODE=server pnpm build` pass. Migration 027 is recorded in the isolated PostgreSQL acceptance database with a matching SHA-256 checksum. `git diff --check` passes. Local and forwarded preview endpoints return HTTP 200; the preview remains synthetic, and no production or VPS deployment is claimed. **At that checkpoint, the next item was:** `ID-013`, session/device security center.


**Stage 2/8 checkpoint after ID-013:** `ID-013` is complete at **13/32 Stage 2 tasks and 13/170 tasks overall**. Migration 028 adds coarse-IP session/device inventory, new-browser notifications backed by a per-user device-key hash, single/all-session revocation, read-only personal API tokens, and raw-IP cleanup after 30 days. Revocation rejects subsequent API requests and WebSocket handshakes; active WebSockets close in the API process that holds the connection.

**Verification:** API and contracts pass **74 tests across 14 files**; web passes **4 tests across 2 files**. Monorepo typechecks and the server-auth production build pass. The PostgreSQL-backed identity/session suite passes **20 cases**. Migration 028's recorded SHA-256 matches the SQL file. Local and forwarded preview endpoints return HTTP 200; the preview is synthetic, and no production or VPS deployment is claimed. The WebSocket connection registry is process-local; API authentication and new handshakes validate session state against PostgreSQL. **Next item:** `ID-014`, audit security events.


## Progress update — 2026-12-17 (ID-021)

`ID-021` is complete at **15/32 Stage 2 tasks and 15/170 tasks overall**. The local-only provider guard, normalized email lookup, disabled-account rejection, and migration 030 passed offline acceptance. API tests pass **82/82**, contract tests **7/7**, and web tests **6/6**. Monorepo typecheck and the `VITE_AUTH_MODE=server` production build pass. Migration 030 is recorded in [`2026-12-local-only-auth-provider-id-021.md`](implementation/2026-12-local-only-auth-provider-id-021.md) with its checksum and test details. The synthetic preview remains available; no production or VPS deployment has occurred. **Next item:** `ID-022`, offline recovery and administrator reset.


## Progress update — 2026-12-17 (PL-003)

**Stage 2/8:** `PL-003` is complete at **20/32 Stage 2 tasks and 20/170 tasks overall**. Production builds, production-mode server starts and production previews reject demo/local authentication. Demo localStorage use is compile-time disabled in production bundles. API authentication failures stay on the sign-in screen; workspace API failures show a persistent retry/sign-out error instead of synthetic data. The acceptance note is [`2026-12-pl-003-server-only-production-mode.md`](implementation/2026-12-pl-003-server-only-production-mode.md).

**Verification:** `pnpm test` passes: contracts **7**, UI **4**, web **16**, and API **60 passed / 28 skipped** (PostgreSQL integration environment required for skipped tests). `pnpm typecheck` and `VITE_AUTH_MODE=server pnpm build` pass. `pnpm test:production-auth` passes, including production build/startup/preview rejection and all **13** feature routes. The post-auth workspace outage shows a persistent error with no demo-storage reads. The port-5173 preview remains available with HTTP 200. No production or VPS deployment occurred. **Next item:** `PL-004`, organisation, workspace and branch context.
