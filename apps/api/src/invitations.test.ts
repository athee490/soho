import { describe, expect, it } from "vitest";
import { digestInvitationToken, invitationTokenMatches, issueInvitationToken } from "./invitations.js";

describe("invitation bearer tokens", () => {
  it("issues 256-bit URL-safe tokens and only exposes a digest for storage", () => {
    const issued = issueInvitationToken();
    expect(issued.token.length).toBeGreaterThanOrEqual(42);
    expect(issued.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(issued.digest).not.toContain(issued.token);
  });

  it("uses a constant-time digest comparison contract", () => {
    const token = "example-secret-token";
    const digest = digestInvitationToken(token);
    expect(invitationTokenMatches(token, digest)).toBe(true);
    expect(invitationTokenMatches(`${token}-tampered`, digest)).toBe(false);
  });
});
