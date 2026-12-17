import { describe, expect, it } from "vitest";
import { scopeFor } from "./server-workflows";

const membership = { organisationId: "org-1", workspaceId: "workspace-1", branchIds: ["branch-a", "branch-b"] };

describe("branch-aware workspace scopes", () => {
  it("preserves the existing first-assigned-branch default", () => {
    expect(scopeFor(membership)).toEqual({ organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-a" });
  });

  it("uses a specifically selected permitted branch", () => {
    expect(scopeFor(membership, "branch-b")).toEqual({ organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-b" });
  });

  it("omits branch scope only when workspace-wide access is explicitly selected", () => {
    expect(scopeFor(membership, null)).toEqual({ organisationId: "org-1", workspaceId: "workspace-1" });
  });
});
