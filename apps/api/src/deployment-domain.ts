const hostnamePattern = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function canonicalHostname(value: string): string {
  const hostname = value.trim().toLowerCase().replace(/\.$/, "");
  if (!hostnamePattern.test(hostname) || hostname === "localhost" || hostname.includes("..")) throw new Error("Invalid deployment hostname.");
  return hostname;
}

export function isVerifiedDeploymentHost(host: string, configured: readonly string[]): boolean {
  let canonical: string;
  try { canonical = canonicalHostname(host); } catch { return false; }
  return configured.some(candidate => {
    try { return canonicalHostname(candidate) === canonical; } catch { return false; }
  });
}
