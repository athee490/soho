import { describe, expect, it } from "vitest";
import { isAuditPermissionError } from "./settings";

describe("audit history access state", () => {
  it("recognizes forbidden responses so the settings UI can hide audit access", () => {
    expect(isAuditPermissionError(new Error("You do not have permission to read audit history."))).toBe(true);
    expect(isAuditPermissionError(new Error("Forbidden"))).toBe(true);
  });

  it("does not treat unrelated failures as authorization denials", () => {
    expect(isAuditPermissionError(new Error("Database unavailable."))).toBe(false);
    expect(isAuditPermissionError("permission denied")).toBe(false);
  });
});
