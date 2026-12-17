import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { assertPasswordPolicy, hashPassword, needsPasswordHashUpgrade, verifyPassword } from "./password.js";

describe("local password security", () => {
  it("hashes new passwords with Argon2id and verifies them", async () => {
    const password = "Soho-New-Password-42!";
    const hash = await hashPassword(password);
    expect(hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(await verifyPassword(password, hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
    expect(hash).not.toContain(password);
  });

  it("continues to verify legacy bcrypt hashes so existing accounts can sign in and upgrade", async () => {
    const password = "Legacy-Password-42!";
    const hash = await bcrypt.hash(password, 10);
    expect(await verifyPassword(password, hash)).toBe(true);
    expect(await verifyPassword("incorrect", hash)).toBe(false);
    expect(await verifyPassword(password, "not-a-password-hash")).toBe(false);
    expect(needsPasswordHashUpgrade(hash)).toBe(true);
    expect(needsPasswordHashUpgrade("$argon2id$v=19$m=65536,t=3,p=2$salt$hash")).toBe(false);
  });

  it("enforces the shared strong-password policy locally", () => {
    expect(() => assertPasswordPolicy("Soho-New-Password-42!")).not.toThrow();
    expect(() => assertPasswordPolicy("Short1!")).toThrow(/14–256/);
    expect(() => assertPasswordPolicy("alllowercasepassword")).toThrow(/upper- and lower-case/);
    expect(() => assertPasswordPolicy("AAAAAAAAAAAAAA")).toThrow(/repetitive/);
  });
});
