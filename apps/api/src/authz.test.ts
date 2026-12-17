import { describe, expect, it } from "vitest";
import { assertPermission, assertScope, evaluatePolicy, membershipMatchesScope, ROLE_PERMISSIONS, type AuthMembership } from "./authz.js";

const membership: AuthMembership = { userId: "user-1", organisationId: "org-1", workspaceId: "workspace-1", branchIds: ["branch-1"], role: "accountant", active: true };

describe("organisation and permission enforcement", () => {
  it("accepts only active membership in the exact organisation and workspace", () => {
    expect(membershipMatchesScope(membership, { organisationId: "org-1", workspaceId: "workspace-1" })).toBe(true);
    expect(membershipMatchesScope(membership, { organisationId: "org-2", workspaceId: "workspace-1" })).toBe(false);
    expect(membershipMatchesScope(membership, { organisationId: "org-1", workspaceId: "workspace-2" })).toBe(false);
    expect(membershipMatchesScope({ ...membership, active: false }, { organisationId: "org-1", workspaceId: "workspace-1" })).toBe(false);
  });
  it("asserts branch allowlists when a branch is requested", () => {
    expect(() => assertScope(membership, { organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-1" })).not.toThrow();
    expect(() => assertScope(membership, { organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-2" })).toThrow(/scope mismatch/i);
  });
  it("does not inherit write access from read access", () => {
    expect(() => assertPermission(ROLE_PERMISSIONS.viewer, "books:read")).not.toThrow();
    expect(() => assertPermission(ROLE_PERMISSIONS.viewer, "books:create")).toThrow(/permission/i);
    expect(() => assertPermission(ROLE_PERMISSIONS.accountant, "books:approve")).not.toThrow();
    expect(() => assertPermission(ROLE_PERMISSIONS.sales, "people:read")).toThrow(/permission/i);
  });
  it("denies policy evaluation across tenants, branches, owners, and posted records", () => {
    const base = { permissions: ROLE_PERMISSIONS.accountant, organisationId: "org-1", workspaceId: "workspace-1", resourceOrganisationId: "org-1", resourceWorkspaceId: "workspace-1", allowedBranchIds: ["branch-1"], resourceBranchId: "branch-1" };
    expect(evaluatePolicy("books:update", base)).toBe(true);
    expect(evaluatePolicy("books:update", { ...base, resourceOrganisationId: "org-2" })).toBe(false);
    expect(evaluatePolicy("books:update", { ...base, resourceBranchId: "branch-2" })).toBe(false);
    expect(evaluatePolicy("books:update", { ...base, ownerId: "user-2", subjectId: "user-1" })).toBe(false);
    expect(evaluatePolicy("books:update", { ...base, recordState: "Posted" })).toBe(false);
  });
});
