import type { DemoState, ModuleKey } from "@soho/contracts";
import { apiClient, loadWorkspace, type ApiScope } from "./api-client";

export function scopeFor(membership: { organisationId: string; workspaceId: string; branchIds: string[] } | null, selectedBranchId?: string | null): ApiScope {
  if (!membership) throw new Error("No active organisation membership is selected.");
  const branchId = selectedBranchId === undefined ? membership.branchIds[0] : selectedBranchId;
  return { organisationId: membership.organisationId, workspaceId: membership.workspaceId, ...(branchId ? { branchId } : {}) };
}

export async function refreshWorkspace(membership: { organisationId: string; workspaceId: string; branchIds: string[] } | null, selectedBranchId?: string | null): Promise<DemoState> {
  return loadWorkspace(scopeFor(membership, selectedBranchId));
}

export async function persistCreate(module: ModuleKey, entity: string, values: Record<string, unknown>, membership: { organisationId: string; workspaceId: string; branchIds: string[] } | null, workspace: DemoState, selectedBranchId?: string | null): Promise<string> {
  const scope = scopeFor(membership, selectedBranchId);
  if (module === "crm" && entity === "handoff") {
    const deal = values.deal as { id?: string } | undefined;
    if (!deal?.id) throw new Error("The selected CRM deal is unavailable.");
    const result = await apiClient.handoffDeal(deal.id, scope);
    return result.data.reused ? "This deal already has a draft invoice; the existing handoff was returned." : "The won deal was handed off to Books with a GST-calculated draft invoice.";
  }
  if (module === "crm" && entity === "convertLead") {
    const leadId = typeof values.leadId === "string" ? values.leadId : "";
    if (!leadId) throw new Error("The selected CRM lead is unavailable.");
    const result = await apiClient.convertLead(leadId, scope);
    return result.data.reused ? "Lead conversion was already complete." : "Qualified lead converted to a Books customer.";
  }
  if (module === "inventory" && entity === "movement" && String(values.type) === "Transfer") {
    const item = workspace.items.find(candidate => candidate.id === String(values.item) && candidate.sourceModule === "inventory" && candidate.kind === "Product"); const source = workspace.warehouses.find(candidate => candidate.id === String(values.warehouse)); const destination = workspace.warehouses.find(candidate => candidate.id === String(values.destination));
    if (!item || !source || !destination) throw new Error("Select a tracked product and two workspace warehouses."); if (source.id === destination.id) throw new Error("Source and destination warehouses must differ.");
    const quantity = Number(values.quantity); if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Transfer quantity must be positive.");
    const result = await apiClient.transferInventory({ itemId: item.id, fromWarehouseId: source.id, toWarehouseId: destination.id, quantity, reference: String(values.reference ?? ""), reason: String(values.reason ?? "") }, scope);
    return `Transfer posted as ${result.data.length} linked movement rows.`;
  }
  if (module === "inventory" && entity === "receipt") {
    const orderId = String(values.order ?? ""); const order = workspace.purchaseOrders.find(candidate => candidate.id === orderId || candidate.number === orderId);
    if (!order) throw new Error("Select a purchase order in this workspace.");
    const quantity = Number(values.quantity); if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Enter a positive receipt quantity.");
    const result = await apiClient.receivePurchaseOrder(order.id, { quantity, reference: String(values.reference ?? "") }, scope);
    return `Received ${quantity} unit(s) against ${order.number} (${result.data.id}).`;
  }
  let targetModule = module;
  let targetEntity = entity;
  let data: Record<string, unknown> = { ...values };
  if (module === "books" && entity === "estimate") {
    const item = workspace.items.find(candidate => candidate.id === String(values.item)); const customer = workspace.parties.find(candidate => candidate.id === String(values.customer) && candidate.type === "Customer");
    if (!item || !customer) throw new Error("Select a customer and catalogue item from this workspace.");
    targetEntity = "estimate"; data = { customerId: customer.id, customer: customer.name, date: new Date().toISOString().slice(0, 10), validUntil: values.validUntil, taxType: String(values.taxType ?? "CGST_SGST"), lines: [{ itemId: item.id, quantity: Number(values.quantity), taxType: String(values.taxType ?? "CGST_SGST") }] };
  } else if (module === "books" && entity === "bill") {
    const vendor = workspace.parties.find(candidate => candidate.id === String(values.vendor) && candidate.type === "Vendor"); if (!vendor) throw new Error("Select a vendor in this workspace.");
    targetEntity = "bill"; data = { vendorId: vendor.id, number: String(values.number), description: String(values.description), subtotal: String(values.subtotal), taxRate: Number(values.taxRate ?? 18), taxType: String(values.taxType ?? "CGST_SGST"), billDate: new Date().toISOString().slice(0, 10), dueDate: values.dueDate };
  } else if (module === "books" && entity === "expense") {
    targetEntity = "expense"; data = { description: String(values.description), category: String(values.category ?? "Other"), amount: String(values.amount), taxRate: Number(values.taxRate ?? 18), taxType: String(values.taxType ?? "CGST_SGST"), date: values.date, submittedBy: "Workspace member" };
  } else if (module === "books" && entity === "invoice") {
    const item = workspace.items.find(candidate => candidate.id === String(values.item) || candidate.name === String(values.item));
    const customer = workspace.parties.find(candidate => candidate.id === String(values.customer) || candidate.name === String(values.customer));
    if (!item) throw new Error("Select a catalogue item that exists in this workspace.");
    if (!customer) throw new Error("Select a Books customer that exists in this workspace.");
    targetEntity = "invoice";
    const taxType = String(values.taxType ?? "CGST_SGST") as "CGST_SGST" | "IGST" | "EXEMPT";
    data = { customerId: customer.id, customer: customer.name, issuedOn: new Date().toISOString().slice(0, 10), dueOn: values.dueOn, taxType, lines: [{ itemId: item.id, description: item.name, quantity: Number(values.quantity), unitPrice: String(item.price), taxRate: Number(item.taxRate), taxType, ...(item.hsnSac ? { hsnSac: item.hsnSac } : {}) }] };
  }
  if (module === "books" && entity === "customer" || module === "crm" && entity === "account") {
    targetModule = "books"; targetEntity = "party"; data = { type: "Customer", name: values.name, email: values.email ?? "", phone: values.phone ?? "", gstin: values.gstin ?? "", city: values.city ?? "", balance: "0.00", paymentTerms: values.paymentTerms ?? "Net 30" };
  } else if (module === "books" && entity === "item" || module === "inventory" && entity === "item") {
    targetModule = module === "inventory" ? "inventory" : "books"; targetEntity = "item"; data = { ...values, kind: values.kind ?? "Product", unit: "pcs", taxRate: 18, stock: Number(values.stock ?? 0), reorderPoint: Number(values.reorderPoint ?? 0) };
  } else if (module === "books" && entity === "journal") {
    targetEntity = "journal"; data = { memo: values.memo, date: values.date, lines: [{ account: "Journal debit", debit: String(values.debit), credit: "0.00" }, { account: "Journal credit", debit: "0.00", credit: String(values.credit) }] };
  } else if (module === "people" && entity === "attendance") {
    const employee = workspace.employees.find(person => person.id === String(values.employee)); if (!employee) throw new Error("Select an employee in this workspace.");
    targetEntity = "attendance"; data = { employeeId: employee.id, employee: employee.name, date: values.date, checkIn: values.checkIn || undefined, checkOut: values.checkOut || undefined, status: values.status || "Present", mode: values.mode || employee.location };
  } else if (module === "people" && entity === "payroll-lite") {
    const employee = workspace.employees.find(person => person.id === String(values.employee)); if (!employee) throw new Error("Select an employee in this workspace.");
    targetEntity = "payrollLite"; data = { employeeId: employee.id, period: String(values.period), grossBand: String(values.grossBand), note: String(values.note ?? ""), status: "Estimate only · review required", currency: "INR" };
  } else if (module === "people" && entity === "leave request") {
    const employee = workspace.employees.find(person => person.id === String(values.employee) || person.name === String(values.employee)); if (!employee) throw new Error("Select an employee in this workspace.");
    const typeMap: Record<string, string> = { "Casual leave": "casual", "Sick leave": "sick", "Earned leave": "earned" };
    targetEntity = "leaveRequest"; data = { employeeId: employee.id, employee: employee.name, type: typeMap[String(values.type)] ?? "other", from: values.from, to: values.to, days: Number(values.days), approver: String(values.approver ?? "") };
  } else if (module === "inventory" && entity === "movement") {
    const item = workspace.items.find(candidate => candidate.id === String(values.item));
    const warehouse = workspace.warehouses.find(candidate => candidate.id === String(values.warehouse));
    if (!item || item.sourceModule === "books" || item.kind !== "Product") throw new Error("Select a tracked Inventory product from this workspace.");
    if (!warehouse) throw new Error("Select a warehouse that exists in this workspace.");
    const movementType = String(values.type ?? "Receipt");
    const type = movementType === "Issue" ? "issue" : movementType === "Adjustment" ? "adjustment" : "receipt";
    targetEntity = "stockMovement";
    data = { itemId: item.id, warehouseId: warehouse.id, item: item.name, warehouse: warehouse.name, type, quantity: Number(values.quantity), ...(movementType === "Adjustment" ? { direction: String(values.adjustmentDirection ?? "increase") } : {}), reason: String(values.reason ?? ""), reference: String(values.reference ?? "") };
  } else if (module === "inventory" && entity === "purchase order") {
    const vendor = workspace.parties.find(candidate => candidate.id === String(values.vendor) && candidate.type === "Vendor");
    const item = workspace.items.find(candidate => candidate.id === String(values.item) && candidate.sourceModule === "inventory" && candidate.kind === "Product");
    const warehouse = workspace.warehouses.find(candidate => candidate.id === String(values.warehouse));
    if (!vendor || !item || !warehouse) throw new Error("Select a workspace vendor, tracked product and receiving warehouse.");
    const ordered = Number(values.ordered); if (!Number.isFinite(ordered) || ordered <= 0) throw new Error("Ordered quantity must be positive.");
    targetEntity = "purchaseOrder"; data = { vendorId: vendor.id, vendor: vendor.name, itemId: item.id, item: item.name, warehouseId: warehouse.id, warehouse: warehouse.name, ordered, received: 0, expectedOn: values.expectedOn };
  } else if (module === "crm" && entity === "contact") {
    const account = workspace.parties.find(candidate => candidate.id === String(values.accountId) && candidate.type === "Customer"); if (!account) throw new Error("Select a customer account in this workspace.");
    targetEntity = "contact"; data = { name: String(values.name), email: String(values.email).trim().toLowerCase(), phone: String(values.phone ?? ""), role: String(values.role ?? ""), accountId: account.id, account: account.name };
  } else if (module === "crm" && entity === "activity") {
    const recordId = String(values.recordId ?? ""); const account = workspace.parties.find(candidate => candidate.id === recordId && candidate.type === "Customer"); const deal = workspace.deals.find(candidate => candidate.id === recordId); const record = account?.name ?? deal?.name;
    if (!record) throw new Error("Select an account or deal from this workspace.");
    const due = String(values.due); targetEntity = "activity"; data = { type: String(values.type ?? "Task"), subject: String(values.subject), record, recordId, owner: "Workspace member", due, status: due < new Date().toISOString().slice(0, 10) ? "Completed" : "Upcoming", notes: String(values.notes ?? "") };
  } else if (module === "crm" && entity === "lead from mail") {
    const selected = values.selected as DemoState["mail"][number];
    targetEntity = "lead"; data = { name: selected?.fromName.split(" · ")[0] || selected?.from, company: selected?.fromName.split(" · ")[1] || "Unspecified", email: selected?.from, source: "connected_mail", owner: "", status: "New" };
  } else if (module === "desk" && entity === "ticket") {
    targetEntity = "ticket"; data = { subject: String(values.subject), customer: String(values.customer ?? "Unassigned customer"), requester: String(values.requester), queue: String(values.queue ?? "Product support"), assignee: String(values.assignee ?? "Unassigned"), priority: String(values.priority ?? "Normal").toLowerCase(), status: "open", firstResponseDue: new Date(Date.now() + 4 * 3600000).toISOString(), resolutionDue: new Date(Date.now() + 48 * 3600000).toISOString() };
  } else if (module === "desk" && entity === "ticket from mail") {
    const selected = values.selected as DemoState["mail"][number];
    targetEntity = "ticket"; data = { subject: selected?.subject, customer: selected?.fromName.split(" · ")[1] || "Email requester", requester: selected?.from, queue: "unassigned", assignee: "Unassigned", priority: "normal", status: "open", firstResponseDue: new Date(Date.now() + 4 * 3600000).toISOString(), resolutionDue: new Date(Date.now() + 48 * 3600000).toISOString(), sourceMailId: selected?.id };
  } else if (module === "projects" && entity === "task") {
    const project = workspace.projects.find(candidate => candidate.id === String(values.project) || candidate.name === String(values.project));
    if (!project) throw new Error("Select a project in this workspace.");
    targetEntity = "task"; data = { title: String(values.title), project: project.name, projectId: project.id, assignee: String(values.assignee ?? "Unassigned"), status: "Open", priority: String(values.priority ?? "Medium"), dueDate: String(values.dueDate ?? new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)), estimate: Number(values.estimate ?? 0) };
  } else if (module === "projects" && entity === "milestone") {
    const project = workspace.projects.find(candidate => candidate.id === String(values.project) || candidate.name === String(values.project));
    if (!project) throw new Error("Select a project in this workspace.");
    targetEntity = "milestone"; data = { projectId: project.id, project: project.name, title: String(values.title), dueDate: String(values.dueDate), status: String(values.status ?? "Planned"), owner: String(values.owner ?? "") };
  } else if (module === "projects" && entity === "time entry") {
    const task = workspace.tasks.find(candidate => candidate.id === String(values.task) || candidate.key === String(values.task));
    if (!task) throw new Error("Select a task in this workspace.");
    const hours = Number(values.hours); if (!Number.isFinite(hours) || hours <= 0) throw new Error("Enter a positive number of hours.");
    targetEntity = "timeEntry"; data = { taskId: task.id, task: task.title, user: "Workspace member", hours, date: String(values.date), notes: String(values.notes ?? ""), status: "Submitted", billable: true };
  } else if (module === "projects" && entity === "task from message") {
    const { sourceMessageId: _sourceMessageId, ...rest } = values; targetEntity = "task"; data = { ...rest, status: "Open", sourceMessageId: values.sourceMessageId };
  } else if (module === "cliq" && entity === "message") {
    targetEntity = "message"; data = { channel: values.channel, text: values.text, threadCount: 0 };
  } else if (module === "mail" && entity === "send") {
    targetEntity = "mailMessage"; data = { to: values.to, subject: values.subject, body: values.body, folder: "Drafts", unread: false };
  }
  if (module === "books" && entity === "payment") {
    const party = workspace.parties.find(candidate => candidate.id === String(values.party) || candidate.name === String(values.party));
    if (!party) throw new Error("Select a customer or vendor in this workspace.");
    const direction = String(values.direction ?? "received");
    if ((direction === "received" && party.type !== "Customer") || (direction === "paid" && party.type !== "Vendor")) throw new Error("Payment direction must match the selected customer or vendor.");
    const invoiceId = typeof values.invoice === "string" && values.invoice ? values.invoice : undefined;
    const invoice = invoiceId ? workspace.invoices.find(candidate => candidate.id === invoiceId || candidate.number === invoiceId) : undefined;
    if (invoiceId && !invoice) throw new Error("Select an invoice that exists in this workspace.");
    if (invoice && invoice.customerId !== party.id) throw new Error("The selected invoice belongs to a different customer.");
    targetEntity = "payment";
    data = { partyId: party.id, party: party.name, direction, amount: String(values.amount), method: values.method, date: values.date, ...(invoice ? { invoiceId: invoice.id } : {}), status: invoice ? "allocated" : "unallocated" };
  }
  const response = await apiClient.create(targetModule, targetEntity, data, scope);
  return `${entity} created (${response.data.id}).`;
}

export async function persistPatch(collection: string, id: string, changes: Record<string, unknown>, version: number, membership: { organisationId: string; workspaceId: string; branchIds: string[] } | null, selectedBranchId?: string | null): Promise<string> {
  const scope = scopeFor(membership, selectedBranchId);
  await apiClient.patch(id, changes, version, scope);
  return `Updated ${collection}.`;
}
