import { describe, expect, it, vi } from "vitest";
import { createFixedWindowLimiter } from "./rate-limit.js";

function harness(ip: string) {
  const headers: Record<string, string> = {};
  const response = { setHeader: (name: string, value: string) => { headers[name] = value; }, status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  const request = { ip, socket: { remoteAddress: ip } };
  return { request, response, next, headers };
}

describe("login rate limit", () => {
  it("limits one remote identity and emits retry headers", () => {
    let time = 1000;
    const limit = createFixedWindowLimiter(2, 5000, () => time);
    limit(harness("client-a").request as never, harness("client-a").response as never, vi.fn());
    const second = harness("client-a"); limit(second.request as never, second.response as never, second.next);
    const third = harness("client-a"); limit(third.request as never, third.response as never, third.next);
    expect(third.response.status).toHaveBeenCalledWith(429);
    expect(third.headers["Retry-After"]).toBe("5");
    time += 5001;
    const reset = harness("client-a"); limit(reset.request as never, reset.response as never, reset.next);
    expect(reset.next).toHaveBeenCalledOnce();
  });
  it("keeps separate client windows independent", () => {
    const limit = createFixedWindowLimiter(1, 5000, () => 1000);
    const first = harness("client-a"); limit(first.request as never, first.response as never, first.next);
    const other = harness("client-b"); limit(other.request as never, other.response as never, other.next);
    expect(other.next).toHaveBeenCalledOnce();
  });
});
