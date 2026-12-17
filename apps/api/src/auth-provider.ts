export function assertLocalAuthProvider(provider: string | undefined = process.env.SOHO_AUTH_PROVIDER): void {
  const configured = provider?.trim().toLowerCase() || "local";
  if (configured !== "local") {
    throw new Error(`Unsupported SOHO_AUTH_PROVIDER "${provider}". Only local email/password authentication is supported.`);
  }
}
