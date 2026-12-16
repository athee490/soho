import { describe, expect, it } from "vitest";
import { assertOrganisationScope, calculateInvoiceTotals, calculateTaxLine, canTransitionInvoice, formatMinorUnits, hasPermission, validateBalancedJournal } from "./business";

describe("GST and money calculations", () => {
  it("splits an intrastate 18% GST line into CGST and SGST", () => {
    const result = calculateTaxLine({ quantity: 2, unitPrice: "100.00", taxRate: 18, taxType: "CGST_SGST" });
    expect(formatMinorUnits(result.taxableMinor)).toBe("200.00");
    expect(formatMinorUnits(result.cgstMinor)).toBe("18.00");
    expect(formatMinorUnits(result.sgstMinor)).toBe("18.00");
    expect(formatMinorUnits(result.totalMinor)).toBe("236.00");
  });

  it("applies an interstate tax and line discount without floating point drift", () => {
    const result = calculateTaxLine({ quantity: 1, unitPrice: "999.99", discountPercent: 10, taxRate: 18, taxType: "IGST" });
    expect(formatMinorUnits(result.taxableMinor)).toBe("899.99");
    expect(formatMinorUnits(result.igstMinor)).toBe("162.00");
    expect(formatMinorUnits(result.totalMinor)).toBe("1061.99");
  });

  it("keeps zero-rated treatment tax-free and separate from exempt tax coding", () => {
    const result = calculateTaxLine({ quantity: 1, unitPrice: "100.00", taxRate: 18, taxType: "ZERO_RATED" });
    expect(formatMinorUnits(result.taxableMinor)).toBe("100.00");
    expect(formatMinorUnits(result.taxMinor)).toBe("0.00");
    expect(formatMinorUnits(result.totalMinor)).toBe("100.00");
  });

  it("aggregates per-line rounded totals and rejects an empty invoice", () => {
    const result = calculateInvoiceTotals([{ quantity: 1, unitPrice: "10.01", taxRate: 5, taxType: "IGST" }, { quantity: 2, unitPrice: "5.00", taxRate: 0, taxType: "EXEMPT" }]);
    expect(formatMinorUnits(result.totalMinor)).toBe("20.51");
    expect(() => calculateInvoiceTotals([])).toThrow("Add at least one line item.");
  });
});

describe("business invariants", () => {
  it("permits only explicitly defined invoice transitions", () => {
    expect(canTransitionInvoice("Draft", "Sent")).toBe(true);
    expect(canTransitionInvoice("Draft", "Paid")).toBe(false);
    expect(canTransitionInvoice("Paid", "Void")).toBe(false);
  });

  it("accepts balanced double-entry journals and rejects imbalance", () => {
    expect(validateBalancedJournal([{ account: "Bank", debit: "118.00", credit: "0" }, { account: "Revenue", debit: "0", credit: "100.00" }, { account: "GST payable", debit: "0", credit: "18.00" }]).valid).toBe(true);
    expect(validateBalancedJournal([{ account: "Bank", debit: "10.00", credit: "0" }, { account: "Revenue", debit: "0", credit: "9.99" }]).error).toMatch(/balance/);
  });

  it("requires an explicit permission and organisation match", () => {
    expect(hasPermission(["books:read"], "books:read")).toBe(true);
    expect(hasPermission(["crm:read"], "books:read")).toBe(false);
    expect(() => assertOrganisationScope("org-a", "org-b")).toThrow(/scope mismatch/i);
  });
});
