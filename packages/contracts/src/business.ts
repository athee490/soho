import type { Invoice, TaxType } from "./index";

export type TaxLineInput = { quantity: number; unitPrice: string; discountPercent?: number; taxRate: number; taxType: TaxType };
export type TaxLineTotal = { taxableMinor: bigint; taxMinor: bigint; cgstMinor: bigint; sgstMinor: bigint; igstMinor: bigint; totalMinor: bigint };
export type InvoiceTotal = { subtotalMinor: bigint; taxMinor: bigint; totalMinor: bigint; cgstMinor: bigint; sgstMinor: bigint; igstMinor: bigint };

export function parseMoneyToMinor(value: string | number): bigint {
  const text = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new Error("Enter a valid amount with up to two decimal places.");
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  const minor = BigInt(whole!) * 100n + BigInt((fraction + "00").slice(0, 2));
  return negative ? -minor : minor;
}

export function formatMinorUnits(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("Invalid rounding denominator.");
  const sign = numerator < 0n ? -1n : 1n;
  const absolute = numerator < 0n ? -numerator : numerator;
  return sign * ((absolute * 2n + denominator) / (2n * denominator));
}

export function calculateTaxLine(input: TaxLineInput): TaxLineTotal {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) throw new Error("Quantity must be greater than zero.");
  if (!Number.isFinite(input.taxRate) || input.taxRate < 0 || input.taxRate > 100) throw new Error("Tax rate must be between 0 and 100.");
  const discount = input.discountPercent ?? 0;
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw new Error("Discount must be between 0 and 100.");
  const quantityMicros = BigInt(Math.round(input.quantity * 1_000_000));
  const grossNumerator = parseMoneyToMinor(input.unitPrice) * quantityMicros;
  const afterDiscount = roundHalfUp(grossNumerator * BigInt(Math.round((100 - discount) * 100)), 10_000n * 1_000_000n);
  const rateBps = BigInt(Math.round(input.taxRate * 100));
  const tax = input.taxType === "EXEMPT" || input.taxType === "ZERO_RATED" ? 0n : roundHalfUp(afterDiscount * rateBps, 10_000n);
  const cgst = input.taxType === "CGST_SGST" ? roundHalfUp(tax, 2n) : 0n;
  const sgst = input.taxType === "CGST_SGST" ? tax - cgst : 0n;
  const igst = input.taxType === "IGST" ? tax : 0n;
  return { taxableMinor: afterDiscount, taxMinor: tax, cgstMinor: cgst, sgstMinor: sgst, igstMinor: igst, totalMinor: afterDiscount + tax };
}

export function calculateInvoiceTotals(lines: TaxLineInput[]): InvoiceTotal {
  if (lines.length === 0) throw new Error("Add at least one line item.");
  return lines.reduce<InvoiceTotal>((sum, line) => {
    const result = calculateTaxLine(line);
    return { subtotalMinor: sum.subtotalMinor + result.taxableMinor, taxMinor: sum.taxMinor + result.taxMinor, totalMinor: sum.totalMinor + result.totalMinor, cgstMinor: sum.cgstMinor + result.cgstMinor, sgstMinor: sum.sgstMinor + result.sgstMinor, igstMinor: sum.igstMinor + result.igstMinor };
  }, { subtotalMinor: 0n, taxMinor: 0n, totalMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n });
}

const transitions: Record<Invoice["status"], Invoice["status"][]> = {
  Draft: ["Sent", "Void"], Sent: ["Partially paid", "Paid", "Overdue", "Void"], "Partially paid": ["Paid", "Overdue", "Void"], Paid: [], Overdue: ["Partially paid", "Paid", "Void"], Void: [],
};
export function canTransitionInvoice(from: Invoice["status"], to: Invoice["status"]): boolean { return transitions[from].includes(to); }

export type JournalLine = { account: string; debit: string; credit: string };
export function validateBalancedJournal(lines: JournalLine[]): { valid: boolean; debitMinor: bigint; creditMinor: bigint; error?: string } {
  if (lines.length < 2) return { valid: false, debitMinor: 0n, creditMinor: 0n, error: "A journal requires at least two lines." };
  let debitMinor = 0n;
  let creditMinor = 0n;
  try {
    for (const line of lines) {
      const debit = parseMoneyToMinor(line.debit || "0");
      const credit = parseMoneyToMinor(line.credit || "0");
      if (debit < 0n || credit < 0n || (debit > 0n && credit > 0n)) return { valid: false, debitMinor, creditMinor, error: "Each line must have a non-negative debit or credit, not both." };
      debitMinor += debit;
      creditMinor += credit;
    }
  } catch { return { valid: false, debitMinor, creditMinor, error: "Journal lines must contain valid amounts." }; }
  if (debitMinor === 0n || creditMinor === 0n) return { valid: false, debitMinor, creditMinor, error: "Journal totals must be greater than zero." };
  return debitMinor === creditMinor ? { valid: true, debitMinor, creditMinor } : { valid: false, debitMinor, creditMinor, error: "Debits and credits must balance before posting." };
}

export function hasPermission(permissions: string[], required: string): boolean {
  return permissions.includes("*") || permissions.includes(required);
}

export function assertOrganisationScope(expected: string, actual: string): void {
  if (!expected || !actual || expected !== actual) throw new Error("Organisation scope mismatch.");
}
