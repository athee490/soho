import { afterEach, describe, expect, it } from "vitest";
import { decryptTotpSecret, encryptTotpSecret, generateTotpSecret, isMfaRequiredRole, totpCode, verifyTotp } from "./mfa.js";

const originalKey = process.env.SOHO_MFA_ENCRYPTION_KEY;
const originalRoles = process.env.SOHO_MFA_REQUIRED_ROLES;
afterEach(() => {
  if (originalKey === undefined) delete process.env.SOHO_MFA_ENCRYPTION_KEY; else process.env.SOHO_MFA_ENCRYPTION_KEY = originalKey;
  if (originalRoles === undefined) delete process.env.SOHO_MFA_REQUIRED_ROLES; else process.env.SOHO_MFA_REQUIRED_ROLES = originalRoles;
});

describe("local TOTP MFA", () => {
  it("verifies current and adjacent clock steps and rejects malformed codes", () => { const secret = generateTotpSecret(); const now = 1_700_000_000_000; expect(verifyTotp(secret, totpCode(secret, now), now)).toBe(true); expect(verifyTotp(secret, totpCode(secret, now), now + 30_000)).toBe(true); expect(verifyTotp(secret, "0000000", now)).toBe(false); });
  it("encrypts TOTP secrets with authenticated AES-256-GCM ciphertext", () => { process.env.SOHO_MFA_ENCRYPTION_KEY = "a".repeat(64); const secret = generateTotpSecret(); const encrypted = encryptTotpSecret(secret); expect(encrypted).toMatch(/^v1\./); expect(encrypted).not.toContain(secret); expect(decryptTotpSecret(encrypted)).toBe(secret); const parts = encrypted.split("."); const tag = parts[2]!; parts[2] = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`; expect(() => decryptTotpSecret(parts.join("."))).toThrow(/cannot be decrypted/); });
  it("fails closed without a valid encryption key", () => { process.env.SOHO_MFA_ENCRYPTION_KEY = "bad"; expect(() => encryptTotpSecret(generateTotpSecret())).toThrow(/SOHO_MFA_ENCRYPTION_KEY/); });
  it("requires owner, admin and finance approver roles by default and accepts an override", () => { delete process.env.SOHO_MFA_REQUIRED_ROLES; expect(isMfaRequiredRole("super_admin")).toBe(true); expect(isMfaRequiredRole("admin")).toBe(true); expect(isMfaRequiredRole("accountant")).toBe(true); expect(isMfaRequiredRole("viewer")).toBe(false); process.env.SOHO_MFA_REQUIRED_ROLES = "manager"; expect(isMfaRequiredRole("manager")).toBe(true); expect(isMfaRequiredRole("admin")).toBe(false); });
});
