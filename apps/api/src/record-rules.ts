import { z } from "zod";
import { calculateInvoiceTotals, formatMinorUnits, parseMoneyToMinor, validateBalancedJournal } from "@soho/contracts/business";

export function validateStockTransfer(data: unknown) {
  const transfer = z.object({ itemId: z.string().uuid(), fromWarehouseId: z.string().uuid(), toWarehouseId: z.string().uuid(), quantity: z.number().positive().max(1_000_000), reference: z.string().trim().max(120).optional(), reason: z.string().trim().min(1).max(240) }).parse(data);
  if (transfer.fromWarehouseId === transfer.toWarehouseId) throw Object.assign(new Error("Source and destination warehouses must differ."), { statusCode: 400, code: "INVALID_TRANSFER" });
  return transfer;
}
export function ensureTransferAvailable(currentStock: number, quantity: number) {
  if (!Number.isFinite(currentStock) || currentStock < quantity) throw Object.assign(new Error("Transfer quantity exceeds aggregate on-hand stock."), { statusCode: 409, code: "NEGATIVE_STOCK" });
  return { sourceDelta: -quantity, destinationDelta: quantity };
}

export function validateCreateRecord(module: string, entity: string, data: Record<string, unknown>): Record<string, unknown> {
  if (module === "books" && entity === "invoice") {
    const input = z.object({ lines: z.array(z.object({ itemId: z.string().uuid().optional(), description: z.string().min(1).max(240), quantity: z.number().positive(), unitPrice: z.string(), taxRate: z.number().min(0).max(100), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]), hsnSac: z.string().max(16).optional() })).min(1) }).parse(data);
    const totals = calculateInvoiceTotals(input.lines);
    return { ...data, lines: input.lines, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), cgst: formatMinorUnits(totals.cgstMinor), sgst: formatMinorUnits(totals.sgstMinor), igst: formatMinorUnits(totals.igstMinor), total: formatMinorUnits(totals.totalMinor), status: "Draft", paid: "0.00" };
  }
  if (module === "books" && entity === "estimate") {
    const estimate = z.object({ customerId: z.string().uuid(), customer: z.string().min(1).max(200), date: z.string().date(), validUntil: z.string().date(), lines: z.array(z.object({ itemId: z.string().uuid(), description: z.string().min(1).max(240), quantity: z.number().positive(), unitPrice: z.string(), taxRate: z.number().min(0).max(100), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]), hsnSac: z.string().max(16).optional() })).min(1) }).parse(data);
    if (estimate.validUntil < estimate.date) throw Object.assign(new Error("Quote validity cannot end before its creation date."), { statusCode: 400, code: "INVALID_QUOTE_DATES" });
    const totals = calculateInvoiceTotals(estimate.lines);
    return { ...estimate, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), total: formatMinorUnits(totals.totalMinor), status: "Draft" };
  }
  if (module === "books" && entity === "bill") {
    const bill = z.object({ vendorId: z.string().uuid(), vendor: z.string().min(1).max(200), number: z.string().trim().min(1).max(100), description: z.string().min(1).max(240), billDate: z.string().date(), dueDate: z.string().date(), subtotal: z.string(), tax: z.string(), total: z.string(), paid: z.literal("0.00"), status: z.literal("Draft") }).parse(data);
    if (bill.dueDate < bill.billDate) throw Object.assign(new Error("Bill due date cannot precede its date."), { statusCode: 400, code: "INVALID_BILL_DATES" });
    return bill;
  }
  if (module === "books" && entity === "expense") {
    return z.object({ number: z.string().regex(/^EXP-[0-9]{4}-[A-Z0-9]{8}$/), description: z.string().min(1).max(240), category: z.string().min(1).max(80), amount: z.string(), tax: z.string(), total: z.string(), date: z.string().date(), submittedBy: z.string().max(160).optional(), status: z.literal("Submitted"), taxRate: z.number().min(0).max(100), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]) }).parse(data);
  }
  if (module === "books" && entity === "journal") {
    const input = z.object({ lines: z.array(z.object({ account: z.string().min(1).max(120), debit: z.string(), credit: z.string() })).min(2) }).parse(data);
    const validation = validateBalancedJournal(input.lines);
    if (!validation.valid) throw Object.assign(new Error(validation.error ?? "Invalid journal."), { statusCode: 400, code: "UNBALANCED_JOURNAL" });
    return { ...data, lines: input.lines, status: "Draft", debit: formatMinorUnits(validation.debitMinor), credit: formatMinorUnits(validation.creditMinor) };
  }
  if (module === "books" && entity === "payment") {
    const input = z.object({ partyId: z.string().uuid(), party: z.string().min(1).max(200), direction: z.enum(["received", "paid"]), amount: z.string().or(z.number()), method: z.string().min(1).max(40), date: z.string().date(), invoiceId: z.string().uuid().optional(), status: z.enum(["allocated", "unallocated"]) }).parse(data);
    if (parseMoneyToMinor(String(input.amount)) <= 0n) throw Object.assign(new Error("Payment amount must be positive."), { statusCode: 400, code: "INVALID_AMOUNT" });
    if (input.invoiceId && input.direction !== "received") throw Object.assign(new Error("This release only allocates incoming customer receipts to invoices."), { statusCode: 400, code: "INVALID_ALLOCATION" });
    return { ...input, amount: String(input.amount), method: input.method.trim(), status: input.invoiceId ? "allocated" : "unallocated" };
  }
  if (module === "crm" && entity === "contact") {
    return z.object({ name: z.string().trim().min(1).max(200), email: z.string().email().max(320).transform(value => value.toLowerCase()), phone: z.string().max(40).optional(), role: z.string().max(120).optional(), accountId: z.string().uuid(), account: z.string().min(1).max(200) }).parse(data);
  }
  if (module === "crm" && entity === "activity") {
    return z.object({ type: z.enum(["Call", "Email", "Meeting", "Task"]), subject: z.string().trim().min(1).max(240), record: z.string().min(1).max(200), recordId: z.string().uuid(), owner: z.string().min(1).max(160), due: z.string().min(1).max(40), status: z.enum(["Upcoming", "Completed"]), notes: z.string().max(2000).optional() }).parse(data);
  }
  if (module === "crm" && entity === "lead") {
    const lead = z.object({ name: z.string().min(1).max(200), company: z.string().min(1).max(200), email: z.string().email().max(320).optional(), source: z.string().max(80).optional(), ownerId: z.string().uuid().optional() }).parse(data);
    return { ...lead, email: lead.email?.toLowerCase() ?? "", status: "New", score: 0 };
  }
  if (module === "people" && entity === "attendance") {
    const attendance = z.object({ employeeId: z.string().uuid(), date: z.string().date(), checkIn: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).optional().or(z.literal("")), checkOut: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).optional().or(z.literal("")), status: z.enum(["Present", "Remote", "Absent", "On leave"]), mode: z.string().max(120).optional() }).parse(data);
    return attendance;
  }
  if (module === "people" && entity === "payrollLite") {
    return z.object({ employeeId: z.string().uuid(), period: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/), grossBand: z.enum(["₹30,000–₹39,999", "₹40,000–₹49,999", "₹50,000–₹59,999", "₹60,000–₹69,999", "₹70,000–₹79,999", "₹80,000–₹99,999"]), note: z.string().max(500).optional(), status: z.literal("Estimate only · review required"), currency: z.literal("INR") }).parse(data);
  }
  if (module === "people" && entity === "leaveRequest") {
    const leave = z.object({ employeeId: z.string().uuid(), type: z.enum(["casual", "sick", "earned", "other"]), from: z.string().date(), to: z.string().date(), days: z.number().positive().max(60) }).refine(value => value.to >= value.from, "Leave end date must not precede start date.").parse(data);
    return { ...leave, status: "Pending" };
  }
  if (module === "inventory" && entity === "warehouse") {
    const warehouse = z.object({ name: z.string().trim().min(1).max(160), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,24}$/), city: z.string().trim().min(1).max(120), state: z.string().trim().min(1).max(120), stateCode: z.string().regex(/^[0-9]{2}$/) }).parse(data);
    return warehouse;
  }
  if (module === "inventory" && entity === "purchaseOrder") {
    const order = z.object({ vendorId: z.string().uuid(), vendor: z.string().min(1).max(200), itemId: z.string().uuid(), item: z.string().min(1).max(240), warehouseId: z.string().uuid(), warehouse: z.string().min(1).max(160), ordered: z.number().positive().max(1_000_000), expectedOn: z.string().date(), subtotal: z.string(), tax: z.string(), total: z.string(), status: z.literal("Ordered"), received: z.literal(0) }).parse(data);
    return order;
  }
  if (module === "inventory" && entity === "stockMovement") {
    const movement = z.object({ itemId: z.string().uuid(), warehouseId: z.string().uuid(), type: z.enum(["receipt", "issue", "transfer_in", "transfer_out", "adjustment"]), quantity: z.number().positive(), direction: z.enum(["increase", "decrease"]).optional(), reason: z.string().min(1).max(240), reference: z.string().max(120).optional() }).parse(data);
    const decreases = movement.type === "issue" || movement.type === "transfer_out" || movement.type === "adjustment" && movement.direction === "decrease";
    return { ...movement, quantity: decreases ? -movement.quantity : movement.quantity };
  }
  if (module === "cliq" && entity === "message") {
    return z.object({ channelId: z.string().uuid(), text: z.string().trim().min(1).max(10_000), threadParentId: z.string().uuid().optional() }).parse(data);
  }
  if (module === "mail" && entity === "mailMessage") {
    return z.object({ to: z.string().email(), subject: z.string().trim().min(1).max(250), body: z.string().max(100_000), folder: z.literal("Drafts"), unread: z.boolean() }).parse(data);
  }
  return z.record(z.unknown()).parse(data);
}
