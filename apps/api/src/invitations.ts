import crypto from "node:crypto";

export function issueInvitationToken(): { token: string; digest: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, digest: digestInvitationToken(token) };
}

export function digestInvitationToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function invitationTokenMatches(token: string, expectedDigest: string): boolean {
  const actual = Buffer.from(digestInvitationToken(token), "hex");
  const expected = Buffer.from(expectedDigest, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
