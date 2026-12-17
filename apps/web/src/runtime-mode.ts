export const AUTH_MODE = import.meta.env.VITE_AUTH_MODE ?? "server";
export const SERVER_MODE = AUTH_MODE === "server";
export const IS_PRODUCTION_BUILD = import.meta.env.PROD;

/**
 * Production must never fall back to browser-stored synthetic records. The Vite
 * config rejects an invalid production build; this runtime assertion protects
 * deployments that copy a prebuilt bundle into a different host.
 */
export function assertProductionAuthMode(): void {
  if (IS_PRODUCTION_BUILD && !SERVER_MODE) {
    throw new Error("Soho production builds require VITE_AUTH_MODE=server.");
  }
}
