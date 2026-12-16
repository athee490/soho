import { z } from "zod";
import { calculateInvoiceTotals, canTransitionInvoice, formatMinorUnits, validateBalancedJournal } from "@soho/contracts/business";

export type UpdateValidation = { data: Record<string, unknown>; requiredPermission: string };
const transitions: Record<string, Record<string, readonly string[]>> = {
  "desk:ticket": { open: ["in_progress", "pending", "resolved"], in_progress: ["pending", "resolved"], pending: ["open", "in_progress", "resolved"], resolved: ["closed", "open"], closed: ["open"] },
  "projects:task": { Open: ["In progress", "Blocked"], "In progress": ["Open", "Review", "Blocked"], Review: ["In progress", "Complete"], Blocked: ["Open", "In progress"], Complete: [] },
};

export function validateUpdateRecord(module: string, entity: string, oldData: Record<string, unknown>, changes: Record<string, unknown>): UpdateValidation {
  const data = { ...oldData, ...changes };
  let requiredPermission = `${module}:update`;
  if (module === "inventory" && ["stockMovement", "stockAdjustment", "stockTransfer"].includes(entity)) throw Object.assign(new Error("Stock ledger entries are append-only; create a correcting movement instead."), { statusCode: 409, code: "IMMUTABLE_LEDGER" });
  if (module === "books" && entity === "invoice") {
    const derivedFields = ["paid", "subtotal", "tax", "cgst", "sgst", "igst", "total"];
    if (derivedFields.some(field => Object.hasOwn(changes, field))) throw Object.assign(new Error("Invoice totals and paid amount are server-derived."), { statusCode: 409, code: "DERIVED_VALUE" });
    if (Object.hasOwn(changes, "lines")) throw Object.assign(new Error("Invoice lines are immutable in this version; create a corrected draft with a fresh server-validated catalogue selection."), { statusCode: 409, code: "IMMUTABLE_RECORD" });
    if (Object.hasOwn(changes, "status") && !canTransitionInvoice(String(oldData.status) as never, String(changes.status) as never)) throw Object.assign(new Error("Invalid invoice lifecycle transition."), { statusCode: 409, code: "INVALID_TRANSITION" });
    const lines = z.array(z.object({ itemId: z.string().uuid().optional(), description: z.string().min(1).max(240), quantity: z.number().positive(), unitPrice: z.string(), taxRate: z.number().min(0).max(100), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]), hsnSac: z.string().max(16).optional() })).min(1).parse(data.lines);
    const totals = calculateInvoiceTotals(lines);
    Object.assign(data, { lines, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), cgst: formatMinorUnits(totals.cgstMinor), sgst: formatMinorUnits(totals.sgstMinor), igst: formatMinorUnits(totals.igstMinor), total: formatMinorUnits(totals.totalMinor) });
  }
  if (module === "books" && entity === "journal") {
    if (oldData.status === "Posted") throw Object.assign(new Error("Posted journals are immutable; create an authorised reversal."), { statusCode: 409, code: "IMMUTABLE_RECORD" });
    const lines = z.array(z.object({ account: z.string().min(1).max(120), debit: z.string(), credit: z.string() })).min(2).parse(data.lines);
    const validation = validateBalancedJournal(lines);
    if (!validation.valid) throw Object.assign(new Error(validation.error ?? "Journal must balance."), { statusCode: 400, code: "UNBALANCED_JOURNAL" });
    data.debit = formatMinorUnits(validation.debitMinor); data.credit = formatMinorUnits(validation.creditMinor);
    if (changes.status === "Posted") { requiredPermission = "books:approve"; data.status = "Posted"; }
    else if (Object.hasOwn(changes, "status") && changes.status !== "Draft") throw Object.assign(new Error("Journal status may only be Draft or Posted."), { statusCode: 400, code: "INVALID_TRANSITION" });
  }
  if (module === "people" && entity === "payrollLite") throw Object.assign(new Error("Payroll-lite estimates are immutable; create a reviewed replacement record instead."), { statusCode: 409, code: "IMMUTABLE_PAYROLL_ESTIMATE" });
  if (module === "people" && entity === "attendance") throw Object.assign(new Error("Attendance events are retained as history; corrections must be recorded as a new reviewed event."), { statusCode: 409, code: "IMMUTABLE_ATTENDANCE_EVENT" });
  if (module === "people" && entity === "leaveRequest" && Object.hasOwn(changes, "status")) {
    if (oldData.status !== "Pending" || !["Approved", "Rejected"].includes(String(changes.status))) throw Object.assign(new Error("Only pending leave requests can be approved or rejected."), { statusCode: 409, code: "INVALID_TRANSITION" });
    requiredPermission = "people:approve";
  }
  if (module === "books" && ["bill", "expense"].includes(entity) && Object.hasOwn(changes, "status")) {
    if (oldData.status !== "Draft" || !["Approved", "Rejected"].includes(String(changes.status))) throw Object.assign(new Error("Only draft bills and expenses can be approved or rejected."), { statusCode: 409, code: "INVALID_TRANSITION" });
    requiredPermission = "books:approve";
  }
  if (module === "crm" && entity === "lead" && Object.hasOwn(changes, "status")) {
    if (!["New", "Contacted", "Qualified", "Disqualified"].includes(String(changes.status))) throw Object.assign(new Error("Lead conversion must use the controlled conversion workflow."), { statusCode: 409, code: "INVALID_TRANSITION" });
    if (oldData.status === "Converted") throw Object.assign(new Error("Converted leads are immutable."), { statusCode: 409, code: "IMMUTABLE_RECORD" });
  }
  const transitionMap = transitions[`${module}:${entity}`];
  if (transitionMap && Object.hasOwn(changes, "status")) {
    const from = String(oldData.status); const to = String(changes.status);
    if (!(transitionMap[from] ?? []).includes(to)) throw Object.assign(new Error(`Invalid ${entity} status transition.`), { statusCode: 409, code: "INVALID_TRANSITION" });
  }
  return { data, requiredPermission };
}
