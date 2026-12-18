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

  it("sends validated organisation, workspace, and branch scope headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [], nextCursor: null, limit: 100 }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await apiClient.list("books", { organisationId: "11111111-1111-4111-8111-111111111111", workspaceId: "22222222-2222-4222-8222-222222222222", branchId: "33333333-3333-4333-8333-333333333333" });
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-Organisation-Id")).toBe("11111111-1111-4111-8111-111111111111");
    expect(headers.get("X-Workspace-Id")).toBe("22222222-2222-4222-8222-222222222222");
    expect(headers.get("X-Branch-Id")).toBe("33333333-3333-4333-8333-333333333333");
  });

  it("rejects malformed scope identifiers without issuing a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(apiClient.list("books", { organisationId: "not-a-uuid", workspaceId: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow("Invalid organisation, workspace, or branch scope identifier.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
