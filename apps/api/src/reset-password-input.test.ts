import { describe, expect, it } from "vitest";
import { parseResetPasswordInput } from "./reset-password-input.js";

const validInput = {
  email: "Owner@Example.Test",
  emailConfirmation: "Owner@Example.Test",
  newPassword: "Secure-Reset-Password-42!",
  passwordConfirmation: "Secure-Reset-Password-42!",
  operator: "ubuntu",
};

describe("ID-022 host-console password reset input", () => {
  it("normalizes the confirmed email and retains only the operator and new password", () => {
    expect(parseResetPasswordInput(validInput)).toEqual({
      email: "owner@example.test",
      password: "Secure-Reset-Password-42!",
      operator: "ubuntu",
    });
  });

  it("requires the account email to be repeated exactly", () => {
    expect(() => parseResetPasswordInput({ ...validInput, emailConfirmation: "owner@example.test" }))
      .toThrow("The account email confirmation must match exactly.");
  });

  it("rejects mismatched password entries", () => {
    expect(() => parseResetPasswordInput({ ...validInput, passwordConfirmation: "Different-Reset-Password-42!" }))
      .toThrow("The password entries do not match.");
  });

  it("applies the shared strong-password policy", () => {
    expect(() => parseResetPasswordInput({ ...validInput, newPassword: "weak-password-42!", passwordConfirmation: "weak-password-42!" }))
      .toThrow("Password must be 14–256 characters");
  });
});
