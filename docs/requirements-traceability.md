# Requirements Traceability

## Source materials

- Product and engineering brief (Google Drive PDF): [soho project specification](https://drive.google.com/file/d/18scBuxPcICJKQz6rdqbuNX3hwnILfMnr/view?usp=drivesdk)
- Requested delivery repository: [athee490/soho](https://github.com/athee490/soho)
- Extracted source copy used during implementation: `soho_spec.txt` in the working environment (not a runtime dependency).

## User-approved product scope

Build a self-hosted, responsive, organisation-aware Soho business application suite with an Inter-based visual system, `#F6F7F9` canvas, `#2563EB` accent and `#0F2A5A` navy, a white 260px permission-aware sidebar, workspace context, global search, Quick Create, dashboard, settings, and server-enforced tenant/role access.

The requested workspaces are Books (parties, catalogue, tax-calculated invoices and lifecycle, estimates/quotes, bills, expenses, payments, balanced journals, reports and print-ready invoice output); CRM (leads, contacts, accounts, deals, pipeline, activities and controlled customer handoff); People (employees, departments, attendance, leave approvals and expressly limited payroll-lite); Inventory (items, warehouses, purchase orders/receipts, append-only stock movements, valuation and reorder signals); Desk (tickets, queues, ownership, priority, comments, SLA signals and reports); Projects (projects, milestones, tasks/boards, assignments, due dates, time entries and progress); Cliq (channels/direct messages); and Mail (inbox, search, compose, threads and attachment-ready workflows).

Business defaults requested: INR, GSTIN, CGST/SGST/IGST treatment, HSN/SAC. The user also requested self-hosting instructions, environment templates, Docker Compose, health/readiness, backups/restores, synthetic Indian demo data, module tests, and incremental Git commits.

## Explicit boundaries

Payroll is payroll-lite only and must not be represented as statutory payroll, tax filing or payment. Mail and chat are provider-ready interfaces; external transport/realtime connectors are optional and may remain unavailable without blocking the core application. GST reports and invoice presentation are operational aids and need qualified review before statutory issue/filing. Demo records must remain clearly synthetic. No external provider credentials or live transport were supplied in the brief.
