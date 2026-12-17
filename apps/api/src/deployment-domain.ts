import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";

const hostnamePattern = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const verificationPrefix = "soho-one-verification=";

export type DeploymentDomainRecord = {
  organisationId: string;
  isPrimary: boolean;
  verifiedAt: Date | string | null;
};

export type DeploymentIdentity = {
  hostname: string;
  organisationId: string;
  isPrimary: boolean;
};

export function canonicalHostname(value: string): string {
  if (typeof value !== "string" || value.length > 1024) throw new Error("Invalid deployment hostname.");
  const ascii = domainToASCII(value.trim().replace(/\.$/, "")).toLowerCase();
  if (!ascii || ascii === "localhost" || isIP(ascii) || !hostnamePattern.test(ascii) || ascii.includes("..")) {
    throw new Error("Invalid deployment hostname.");
  }
  return ascii;
}

/** Parse an HTTP Host header without accepting URLs, paths, userinfo, lists, or whitespace. */
export function canonicalHostHeader(value: string | undefined): string {
  if (!value || value.length > 512 || /[\s,\\/@?#]/.test(value)) throw new Error("Invalid Host header.");
  let parsed: URL;
  try { parsed = new URL(`http://${value}`); } catch { throw new Error("Invalid Host header."); }
  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Invalid Host header.");
  }
  return canonicalHostname(parsed.hostname);
}

export function isVerifiedDeploymentHost(host: string, configured: readonly string[]): boolean {
  let canonical: string;
  try { canonical = canonicalHostHeader(host); } catch { return false; }
  return configured.some(candidate => {
    try { return canonicalHostname(candidate) === canonical; } catch { return false; }
  });
}

export function issueDomainVerificationChallenge(host: string): {
  hostname: string;
  token: string;
  tokenDigest: string;
  txtName: string;
  txtValue: string;
} {
  const hostname = canonicalHostname(host);
  const token = randomBytes(32).toString("base64url");
  return {
    hostname,
    token,
    tokenDigest: digestVerificationToken(token),
    txtName: `_soho-verification.${hostname}`,
    txtValue: `${verificationPrefix}${token}`,
  };
}

export function digestVerificationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function hasValidDomainTxtChallenge(tokenDigest: string, records: readonly (readonly string[])[]): boolean {
  if (!/^[a-f0-9]{64}$/i.test(tokenDigest)) return false;
  const expected = Buffer.from(tokenDigest, "hex");
  return records.some(chunks => {
    const value = chunks.join("");
    if (!value.startsWith(verificationPrefix)) return false;
    const candidate = Buffer.from(digestVerificationToken(value.slice(verificationPrefix.length)), "hex");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}

export async function verifyAndRecordDomainTxtChallenge<T>(
  hostname: string,
  tokenDigest: string,
  lookup: (txtName: string) => Promise<readonly (readonly string[])[]>,
  recordVerification: () => Promise<T | undefined>,
): Promise<{ txtVerified: boolean; record: T | undefined }> {
  let records: readonly (readonly string[])[];
  try {
    records = await lookup(`_soho-verification.${canonicalHostname(hostname)}`);
  } catch {
    return { txtVerified: false, record: undefined };
  }
  if (!hasValidDomainTxtChallenge(tokenDigest, records)) return { txtVerified: false, record: undefined };
  return { txtVerified: true, record: await recordVerification() };
}

export async function resolveDeploymentIdentity(
  hostHeader: string | undefined,
  configuredPrimaryHost: string,
  lookup: (hostname: string, primaryHostname: string) => Promise<DeploymentDomainRecord | undefined>,
): Promise<DeploymentIdentity | undefined> {
  const hostname = canonicalHostHeader(hostHeader);
  const primaryHostname = canonicalHostname(configuredPrimaryHost);
  const record = await lookup(hostname, primaryHostname);
  if (!record) return undefined;
  if (record.isPrimary) {
    if (hostname !== primaryHostname) return undefined;
  } else if (!record.verifiedAt) {
    return undefined;
  }
  return { hostname, organisationId: record.organisationId, isPrimary: record.isPrimary };
}

export function scopeMembershipsToDeployment<T extends { organisationId: string }>(
  memberships: readonly T[],
  deploymentOrganisationId?: string,
): T[] {
  return deploymentOrganisationId
    ? memberships.filter(membership => membership.organisationId === deploymentOrganisationId)
    : [...memberships];
}
