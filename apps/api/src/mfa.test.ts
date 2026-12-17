import { describe, expect, it } from "vitest";
import { generateTotpSecret, totpCode, verifyTotp } from "./mfa.js";
describe("local TOTP MFA", () => { it("verifies current and adjacent clock steps", () => { const secret = generateTotpSecret(); const now = 1_700_000_000_000; expect(verifyTotp(secret, totpCode(secret, now), now)).toBe(true); expect(verifyTotp(secret, totpCode(secret, now), now + 30_000)).toBe(true); expect(verifyTotp(secret, "000000", now)).toBe(false); }); });
