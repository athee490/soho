import { describe, expect, it } from "vitest";
import { invitationTokenMatches, issueInvitationToken } from "./invitations.js";

describe("production storage and invitation contracts", () => {
  it("uses high-entropy digest-only invitation tokens", () => {
    const issued = issueInvitationToken();
    expect(issued.token.length).toBeGreaterThanOrEqual(40);
    expect(issued.digest).not.toContain(issued.token);
    expect(invitationTokenMatches(issued.token, issued.digest)).toBe(true);
    expect(invitationTokenMatches(`${issued.token}x`, issued.digest)).toBe(false);
  });
});
