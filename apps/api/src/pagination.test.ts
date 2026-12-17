import { describe, expect, it } from "vitest";
import { makeCursor, parseCursor } from "./pagination.js";

describe("stable API cursors", () => {
  it("round-trips an ISO timestamp and UUID", () => {
    const id = "d7db591a-b604-4d77-a997-4ec2a3d7e1ca";
    const cursor = makeCursor("2026-12-17T07:00:00.000Z", id);
    expect(parseCursor(cursor)).toEqual({ updatedAt: "2026-12-17T07:00:00.000Z", id });
  });

  it("rejects arbitrary values instead of accepting SQL fragments", () => {
    expect(() => parseCursor("updated_at DESC; DROP TABLE users|d7db591a-b604-4d77-a997-4ec2a3d7e1ca")).toThrow();
  });
});
