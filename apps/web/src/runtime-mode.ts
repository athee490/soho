declare const __SOHO_DEMO_ENABLED__: boolean;

export const DEMO_MODE_ENABLED = __SOHO_DEMO_ENABLED__;
export const AUTH_MODE = DEMO_MODE_ENABLED ? "demo" : "server";
export const SERVER_MODE = !DEMO_MODE_ENABLED;
export const IS_PRODUCTION_BUILD = import.meta.env.PROD;

/**
 * Production must never fall back to browser-stored synthetic records. Vite
 * rejects non-server builds and previews; this assertion guards the bundle too.
 */
export function assertProductionAuthMode(): void {
  if (IS_PRODUCTION_BUILD && DEMO_MODE_ENABLED) {
    throw new Error("Soho production builds require VITE_AUTH_MODE=server.");
  }
}
