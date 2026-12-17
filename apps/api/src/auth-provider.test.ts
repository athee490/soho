import { describe, expect, it } from "vitest";
import { assertLocalAuthProvider } from "./auth-provider.js";

describe("ID-021 local-only authentication provider", () => {
  it("defaults to local email/password without provider credentials", () => {
    expect(() => assertLocalAuthProvider(undefined)).not.toThrow();
  });

  it("accepts an explicitly configured local provider", () => {
    expect(() => assertLocalAuthProvider(" local ")).not.toThrow();
  });

  it.each(["oauth", "google", "microsoft", "custom"])("rejects unsupported provider %s at startup", provider => {
    expect(() => assertLocalAuthProvider(provider)).toThrow(/Only local email\/password authentication is supported/);
  });
});
