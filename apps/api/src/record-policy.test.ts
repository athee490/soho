import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type AuthMembership } from "./authz.js";
import { businessRecordVisibilityParameters, businessRecordVisibilityPredicate, maskSensitiveData, sensitivePermissionForField } from "./record-policy.js";

const manager: AuthMembership = { userId: "11111111-1111-4111-8111-111111111111", organisationId: "org-1", workspaceId: "workspace-1", branchIds: [], role: "manager", active: true, permissions: ROLE_PERMISSIONS.manager };

describe("record visibility and sensitive-field policy", () => {
  it("classifies common payroll, bank, personal identifier, and secret keys", () => {
    expect(sensitivePermissionForField("salaryBand")).toBe("people:payroll-read");
    expect(sensitivePermissionForField("gross_band")).toBe("people:payroll-read");
    expect(sensitivePermissionForField("bankAccountNumber")).toBe("books:bank-read");
    expect(sensitivePermissionForField("bankDetails")).toBe("books:bank-read");
    expect(sensitivePermissionForField("cardHolderName")).toBe("books:bank-read");
    expect(sensitivePermissionForField("IFSC")).toBe("books:bank-read");
    expect(sensitivePermissionForField("national_id")).toBe("people:personal-id-read");
    expect(sensitivePermissionForField("governmentId")).toBe("people:personal-id-read");
    expect(sensitivePermissionForField("taxNumber")).toBe("people:personal-id-read");
    expect(sensitivePermissionForField("hourlyRate")).toBe("people:payroll-read");
    expect(sensitivePermissionForField("company")).toBeUndefined();
    expect(sensitivePermissionForField("customerSecret")).toBe("crm:secret-read");
    expect(sensitivePermissionForField("displayName")).toBeUndefined();
  });

  it("masks nested protected fields before serialization while preserving safe fields", () => {
    const source = {
      name: "Employee One",
      salary: "SalaryNeedle-7291",
      paymentDetails: { accountNumber: "BankNeedle-8842", institution: "Example Bank" },
      identity: [{ nationalId: "PersonalNeedle-5510", city: "Pune" }],
      customer: { customerSecret: "SecretNeedle-9920", company: "Example Ltd" },
    };
    const masked = maskSensitiveData(source, ["people:payroll-read"]);
    expect(masked).toMatchObject({
      name: "Employee One",
      salary: "SalaryNeedle-7291",
      paymentDetails: { accountNumber: "[REDACTED]", institution: "Example Bank" },
      identity: [{ nationalId: "[REDACTED]", city: "Pune" }],
      customer: { customerSecret: "[REDACTED]", company: "Example Ltd" },
    });
    expect(JSON.stringify(masked)).not.toContain("BankNeedle-8842");
    expect(JSON.stringify(masked)).not.toContain("PersonalNeedle-5510");
    expect(JSON.stringify(masked)).not.toContain("SecretNeedle-9920");
    expect(maskSensitiveData(source, ["people:payroll-read", "books:bank-read", "people:personal-id-read", "crm:secret-read"])).toEqual(source);
  });

  it("emits scope filters for owner, team membership, and tenant record links before pagination", () => {
    const sql = businessRecordVisibilityPredicate(9);
    expect(sql).toContain("business_records.data->>'userId'=$9::text");
    expect(sql).toContain("business_records.data->>'managerUserId'=$9::text");
    expect(sql).toContain("team_employee.data->>'managerUserId'=$9::text");
    expect(sql).toContain("business_records.created_by=$9::uuid");
    expect(sql).toContain("$11::boolean");
    expect(sql).toContain("$12::boolean");
    expect(sql).toContain("$15::boolean");
    expect(sql).toContain("$16::boolean");
    expect(() => businessRecordVisibilityPredicate(0)).toThrow(RangeError);
  });

  it("passes explicit user identity and role-derived team flags to SQL", () => {
    expect(businessRecordVisibilityParameters(manager, "manager@example.test")).toEqual([
      manager.userId,
      "manager@example.test",
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
  });

  it("does not treat bank-field access as all-Books row access", () => {
    const accountant: AuthMembership = { ...manager, role: "accountant", permissions: ROLE_PERMISSIONS.accountant };
    expect(businessRecordVisibilityParameters(accountant, "accountant@example.test")[6]).toBe(false);
  });
});
