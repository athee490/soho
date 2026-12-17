import { describe, expect, it } from "vitest";
import { allowsTenantPermission, assertScope, assertTenantPermission, evaluatePolicy, hasPermission, membershipMatchesScope, ROLE_PERMISSIONS, type AuthMembership, type PolicyContext, type RoleKey } from "./authz.js";

const modules = ["home", "books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "reports", "calendar", "files", "settings"] as const;
const actions = ["read", "create", "update", "delete", "approve", "export"] as const;
const roles = Object.keys(ROLE_PERMISSIONS) as RoleKey[];
const membership: AuthMembership = { userId: "user-1", organisationId: "org-1", workspaceId: "workspace-1", branchIds: ["branch-1"], role: "accountant", active: true, permissions: [] };
const scope = { organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-1" };

function context(permissions: readonly string[], overrides: Partial<PolicyContext> = {}): PolicyContext {
  return {
    permissions,
    organisationId: "org-1",
    workspaceId: "workspace-1",
    subjectId: "user-1",
    resourceOrganisationId: "org-1",
    resourceWorkspaceId: "workspace-1",
    ...overrides,
  };
}

describe("organisation and database-backed policy enforcement", () => {
  it("accepts only active membership in the exact organisation and workspace", () => {
    expect(membershipMatchesScope(membership, { organisationId: "org-1", workspaceId: "workspace-1" })).toBe(true);
    expect(membershipMatchesScope(membership, { organisationId: "org-2", workspaceId: "workspace-1" })).toBe(false);
    expect(membershipMatchesScope(membership, { organisationId: "org-1", workspaceId: "workspace-2" })).toBe(false);
    expect(membershipMatchesScope({ ...membership, active: false }, { organisationId: "org-1", workspaceId: "workspace-1" })).toBe(false);
  });

  it("asserts branch allowlists when a branch is requested", () => {
    expect(() => assertScope(membership, { organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-1" })).not.toThrow();
    expect(() => assertScope(membership, { organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-2" })).toThrow(/scope mismatch/i);
    expect(membershipMatchesScope({ ...membership, branchIds: [] }, { organisationId: "org-1", workspaceId: "workspace-1", branchId: "branch-1" })).toBe(false);
    expect(membershipMatchesScope({ ...membership, branchIds: [] }, { organisationId: "org-1", workspaceId: "workspace-1" })).toBe(true);
  });

  it("checks every role against every resource/action pair with default-deny semantics", () => {
    for (const role of roles) {
      const permissions = ROLE_PERMISSIONS[role];
      for (const resourceType of modules) {
        for (const action of actions) {
          const permission = `${resourceType}:${action}`;
          expect(evaluatePolicy(permission, context(permissions, { resourceType })), `${role} ${permission}`).toBe(hasPermission(permissions, permission));
        }
      }
    }
    expect(evaluatePolicy("books:read", context([]))).toBe(false);
    expect(evaluatePolicy("books:read:all", context(["books:read"]))).toBe(false);
    expect(hasPermission([], "books:read")).toBe(false);
  });

  it("keeps special permissions independent from broad module read access", () => {
    expect(hasPermission(ROLE_PERMISSIONS.accountant, "books:approve")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.viewer, "books:create")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.sales, "people:read")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.manager, "people:payroll-read")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.manager, "people:team-read")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.manager, "crm:team-read")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.manager, "books:team-read")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.employee, "people:export")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.employee, "people:payroll-read")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.accountant, "books:bank-read")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.accountant, "people:payroll-read")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.manager, "people:personal-id-read")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.admin, "settings:manage-permissions")).toBe(true);
  });

  it("denies mismatched tenant, resource, branch, owner/team, posted-state and environment contexts", () => {
    const permissions = ROLE_PERMISSIONS.accountant;
    expect(evaluatePolicy("books:update", context(permissions))).toBe(true);
    expect(evaluatePolicy("books:update", context(permissions, { resourceOrganisationId: "org-2" }))).toBe(false);
    expect(evaluatePolicy("books:update", context(permissions, { resourceWorkspaceId: "workspace-2" }))).toBe(false);
    expect(evaluatePolicy("books:update", context(permissions, { resourceType: "crm" }))).toBe(false);
    expect(evaluatePolicy("books:update", context(permissions, { allowedBranchIds: ["branch-1"], resourceBranchId: "branch-2" }))).toBe(false);
    expect(evaluatePolicy("books:update", context(permissions, { allowedBranchIds: [], resourceBranchId: "branch-1" }))).toBe(false);
    expect(evaluatePolicy("books:update", context(permissions, { ownerId: "user-2", teamMemberIds: [] }))).toBe(false);
    expect(evaluatePolicy("books:update", context(permissions, { ownerId: "user-2", teamMemberIds: ["user-1"] }))).toBe(true);
    expect(evaluatePolicy("books:update", context(permissions, { recordState: "Posted" }))).toBe(false);
    expect(evaluatePolicy("books:delete", context(permissions, { recordState: "Posted" }))).toBe(false);
    expect(evaluatePolicy("books:read", context(permissions, { requiredEnvironment: "production", environment: "test" }))).toBe(false);
    expect(evaluatePolicy("books:read", context(permissions, { resourceEnvironment: "staging", environment: "production" }))).toBe(false);
  });

  it("applies active membership and exact tenant/branch scope in route-level policy calls", () => {
    const user = { ...membership, permissions: ["books:read"] };
    expect(allowsTenantPermission(user, scope, "books:read")).toBe(true);
    expect(allowsTenantPermission(user, { ...scope, organisationId: "org-2" }, "books:read")).toBe(false);
    expect(allowsTenantPermission({ ...user, branchIds: ["branch-2"] }, scope, "books:read")).toBe(false);
    expect(allowsTenantPermission({ ...user, active: false }, scope, "books:read")).toBe(false);
    expect(() => assertTenantPermission(user, scope, "books:create")).toThrow(/permission/i);
    expect(() => assertTenantPermission({ ...user, active: false }, scope, "books:read")).toThrow(/scope/i);
  });
});
