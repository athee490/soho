import { describe, expect, it } from "vitest";
import { ensureTransferAvailable, validateCreateRecord, validateStockTransfer } from "./record-rules.js";

describe("module record invariants", () => {
  it("recomputes GST totals from line facts rather than accepting submitted totals", () => {
    const invoice = validateCreateRecord("books", "invoice", { total: "0.01", lines: [{ description: "Consulting", quantity: 1, unitPrice: "1000.00", taxRate: 18, taxType: "CGST_SGST", hsnSac: "998314" }] });
    expect(invoice.subtotal).toBe("1000.00");
    expect(invoice.cgst).toBe("90.00");
    expect(invoice.sgst).toBe("90.00");
    expect(invoice.total).toBe("1180.00");
    expect(invoice.status).toBe("Draft");
  });
  it("recomputes GST totals on a quote from its validated line facts", () => {
    const quote = validateCreateRecord("books", "estimate", { customerId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", customer: "Synthetic customer", date: "2026-12-16", validUntil: "2027-01-15", lines: [{ itemId: "4da7b19e-3126-4d4a-9c3f-59398d2b318e", description: "Service", quantity: 1, unitPrice: "100.00", taxRate: 18, taxType: "IGST" }] });
    expect(quote.total).toBe("118.00"); expect(quote.status).toBe("Draft");
  });
  it("rejects bill due dates before the bill date", () => {
    expect(() => validateCreateRecord("books", "bill", { vendorId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", vendor: "Vendor", number: "SUP-1", description: "Cloud hosting", billDate: "2026-12-16", dueDate: "2026-12-01", subtotal: "100.00", tax: "18.00", total: "118.00", paid: "0.00", status: "Draft" })).toThrow(/due date/i);
  });
  it("normalizes CRM contact email and retains a workspace account link", () => {
    const contact = validateCreateRecord("crm", "contact", { name: "  Mira Rao  ", email: "MIRA@AARAV.EXAMPLE", accountId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", account: "Aarav Systems" });
    expect(contact.email).toBe("mira@aarav.example"); expect(contact.name).toBe("Mira Rao");
  });
  it("validates sales activity type and linked record ID", () => {
    const activity = validateCreateRecord("crm", "activity", { type: "Meeting", subject: "Proposal review", record: "Aarav Systems", recordId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", owner: "Workspace member", due: "2026-12-18", status: "Upcoming" });
    expect(activity.type).toBe("Meeting");
    expect(() => validateCreateRecord("crm", "activity", { type: "Payment", subject: "Bad", record: "Aarav Systems", recordId: "not-a-uuid", owner: "Workspace member", due: "2026-12-18", status: "Upcoming" })).toThrow();
  });
  it("rejects a non-balanced journal", () => {
    expect(() => validateCreateRecord("books", "journal", { lines: [{ account: "Cash", debit: "100.00", credit: "0" }, { account: "Revenue", debit: "0", credit: "99.00" }] })).toThrow(/balance/i);
  });
  it("accepts a balanced journal and locks it in draft state", () => {
    const journal = validateCreateRecord("books", "journal", { status: "Posted", lines: [{ account: "Cash", debit: "100.00", credit: "0" }, { account: "Revenue", debit: "0", credit: "100.00" }] });
    expect(journal.status).toBe("Draft");
    expect(journal.debit).toBe("100.00");
    expect(journal.credit).toBe("100.00");
  });
  it("requires a chronologically valid employee leave request", () => {
    const valid = validateCreateRecord("people", "leaveRequest", { employeeId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", type: "earned", from: "2026-12-20", to: "2026-12-22", days: 3 });
    expect(valid.status).toBe("Pending");
    expect(() => validateCreateRecord("people", "leaveRequest", { employeeId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", type: "earned", from: "2026-12-22", to: "2026-12-20", days: 3 })).toThrow();
  });
  it("validates attendance event dates, local times and supported states", () => {
    const record = validateCreateRecord("people", "attendance", { employeeId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", date: "2026-12-16", checkIn: "09:15", status: "Present", mode: "Office" });
    expect(record.status).toBe("Present");
    expect(() => validateCreateRecord("people", "attendance", { employeeId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", date: "2026-12-16", checkIn: "29:90", status: "Present" })).toThrow();
  });
  it("limits payroll-lite to INR estimate bands rather than statutory calculations", () => {
    const estimate = validateCreateRecord("people", "payrollLite", { employeeId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", period: "2026-12", grossBand: "₹50,000–₹59,999", status: "Estimate only · review required", currency: "INR" });
    expect(estimate.status).toMatch(/Estimate only/);
    expect(() => validateCreateRecord("people", "payrollLite", { employeeId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", period: "2026-13", grossBand: "₹50,000–₹59,999", status: "Approved payroll", currency: "INR" })).toThrow();
  });
  it("normalizes the CRM lead email and fixes its initial status", () => {
    const lead = validateCreateRecord("crm", "lead", { name: "Mira Rao", company: "Meridian", email: "MIRA@EXAMPLE.COM", status: "Qualified" });
    expect(lead.email).toBe("mira@example.com");
    expect(lead.status).toBe("New");
  });
  it("validates transfers as a different-warehouse balanced movement pair", () => {
    const transfer = validateStockTransfer({ itemId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", fromWarehouseId: "4da7b19e-3126-4d4a-9c3f-59398d2b318e", toWarehouseId: "8d5b7c1c-a3f7-4c33-9a20-395299910e32", quantity: 4, reason: "Rebalance" });
    expect(ensureTransferAvailable(12, transfer.quantity)).toEqual({ sourceDelta: -4, destinationDelta: 4 });
    expect(() => validateStockTransfer({ itemId: transfer.itemId, fromWarehouseId: transfer.fromWarehouseId, toWarehouseId: transfer.fromWarehouseId, quantity: 1, reason: "Bad" })).toThrow(/differ/i);
    expect(() => ensureTransferAvailable(2, 4)).toThrow(/exceeds/i);
  });
  it("signs stock adjustments from their explicit direction", () => {
    const base = { itemId: "d7db591a-b604-4d77-a997-4ec2a3d7e1ca", warehouseId: "4da7b19e-3126-4d4a-9c3f-59398d2b318e", type: "adjustment", quantity: 3, reason: "Counted variance" };
    expect(validateCreateRecord("inventory", "stockMovement", { ...base, direction: "decrease" }).quantity).toBe(-3);
    expect(validateCreateRecord("inventory", "stockMovement", { ...base, direction: "increase" }).quantity).toBe(3);
  });
  it("accepts draft mail data but does not add a send-transport state", () => {
    const mail = validateCreateRecord("mail", "mailMessage", { to: "ops@example.com", subject: "Meeting notes", body: "Review the plan", folder: "Drafts", unread: false });
    expect(mail.folder).toBe("Drafts");
    expect(() => validateCreateRecord("mail", "mailMessage", { to: "ops@example.com", subject: "", body: "text", folder: "Sent", unread: false })).toThrow();
  });
});
