import { describe, expect, it } from "vitest";
import { featureRoutes, resolveRoute, routePath } from "./routes";
import { preserveTenantContext } from "./router";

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

  it("preserves the active organisation, workspace, and branch across route navigation", () => {
    const current = new URL("https://soho.example/crm?org=org-1&workspace=workspace-2&branch=branch-3&tab=leads");
    const destination = preserveTenantContext(new URL("https://soho.example/books"), current);
    expect(destination.pathname).toBe("/books");
    expect(destination.searchParams.get("org")).toBe("org-1");
    expect(destination.searchParams.get("workspace")).toBe("workspace-2");
    expect(destination.searchParams.get("branch")).toBe("branch-3");
  });
});
