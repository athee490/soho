import { describe, expect, it } from "vitest";
import { canonicalHostname, isVerifiedDeploymentHost } from "./deployment-domain.js";

describe("deployment domain identity", () => {
  it("normalizes a verified DNS hostname", () => {
    expect(canonicalHostname("Company.Example.")).toBe("company.example");
    expect(isVerifiedDeploymentHost("company.example", ["company.example"])).toBe(true);
  });
  it("rejects host-header injection and unverified aliases", () => {
    expect(() => canonicalHostname("company.example/evil")).toThrow();
    expect(isVerifiedDeploymentHost("unknown.example", ["company.example"])).toBe(false);
  });
});
