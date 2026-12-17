import { describe, expect, it } from "vitest";
import { featureRoutes, resolveRoute, routePath } from "./routes";

describe("Soho feature route table", () => {
  it("provides a unique explicit path for each feature", () => {
    expect(featureRoutes).toHaveLength(13);
    expect(new Set(featureRoutes.map(route => route.path)).size).toBe(featureRoutes.length);
    for (const route of featureRoutes) {
      expect(resolveRoute(route.path)?.id).toBe(route.id);
      expect(routePath(route.id)).toBe(route.path);
    }
  });

  it("maps the root to Home and tolerates a trailing slash", () => {
    expect(resolveRoute("/")?.id).toBe("home");
    expect(resolveRoute("/books/")?.id).toBe("books");
  });

  it("does not match unknown or partial feature paths", () => {
    expect(resolveRoute("/not-a-module")).toBeUndefined();
    expect(resolveRoute("/book")).toBeUndefined();
    expect(resolveRoute("/books/invoices/123")).toBeUndefined();
  });
});
