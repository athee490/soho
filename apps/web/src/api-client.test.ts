import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./api-client";

describe("production API response handling", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("surfaces a backend outage instead of returning an empty payload", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "API maintenance window" } }), { status: 503, headers: { "content-type": "application/json" } })));
    await expect(apiClient.me()).rejects.toThrow("API maintenance window");
  });

  it("rejects an HTML SPA fallback as an invalid API response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<!doctype html><html><body>Soho</body></html>", { status: 200, headers: { "content-type": "text/html" } })));
    await expect(apiClient.me()).rejects.toThrow("The API returned an invalid JSON response.");
  });

  it("rejects a successful JSON response that is not an authentication session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } })));
    await expect(apiClient.me()).rejects.toThrow("The API returned an invalid authentication session.");
  });
});
