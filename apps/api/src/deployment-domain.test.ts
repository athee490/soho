import { describe, expect, it } from "vitest";
import {
  canonicalHostHeader,
  canonicalHostname,
  hasValidDomainTxtChallenge,
  isVerifiedDeploymentHost,
  issueDomainVerificationChallenge,
  resolveDeploymentIdentity,
  scopeMembershipsToDeployment,
} from "./deployment-domain.js";

describe("deployment domain identity", () => {
  it("normalizes DNS hostnames and the port in a valid Host header", () => {
    expect(canonicalHostname("Company.Example.")).toBe("company.example");
    expect(canonicalHostHeader("Company.Example:443")).toBe("company.example");
    expect(isVerifiedDeploymentHost("company.example", ["company.example"])).toBe(true);
  });

  it("rejects Host-header injection, IP literals, and unverified aliases", () => {
    for (const host of ["company.example/evil", "https://company.example", "company.example,evil.test", "user@company.example", "company.example\\evil", "company.example\r\nX-Test: yes", "127.0.0.1"]) {
      expect(() => canonicalHostHeader(host)).toThrow();
    }
    expect(isVerifiedDeploymentHost("unknown.example", ["company.example"])).toBe(false);
  });

  it("issues and validates a digest-only DNS TXT challenge", () => {
    const challenge = issueDomainVerificationChallenge("Mail.Example.");
    expect(challenge.hostname).toBe("mail.example");
    expect(challenge.txtName).toBe("_soho-verification.mail.example");
    expect(challenge.tokenDigest).not.toContain(challenge.token);
    expect(hasValidDomainTxtChallenge(challenge.tokenDigest, [[challenge.txtValue.slice(0, 18), challenge.txtValue.slice(18)]])).toBe(true);
    expect(hasValidDomainTxtChallenge(challenge.tokenDigest, [["soho-one-verification=wrong"]])).toBe(false);
  });

  it("permits only the configured primary host or a verified custom host", async () => {
    const lookup = async (hostname: string) => {
      if (hostname === "primary.example") return { organisationId: "org-primary", isPrimary: true, verifiedAt: null };
      if (hostname === "custom.example") return { organisationId: "org-custom", isPrimary: false, verifiedAt: new Date() };
      if (hostname === "pending.example") return { organisationId: "org-pending", isPrimary: false, verifiedAt: null };
      return undefined;
    };

    await expect(resolveDeploymentIdentity("primary.example:443", "primary.example", lookup)).resolves.toMatchObject({ organisationId: "org-primary", isPrimary: true });
    await expect(resolveDeploymentIdentity("custom.example", "primary.example", lookup)).resolves.toMatchObject({ organisationId: "org-custom", isPrimary: false });
    await expect(resolveDeploymentIdentity("pending.example", "primary.example", lookup)).resolves.toBeUndefined();
    await expect(resolveDeploymentIdentity("unknown.example", "primary.example", lookup)).resolves.toBeUndefined();
  });

  it("returns only the organisation selected by the deployment host", () => {
    const memberships = [
      { organisationId: "org-primary", role: "super_admin" },
      { organisationId: "org-other", role: "admin" },
    ];
    expect(scopeMembershipsToDeployment(memberships, "org-primary")).toEqual([memberships[0]]);
    expect(scopeMembershipsToDeployment(memberships)).toEqual(memberships);
  });
});
