import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { calculateInvoiceTotals, formatMinorUnits } from "@soho/contracts/business";

if (process.env.DEMO_SEED_CONFIRM !== "YES") throw new Error("Refusing demo seed: set DEMO_SEED_CONFIRM=YES explicitly after reviewing the target organisation.");
const organisationId = process.env.DEMO_SEED_ORGANISATION_ID;
const workspaceId = process.env.DEMO_SEED_WORKSPACE_ID;
const branchId = process.env.DEMO_SEED_BRANCH_ID || null;
const actorId = process.env.DEMO_SEED_ACTOR_ID;
if (!organisationId || !workspaceId || !actorId) throw new Error("DEMO_SEED_ORGANISATION_ID, DEMO_SEED_WORKSPACE_ID and DEMO_SEED_ACTOR_ID are required.");
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("MIGRATION_DATABASE_URL is required for the one-time seed command.");
const pool = new Pool({ connectionString, max: 1 });
const now = new Date(); const today = now.toISOString().slice(0, 10);
const id = () => randomUUID();
const records: { module: string; entity: string; key?: string; data: Record<string, unknown> }[] = [];
const customerId = id(); const vendorId = id(); const itemId = id(); const stockItemId = id(); const warehouseId = id(); const invoiceId = id(); const leadId = id(); const dealId = id(); const employeeId = id(); const projectId = id(); const taskId = id(); const ticketId = id(); const channelId = id(); const messageId = id();
const invoiceTotals = calculateInvoiceTotals([{ quantity: 12, unitPrice: "450.00", taxRate: 18, taxType: "CGST_SGST" }]);
records.push(
  { module: "books", entity: "party", key: "DEMO-CUST-001", data: { type: "Customer", name: "Meridian Health (Synthetic)", email: "finance@meridian-demo.invalid", phone: "08000000001", gstin: "SYNTHETIC", city: "Bengaluru", balance: "6372.00", paymentTerms: "Net 30" } },
  { module: "books", entity: "party", key: "DEMO-VEND-001", data: { type: "Vendor", name: "Papertrail Supply (Synthetic)", email: "ap@papertrail-demo.invalid", phone: "02200000002", gstin: "SYNTHETIC", city: "Mumbai", balance: "0.00", paymentTerms: "Net 15" } },
  { module: "books", entity: "item", key: "DEMO-SKU-001", data: { name: "Workspace subscription · annual", sku: "DEMO-SUB-01", kind: "Service", unit: "seat", hsnSac: "998314", taxRate: 18, price: "450.00", cost: "200.00", stock: 0, reorderPoint: 0 } },
  { module: "books", entity: "invoice", key: "DEMO-INV-001", data: { number: "DEMO-INV-001", customerId, customer: "Meridian Health (Synthetic)", issuedOn: today, dueOn: today, status: "Sent", lines: [{ itemId, description: "Workspace subscription · annual", quantity: 12, unitPrice: "450.00", taxRate: 18, taxType: "CGST_SGST", hsnSac: "998314" }], subtotal: formatMinorUnits(invoiceTotals.subtotalMinor), tax: formatMinorUnits(invoiceTotals.taxMinor), cgst: formatMinorUnits(invoiceTotals.cgstMinor), sgst: formatMinorUnits(invoiceTotals.sgstMinor), igst: "0.00", total: formatMinorUnits(invoiceTotals.totalMinor), paid: "0.00", taxType: "CGST_SGST" } },
  { module: "crm", entity: "lead", key: "DEMO-LEAD-001", data: { name: "Aarav Demo Contact", company: "Marigold Foods (Synthetic)", email: "aarav@marigold-demo.invalid", source: "Referral", owner: "Ananya Shah", status: "Qualified", score: 82 } },
  { module: "crm", entity: "deal", key: "DEMO-DEAL-001", data: { name: "Supply portal rollout (Synthetic)", account: "Meridian Health (Synthetic)", stage: "Proposal", value: "54000.00", probability: 70, owner: "Ananya Shah", closeDate: today } },
  { module: "people", entity: "department", key: "DEMO-DEPT-001", data: { name: "Operations", head: "Priya Menon", employeeCount: 1 } },
  { module: "people", entity: "employee", key: "DEMO-EMP-001", data: { name: "Aditi Kulkarni (Synthetic)", title: "Operations lead", department: "Operations", manager: "Priya Menon", email: "aditi@soho-demo.invalid", status: "Active", location: "Bengaluru", salaryBand: "Payroll-lite sample · not a payroll calculation" } },
  { module: "people", entity: "attendance", key: "DEMO-ATT-001", data: { employeeId, employee: "Aditi Kulkarni (Synthetic)", date: today, checkIn: "09:30", checkOut: "18:00", status: "Present" } },
  { module: "people", entity: "payrollLite", key: "DEMO-PAYROLL-001", data: { employeeId, period: today.slice(0, 7), grossBand: "₹50,000–₹60,000 (synthetic band)", status: "Estimate only · statutory payroll excluded", currency: "INR" } },
  { module: "inventory", entity: "item", key: "DEMO-STOCK-001", data: { name: "Thermal label roll (Synthetic)", sku: "DEMO-LBL-001", kind: "Product", unit: "roll", hsnSac: "482190", taxRate: 18, price: "280.00", cost: "145.00", stock: 148, reorderPoint: 40 } },
  { module: "inventory", entity: "warehouse", key: "DEMO-WH-001", data: { name: "Bengaluru sample warehouse", code: "DEMO-BLR", city: "Bengaluru", state: "Karnataka", stateCode: "29" } },
  { module: "inventory", entity: "purchaseOrder", key: "DEMO-PO-001", data: { number: "DEMO-PO-001", vendorId, vendor: "Papertrail Supply (Synthetic)", itemId: stockItemId, item: "Thermal label roll (Synthetic)", warehouseId, warehouse: "Bengaluru sample warehouse", expectedOn: today, status: "Ordered", subtotal: "14500.00", tax: "2610.00", total: "17110.00", received: 0, ordered: 100 } },
  { module: "inventory", entity: "stockMovement", key: "DEMO-MOVE-001", data: { itemId: stockItemId, warehouseId, item: "Thermal label roll (Synthetic)", warehouse: "Bengaluru sample warehouse", type: "receipt", quantity: 148, reference: "DEMO-GRN-001", reason: "Synthetic opening receipt", occurredAt: now.toISOString() } },
  { module: "desk", entity: "ticket", key: "DEMO-TKT-001", data: { key: "DEMO-TKT-001", subject: "Sample workspace access question", customer: "Meridian Health (Synthetic)", requester: "it@meridian-demo.invalid", queue: "Access", assignee: "Kabir Iyer", priority: "Normal", status: "Open", firstResponseDue: now.toISOString(), resolutionDue: now.toISOString(), updatedAt: now.toISOString() } },
  { module: "desk", entity: "comment", key: "DEMO-TKT-COMMENT-001", data: { ticketId, author: "Kabir Iyer", body: "Synthetic sample comment. No real customer communication is sent.", visibility: "internal", createdAt: now.toISOString() } },
  { module: "projects", entity: "project", key: "DEMO-PROJ-001", data: { key: "DEMO-PROJ-001", name: "Warehouse portal pilot (Synthetic)", owner: "Priya Menon", customer: "Meridian Health (Synthetic)", status: "On track", progress: 25, dueDate: today, members: 3 } },
  { module: "projects", entity: "milestone", key: "DEMO-MILESTONE-001", data: { projectId, title: "Import validation", dueDate: today, status: "In progress" } },
  { module: "projects", entity: "task", key: "DEMO-TASK-001", data: { key: "DEMO-TASK-001", title: "Review the sample catalogue mapping", projectId, project: "Warehouse portal pilot (Synthetic)", assignee: "Aditi Kulkarni (Synthetic)", status: "Open", priority: "Medium", dueDate: today, estimate: 4 } },
  { module: "projects", entity: "timeEntry", key: "DEMO-TIME-001", data: { taskId, employeeId, date: today, hours: 1.5, notes: "Synthetic sample time entry", status: "Submitted" } },
  { module: "cliq", entity: "channel", key: "DEMO-CHANNEL-001", data: { name: "#ops-sample", topic: "Synthetic demo channel; no external delivery", visibility: "Private" } },
  { module: "cliq", entity: "message", key: "DEMO-MSG-001", data: { channelId, channel: "#ops-sample", text: "Welcome to the synthetic Soho One workspace sample.", sender: "Priya Menon", occurredAt: now.toISOString(), threadCount: 0 } },
  { module: "mail", entity: "mailMessage", key: "DEMO-MAIL-001", data: { from: "updates@soho-demo.invalid", fromName: "Soho demo · workspace", subject: "Welcome to the synthetic mailbox", preview: "This message is sample data only; no external mail has been fetched.", body: "This mailbox item is synthetic and has not been transmitted.", receivedAt: now.toISOString(), folder: "Inbox", unread: true, attachments: [] } },
);

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const existing = await client.query("SELECT count(*)::int AS count FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND record_key LIKE 'DEMO-%'", [organisationId, workspaceId]);
  if (Number(existing.rows[0]?.count ?? 0) > 0) throw new Error("Synthetic demo records already exist for this tenant. The seeder never overwrites or duplicates its namespace.");
  const tenant = await client.query("SELECT 1 FROM workspaces WHERE id=$1 AND organisation_id=$2", [workspaceId, organisationId]);
  if (!tenant.rows[0]) throw new Error("The requested workspace is not part of the requested organisation.");
  for (const item of records) {
    const recordId = item.entity === "invoice" ? invoiceId : item.entity === "lead" ? leadId : item.entity === "deal" ? dealId : item.entity === "employee" ? employeeId : item.entity === "warehouse" ? warehouseId : item.entity === "project" ? projectId : item.entity === "task" ? taskId : item.entity === "ticket" ? ticketId : item.entity === "channel" ? channelId : item.entity === "message" ? messageId : item.entity === "party" && item.key === "DEMO-CUST-001" ? customerId : item.entity === "party" ? vendorId : item.entity === "item" && item.key === "DEMO-SKU-001" ? itemId : item.entity === "item" && item.key === "DEMO-STOCK-001" ? stockItemId : id();
    await client.query("INSERT INTO business_records (id,organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$9)", [recordId, organisationId, workspaceId, branchId, item.module, item.entity, item.key ?? null, JSON.stringify(item.data), actorId]);
  }
  await client.query("COMMIT");
  console.info(`Inserted ${records.length} synthetic records for organisation ${organisationId}, workspace ${workspaceId}. No external messages or payroll calculations were performed.`);
} catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
finally { client.release(); await pool.end(); }
