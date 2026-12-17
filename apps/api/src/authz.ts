export type RoleKey = "super_admin" | "admin" | "manager" | "accountant" | "sales" | "employee" | "support_agent" | "viewer";
export type ModuleKey = "home" | "books" | "crm" | "people" | "inventory" | "desk" | "projects" | "cliq" | "mail" | "reports" | "calendar" | "files" | "settings";
export type PermissionKey = `${ModuleKey}:${"read" | "create" | "update" | "delete" | "approve" | "export"}` | "people:payroll-read" | "people:payroll-create" | "people:team-read" | "people:personal-id-read" | "books:bank-read" | "books:team-read" | "crm:team-read" | "crm:secret-read" | "crm:handoff" | "crm:convert" | "settings:manage-members" | "settings:manage-domains" | "settings:manage-organisation" | "settings:manage-permissions";
export type AuthMembership = { userId: string; organisationId: string; workspaceId: string; branchIds: string[]; role: RoleKey; active: boolean; permissions: readonly string[] };
export type RequestedScope = { organisationId: string; workspaceId: string; branchId?: string | undefined };

const allModules: ModuleKey[] = ["home", "books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "reports", "calendar", "files", "settings"];
const read = (...modules: ModuleKey[]): string[] => modules.map(module => `${module}:read`);
/** Reference matrix used by seed-contract tests only. Runtime checks load effective permissions from PostgreSQL. */
export const ROLE_PERMISSIONS: Record<RoleKey, readonly string[]> = {
  super_admin: ["*"],
  admin: ["*"],
  manager: [...read(...allModules), "people:approve", "people:update", "people:export", "people:payroll-read", "people:payroll-create", "people:team-read", "books:team-read", "crm:team-read", "crm:export", "desk:update", "projects:update", "crm:update", "crm:handoff", "crm:convert", "inventory:update", "inventory:create"],
  accountant: [...read("home", "books", "inventory", "reports", "files"), "books:create", "books:update", "books:approve", "books:export", "books:bank-read", "inventory:read"],
  sales: [...read("home", "crm", "books", "projects", "cliq", "mail", "calendar", "files"), "crm:create", "crm:update", "crm:handoff", "crm:convert", "books:read"],
  employee: [...read("home", "people", "projects", "cliq", "mail", "calendar", "files"), "people:create", "people:export", "projects:update"],
  support_agent: [...read("home", "crm", "desk", "cliq", "mail", "calendar", "files"), "desk:create", "desk:update"],
  viewer: read(...allModules),
};

export function hasPermission(permissions: readonly string[], required: string): boolean {
  return permissions.includes("*") || permissions.includes(required);
}

export function membershipMatchesScope(membership: AuthMembership, scope: RequestedScope): boolean {
  if (!membership.active || !scope.organisationId || !scope.workspaceId) return false;
  if (membership.organisationId !== scope.organisationId || membership.workspaceId !== scope.workspaceId) return false;
  if (scope.branchId && membership.branchIds.length > 0 && !membership.branchIds.includes(scope.branchId)) return false;
  return true;
}

export function assertScope(membership: AuthMembership, scope: RequestedScope): void {
  if (!membershipMatchesScope(membership, scope)) throw authorizationError("Organisation or workspace scope mismatch.", "FORBIDDEN_SCOPE");
}

export function assertPermission(permissions: readonly string[], permission: string): void {
  if (!hasPermission(permissions, permission)) throw authorizationError("You do not have permission to perform this action.", "FORBIDDEN_PERMISSION");
}

export type PolicyContext = {
  permissions: readonly string[];
  organisationId: string;
  workspaceId: string;
  subjectId: string;
  resourceOrganisationId: string;
  resourceWorkspaceId: string;
  resourceType?: string | undefined;
  resourceBranchId?: string | null | undefined;
  allowedBranchIds?: readonly string[] | undefined;
  ownerId?: string | undefined;
  teamMemberIds?: readonly string[] | undefined;
  recordState?: string | undefined;
  environment?: string | undefined;
  requiredEnvironment?: string | undefined;
  resourceEnvironment?: string | undefined;
};

export function evaluatePolicy(permission: string, context: PolicyContext): boolean {
  const [resource, action, ...extra] = permission.split(":");
  if (!resource || !action || extra.length > 0) return false;
  if (context.resourceType && context.resourceType !== resource) return false;
  if (context.organisationId !== context.resourceOrganisationId || context.workspaceId !== context.resourceWorkspaceId) return false;
  if (context.resourceBranchId && context.allowedBranchIds?.length && !context.allowedBranchIds.includes(context.resourceBranchId)) return false;
  if (context.ownerId && context.ownerId !== context.subjectId) {
    const inTeam = context.teamMemberIds?.includes(context.subjectId) ?? false;
    if (!inTeam && !hasPermission(context.permissions, `${permission}:all`)) return false;
  }
  if (context.recordState === "Posted" && ["update", "delete"].includes(action)) return false;
  if (context.requiredEnvironment && context.environment !== context.requiredEnvironment) return false;
  if (context.resourceEnvironment && context.environment && context.resourceEnvironment !== context.environment) return false;
  return hasPermission(context.permissions, permission);
}

export function allowsTenantPermission(membership: AuthMembership, scope: RequestedScope, permission: string, resource: Partial<Pick<PolicyContext, "resourceType" | "resourceBranchId" | "ownerId" | "teamMemberIds" | "recordState" | "requiredEnvironment" | "resourceEnvironment">> = {}): boolean {
  if (!membershipMatchesScope(membership, scope)) return false;
  return evaluatePolicy(permission, {
    permissions: membership.permissions,
    organisationId: membership.organisationId,
    workspaceId: membership.workspaceId,
    subjectId: membership.userId,
    resourceOrganisationId: scope.organisationId,
    resourceWorkspaceId: scope.workspaceId,
    resourceType: permission.split(":")[0] ?? "",
    resourceBranchId: scope.branchId,
    allowedBranchIds: membership.branchIds,
    environment: process.env.NODE_ENV ?? "production",
    ...resource,
  });
}

export function assertTenantPermission(membership: AuthMembership, scope: RequestedScope, permission: string, resource: Partial<Pick<PolicyContext, "resourceType" | "resourceBranchId" | "ownerId" | "teamMemberIds" | "recordState" | "requiredEnvironment" | "resourceEnvironment">> = {}): void {
  if (!membershipMatchesScope(membership, scope)) throw authorizationError("Organisation, workspace, branch, or membership status does not match the requested scope.", "FORBIDDEN_SCOPE");
  if (!allowsTenantPermission(membership, scope, permission, resource)) throw authorizationError("You do not have permission to perform this action.", "FORBIDDEN_PERMISSION");
}

function authorizationError(message: string, code: string): Error & { statusCode: number; code: string } {
  return Object.assign(new Error(message), { statusCode: 403, code });
}
