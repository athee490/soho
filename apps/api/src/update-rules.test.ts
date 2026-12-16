import { describe, expect, it } from "vitest";
import { validateUpdateRecord } from "./update-rules.js";

const draftInvoice = { status: "Draft", lines: [{ itemId: "4da7b19e-3126-4d4a-9c3f-59398d2b318e", description: "Service", quantity: 1, unitPrice: "100.00", taxRate: 18, taxType: "CGST_SGST" }], total: "118.00", paid: "0.00" };
describe("server record update rules", () => {
  it("permits Draft to Sent but rejects disallowed lifecycle transitions", () => {
    expect(validateUpdateRecord("books", "invoice", draftInvoice, { status: "Sent" }).data.status).toBe("Sent");
    expect(() => validateUpdateRecord("books", "invoice", draftInvoice, { status: "Paid" })).toThrow(/lifecycle transition/i);
  });
  it("rejects client-supplied totals and immutable invoice line edits", () => {
    expect(() => validateUpdateRecord("books", "invoice", draftInvoice, { total: "0.01" })).toThrow(/server-derived/i);
    expect(() => validateUpdateRecord("books", "invoice", draftInvoice, { lines: [] })).toThrow(/immutable/i);
  });
  it("requires the approval permission for leave decisions", () => {
    const result = validateUpdateRecord("people", "leaveRequest", { status: "Pending" }, { status: "Approved" });
    expect(result.requiredPermission).toBe("people:approve");
    expect(() => validateUpdateRecord("people", "leaveRequest", { status: "Approved" }, { status: "Rejected" })).toThrow(/pending/i);
  });
  it("requires books approval to post a balanced journal and freezes it afterward", () => {
    const journal = { status: "Draft", lines: [{ account: "Cash", debit: "100.00", credit: "0.00" }, { account: "Revenue", debit: "0.00", credit: "100.00" }] };
    expect(validateUpdateRecord("books", "journal", journal, { status: "Posted" }).requiredPermission).toBe("books:approve");
    expect(() => validateUpdateRecord("books", "journal", { ...journal, status: "Posted" }, { memo: "change" })).toThrow(/immutable/i);
  });
  it("keeps payroll-lite and attendance records immutable", () => {
    expect(() => validateUpdateRecord("people", "payrollLite", { grossBand: "₹50,000–₹59,999" }, { grossBand: "₹60,000–₹69,999" })).toThrow(/immutable/i);
    expect(() => validateUpdateRecord("people", "attendance", { status: "Present" }, { status: "Absent" })).toThrow(/history/i);
  });
  it("keeps inventory movements append-only and validates task transitions", () => {
    expect(() => validateUpdateRecord("inventory", "stockMovement", {}, { quantity: -4 })).toThrow(/append-only/i);
    expect(validateUpdateRecord("projects", "task", { status: "Open" }, { status: "In progress" }).data.status).toBe("In progress");
    expect(() => validateUpdateRecord("projects", "task", { status: "Open" }, { status: "Complete" })).toThrow(/transition/i);
  });
});
