import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import { authenticate, clearSessionCookies, requireAuth, requireTenant, verifyAccountPassword } from "./auth.js";
import { assertTenantPermission, hasPermission, type RoleKey } from "./authz.js";
import { withTenant } from "./db.js";
import { createFixedWindowLimiter } from "./rate-limit.js";
import { issueInvitationToken } from "./invitations.js";
import { canonicalHostname } from "./deployment-domain.js";

const roleSchema = z.enum(["admin", "manager", "accountant", "sales", "employee", "support_agent", "viewer"]);
const reauthFields = { currentPassword: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional() };
const actionLimiter = createFixedWindowLimiter(5, 900_000, Date.now, request => `${request.auth?.userId ?? "unknown"}:${request.ip || request.socket.remoteAddress || "unknown"}`);

type MemberRow = { user_id: string; email: string; name: string; role: RoleKey; branch_ids: string[]; active: boolean; last_login: Date | null; active_sessions: number | string };

export function registerMemberAdminRoutes(app: Express): void {
  app.get("/api/v1/admin/members", authenticate, requireTenant, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const input = z.object({ q: z.string().trim().max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }).parse(request.query);
      const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<MemberRow>("SELECT * FROM public.soho_admin_list_members($1,$2,$3) LIMIT $4", [tenant.scope.organisationId, tenant.scope.workspaceId, input.q ?? null, input.limit])).rows);
      response.json({ data: rows.map(memberSummary) });
    } catch (error) { next(error); }
  });

  app.get("/api/v1/admin/member-scopes", authenticate, requireTenant, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ workspace_id: string; workspace_name: string; branch_id: string | null; branch_name: string | null }>("SELECT * FROM public.soho_admin_org_structure($1)", [tenant.scope.organisationId])).rows);
      const visible = hasPermission(tenant.membership.permissions, "settings:manage-organisation") ? rows : rows.filter(row => row.workspace_id === tenant.scope.workspaceId);
      const workspaces = new Map<string, { id: string; name: string; branches: { id: string; name: string }[] }>();
      for (const row of visible) {
        const item = workspaces.get(row.workspace_id) ?? { id: row.workspace_id, name: row.workspace_name, branches: [] };
        if (row.branch_id && row.branch_name) item.branches.push({ id: row.branch_id, name: row.branch_name });
        workspaces.set(row.workspace_id, item);
      }
      response.json({ data: [...workspaces.values()] });
    } catch (error) { next(error); }
  });

  app.get("/api/v1/admin/scope-assignments", authenticate, requireTenant, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ id: string; name: string; description: string; assignments: unknown; active: boolean }>("SELECT * FROM public.soho_admin_list_scope_assignments($1,$2)", [tenant.scope.organisationId, tenant.scope.workspaceId])).rows);
      response.json({ data: rows.map(scopeAssignmentSummary) });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/admin/scope-assignments", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope); assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-organisation");
      const input = z.object({ ...reauthFields, name: z.string().trim().min(2).max(100), description: z.string().trim().max(500).default(""), assignments: z.array(z.object({ workspaceId: z.string().uuid(), branchIds: z.array(z.string().uuid()).max(50) }).strict()).min(1).max(50) }).parse(request.body);
      const workspaceIds = input.assignments.map(item => item.workspaceId);
      if (new Set(workspaceIds).size !== workspaceIds.length) throw Object.assign(new Error("A workspace can appear only once in a scope assignment."), { statusCode: 400, code: "DUPLICATE_SCOPE_WORKSPACE" });
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      let id: string | undefined;
      try {
        id = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ id: string | null }>("SELECT public.soho_admin_create_scope_assignment($1,$2,$3,$4,$5::jsonb,$6) AS id", [tenant.scope.organisationId, user.userId, input.name, input.description, JSON.stringify(input.assignments), request.requestId ?? null])).rows[0]?.id ?? undefined);
      } catch (error) {
        if ((error as { code?: string }).code === "23505") throw Object.assign(new Error("A scope assignment with this name already exists."), { statusCode: 409, code: "DUPLICATE_SCOPE_ASSIGNMENT" });
        throw error;
      }
      if (!id) throw Object.assign(new Error("Scope assignment targets are outside the caller's workspace or branch scope."), { statusCode: 403, code: "SCOPE_ASSIGNMENT_DENIED" });
      const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ id: string; name: string; description: string; assignments: unknown; active: boolean }>("SELECT * FROM public.soho_admin_list_scope_assignments($1,$2)", [tenant.scope.organisationId, tenant.scope.workspaceId])).rows);
      const created = rows.map(scopeAssignmentSummary).find(item => item.id === id);
      if (!created) throw new Error("The created scope assignment could not be reloaded.");
      response.status(201).json({ data: created });
    } catch (error) { next(error); }
  });

  app.delete("/api/v1/admin/scope-assignments/:id", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope); assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-organisation");
      const id = z.string().uuid().parse(request.params.id); const input = z.object(reauthFields).parse(request.body); const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const removed = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ soho_admin_delete_scope_assignment: boolean }>("SELECT public.soho_admin_delete_scope_assignment($1,$2,$3,$4)", [tenant.scope.organisationId, user.userId, id, request.requestId ?? null])).rows[0]?.soho_admin_delete_scope_assignment);
      if (!removed) throw Object.assign(new Error("Scope assignment was not found or is outside your workspace."), { statusCode: 404, code: "SCOPE_ASSIGNMENT_NOT_FOUND" });
      response.json({ success: true });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/admin/members/:userId/scope-assignments/:id/apply", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope); assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-organisation");
      const userId = z.string().uuid().parse(request.params.userId); const id = z.string().uuid().parse(request.params.id);
      const input = z.object({ ...reauthFields, role: roleSchema }).parse(request.body); const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
        const listed = await client.query<{ id: string; assignments: unknown }>("SELECT * FROM public.soho_admin_list_scope_assignments($1,$2)", [tenant.scope.organisationId, tenant.scope.workspaceId]);
        const selected = listed.rows.find(row => row.id === id);
        if (!selected) return undefined;
        const applied = (await client.query<{ soho_admin_apply_scope_assignment: boolean }>("SELECT public.soho_admin_apply_scope_assignment($1,$2,$3,$4,$5,$6)", [tenant.scope.organisationId, user.userId, userId, id, input.role, request.requestId ?? null])).rows[0]?.soho_admin_apply_scope_assignment;
        return applied ? selected.assignments : undefined;
      });
      if (!result || !Array.isArray(result)) throw Object.assign(new Error("Scope assignment could not be applied to this member."), { statusCode: 403, code: "SCOPE_ASSIGNMENT_APPLY_DENIED" });
      response.json({ success: true, updatedWorkspaces: result.map((item: { workspaceId?: string }) => item.workspaceId).filter((workspaceId): workspaceId is string => Boolean(workspaceId)) });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/admin/access/preview", authenticate, requireTenant, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const input = z.object({ role: z.enum(["super_admin","admin","manager","accountant","sales","employee","support_agent","viewer"]), workspaceId: z.string().uuid(), branchId: z.string().uuid().optional() }).strict().parse(request.body);
      if (tenant.membership.role === "admin" && (input.workspaceId !== tenant.scope.workspaceId || (input.branchId && !tenant.membership.branchIds.includes(input.branchId)))) throw Object.assign(new Error("Preview scope must remain within your assigned workspace and branches."), { statusCode: 403, code: "PREVIEW_SCOPE_DENIED" });
      const available = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ workspace_id: string; branch_id: string | null }>("SELECT * FROM public.soho_admin_org_structure($1)", [tenant.scope.organisationId])).rows);
      if (!available.some(item => item.workspace_id === input.workspaceId) || (input.branchId && !available.some(item => item.workspace_id === input.workspaceId && item.branch_id === input.branchId))) throw Object.assign(new Error("Preview scope is not available to this administrator."), { statusCode: 403, code: "PREVIEW_SCOPE_DENIED" });
      const permissions = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ permissions: string[] }>("SELECT public.soho_admin_preview_role($1,$2,$3,$4,$5) AS permissions", [tenant.scope.organisationId, tenant.membership.userId, input.workspaceId, input.branchId ?? null, input.role])).rows[0]?.permissions ?? []);
      response.setHeader("Cache-Control", "no-store, private");
      response.json({ data: { role: input.role, workspaceId: input.workspaceId, branchId: input.branchId ?? null, permissions, modules: [...new Set(permissions.map(permission => permission.split(":")[0]).filter(Boolean))].sort(), previewOnly: true, sessionChanged: false } });
    } catch (error) { next(error); }
  });

  app.get("/api/v1/admin/members/:userId", authenticate, requireTenant, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const userId = z.string().uuid().parse(request.params.userId);
      const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query("SELECT * FROM public.soho_admin_get_member($1,$2,$3)", [tenant.scope.organisationId, tenant.scope.workspaceId, userId])).rows[0]);
      if (!row) throw Object.assign(new Error("Member was not found in this workspace."), { statusCode: 404, code: "MEMBER_NOT_FOUND" });
      const memberships = Array.isArray(row.memberships) ? row.memberships : [];
      const canManageOrganisation = hasPermission(tenant.membership.permissions, "settings:manage-organisation");
      const visibleMemberships = canManageOrganisation ? memberships : memberships.filter((item: { workspaceId?: string }) => item.workspaceId === tenant.scope.workspaceId);
      const sessions = canManageOrganisation && Array.isArray(row.sessions) ? row.sessions : [];
      response.json({ data: { userId: row.user_id, email: row.email, name: row.name, accountActive: row.user_active, isOwner: row.is_owner, lastLogin: row.last_login, memberships: visibleMemberships, sessions } });
    } catch (error) { next(error); }
  });

  app.get("/api/v1/admin/invitations", authenticate, requireTenant, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query("SELECT * FROM public.soho_admin_list_invitations($1,$2)", [tenant.scope.organisationId, tenant.scope.workspaceId])).rows);
      response.json({ data: rows.map(row => ({ id: row.id, email: row.email, role: row.role, branchIds: row.branch_ids, expiresAt: row.expires_at, uses: row.uses, maxUses: row.max_uses, revokedAt: row.revoked_at, createdAt: row.created_at, status: row.revoked_at ? "revoked" : Number(row.uses) >= Number(row.max_uses) ? "claimed" : new Date(row.expires_at).getTime() <= Date.now() ? "expired" : "pending" })) });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/invitations", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const input = z.object({ ...reauthFields, email: z.string().email().max(320).optional(), role: roleSchema, branchIds: z.array(z.string().uuid()).max(50).default([]), expiresInHours: z.number().int().min(1).max(720).default(72), maxUses: z.literal(1).default(1) }).parse(request.body);
      assertAssignableBranches(tenant, input.branchIds);
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const issued = issueInvitationToken();
      const shortUrl = invitationShortUrl(request, issued.token, tenant.scope.organisationId);
      const expiry = new Date(Date.now() + input.expiresInHours * 3_600_000);
      const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query("SELECT * FROM public.soho_admin_create_invitation($1,$2,$3,$4,$5,$6,$7::uuid[],$8,$9)", [tenant.scope.organisationId, tenant.scope.workspaceId, user.userId, input.email?.toLowerCase() ?? null, issued.digest, input.role, input.branchIds, expiry, request.requestId ?? null])).rows[0]);
      if (!row) throw Object.assign(new Error("Invitation scope or role was not permitted."), { statusCode: 403, code: "FORBIDDEN_INVITATION" });
      response.setHeader("Cache-Control", "no-store, private");
      response.status(201).json({ data: { id: row.id, email: input.email?.toLowerCase() ?? null, role: input.role, branchIds: input.branchIds, expiresAt: row.expires_at, token: issued.token, claimPath: "/invite/claim", shortUrl }, warning: "This one-use local invitation link is a bearer credential. Share it privately; no email is sent. The token is shown once." });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/admin/invitations/:id/resend", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const id = z.string().uuid().parse(request.params.id);
      const input = z.object({ ...reauthFields, expiresInHours: z.number().int().min(1).max(720).default(72) }).parse(request.body);
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const issued = issueInvitationToken(); const shortUrl = invitationShortUrl(request, issued.token, tenant.scope.organisationId); const expiry = new Date(Date.now() + input.expiresInHours * 3_600_000);
      const renewed = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ soho_admin_resend_invitation: boolean }>("SELECT public.soho_admin_resend_invitation($1,$2,$3,$4,$5,$6,$7)", [tenant.scope.organisationId, tenant.scope.workspaceId, user.userId, id, issued.digest, expiry, request.requestId ?? null])).rows[0]?.soho_admin_resend_invitation);
      if (!renewed) throw Object.assign(new Error("Invitation was not found, revoked, or already claimed."), { statusCode: 409, code: "INVITATION_NOT_RENEWABLE" });
      response.setHeader("Cache-Control", "no-store, private");
      response.json({ data: { id, token: issued.token, claimPath: "/invite/claim", shortUrl, expiresAt: expiry }, warning: "The prior bearer token has been invalidated. This replacement is shown once; no email is sent." });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/invitations/:id/revoke", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const id = z.string().uuid().parse(request.params.id); const input = z.object(reauthFields).parse(request.body);
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const revoked = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ soho_admin_revoke_invitation: boolean }>("SELECT public.soho_admin_revoke_invitation($1,$2,$3,$4,$5)", [tenant.scope.organisationId, tenant.scope.workspaceId, user.userId, id, request.requestId ?? null])).rows[0]?.soho_admin_revoke_invitation);
      if (!revoked) throw Object.assign(new Error("Invitation was not found, already revoked, or already claimed."), { statusCode: 404, code: "INVITATION_NOT_FOUND" });
      response.json({ success: true });
    } catch (error) { next(error); }
  });

  app.patch("/api/v1/admin/members/:userId", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const userId = z.string().uuid().parse(request.params.userId);
      const input = z.object({ ...reauthFields, role: roleSchema.optional(), branchIds: z.array(z.string().uuid()).max(50).optional(), active: z.boolean().optional() }).refine(value => value.role !== undefined || value.branchIds !== undefined || value.active !== undefined).parse(request.body);
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
        const existing = (await client.query<MemberRow>("SELECT * FROM public.soho_admin_list_members($1,$2,NULL) WHERE user_id=$3", [tenant.scope.organisationId, tenant.scope.workspaceId, userId])).rows[0];
        if (!existing) return undefined;
        const role = input.role ?? existing.role; const branchIds = input.branchIds ?? existing.branch_ids; const active = input.active ?? existing.active;
        assertAssignableBranches(tenant, branchIds);
        return (await client.query("SELECT * FROM public.soho_admin_set_membership($1,$2,$3,$4,$5,$6::uuid[],$7,$8)", [tenant.scope.organisationId, tenant.scope.workspaceId, user.userId, userId, role, branchIds, active, request.requestId ?? null])).rows[0];
      });
      if (!result) throw Object.assign(new Error("Member change was not permitted or the member is not in this workspace."), { statusCode: 403, code: "MEMBER_CHANGE_DENIED" });
      response.json({ data: { userId, role: result.role, branchIds: result.branch_ids, active: result.active } });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/admin/members/:userId/workspaces", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const userId = z.string().uuid().parse(request.params.userId);
      const input = z.object({ ...reauthFields, workspaceId: z.string().uuid(), role: roleSchema, branchIds: z.array(z.string().uuid()).max(50).default([]) }).parse(request.body);
      if (tenant.membership.role !== "super_admin" && input.workspaceId !== tenant.scope.workspaceId) throw Object.assign(new Error("Only the organisation owner can assign access in another workspace."), { statusCode: 403, code: "FORBIDDEN_WORKSPACE" });
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const assigned = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ soho_admin_assign_workspace: boolean }>("SELECT public.soho_admin_assign_workspace($1,$2,$3,$4,$5,$6::uuid[],$7)", [tenant.scope.organisationId, input.workspaceId, user.userId, userId, input.role, input.branchIds, request.requestId ?? null])).rows[0]?.soho_admin_assign_workspace);
      if (!assigned) throw Object.assign(new Error("Workspace assignment or branch scope was not permitted."), { statusCode: 403, code: "WORKSPACE_ASSIGNMENT_DENIED" });
      response.status(201).json({ success: true });
    } catch (error) { next(error); }
  });

  app.delete("/api/v1/admin/members/:userId", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const userId = z.string().uuid().parse(request.params.userId); const input = z.object(reauthFields).parse(request.body);
      const user = requireAuth(request); await reauthenticate(user, input.currentPassword, input.otp);
      const removed = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ soho_admin_remove_membership: boolean }>("SELECT public.soho_admin_remove_membership($1,$2,$3,$4,$5)", [tenant.scope.organisationId, tenant.scope.workspaceId, user.userId, userId, request.requestId ?? null])).rows[0]?.soho_admin_remove_membership);
      if (!removed) throw Object.assign(new Error("Member removal is not permitted, or the member is not removable from this workspace."), { statusCode: 409, code: "MEMBER_REMOVE_DENIED" });
      response.json({ success: true, message: "Workspace membership removed; the user account and other-tenant memberships are unchanged." });
    } catch (error) { next(error); }
  });

  app.post("/api/v1/admin/members/:userId/transfer-owner", authenticate, requireTenant, actionLimiter, async (request, response, next) => {
    try {
      const tenant = request.tenant!; assertMemberAdmin(tenant.membership, tenant.scope);
      const userId = z.string().uuid().parse(request.params.userId); const input = z.object(reauthFields).parse(request.body);
      const user = requireAuth(request); assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-organisation");
      await reauthenticate(user, input.currentPassword, input.otp);
      const transferred = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ soho_admin_transfer_owner: boolean }>("SELECT public.soho_admin_transfer_owner($1,$2,$3,$4,$5)", [tenant.scope.organisationId, tenant.scope.workspaceId, user.userId, userId, request.requestId ?? null])).rows[0]?.soho_admin_transfer_owner);
      if (!transferred) throw Object.assign(new Error("Owner transfer requires the current owner and an active member of this workspace."), { statusCode: 409, code: "OWNER_TRANSFER_DENIED" });
      clearSessionCookies(response);
      response.json({ success: true, message: "Ownership transferred. Sessions for both owners were revoked; sign in again." });
    } catch (error) { next(error); }
  });
}

function memberSummary(row: MemberRow) {
  return { userId: row.user_id, email: row.email, name: row.name, role: row.role, branchIds: row.branch_ids, active: row.active, lastLogin: row.last_login, activeSessions: Number(row.active_sessions ?? 0) };
}

function scopeAssignmentSummary(row: { id: string; name: string; description: string; assignments: unknown; active: boolean }) {
  const assignments = Array.isArray(row.assignments) ? row.assignments.map(value => {
    const item = value as { workspaceId?: unknown; workspaceName?: unknown; branchIds?: unknown };
    return { workspaceId: String(item.workspaceId ?? ""), workspaceName: String(item.workspaceName ?? ""), branchIds: Array.isArray(item.branchIds) ? item.branchIds.map(String) : [] };
  }) : [];
  return { id: row.id, name: row.name, description: row.description, assignments, active: row.active };
}

function assertMemberAdmin(membership: NonNullable<Request["tenant"]>["membership"], scope: NonNullable<Request["tenant"]>["scope"]): void {
  assertTenantPermission(membership, scope, "settings:manage-members");
}

function assertAssignableBranches(tenant: NonNullable<Request["tenant"]>, branchIds: string[]): void {
  if (tenant.membership.role === "super_admin") return;
  const allowed = tenant.membership.branchIds;
  if (branchIds.some(id => !allowed.includes(id))) throw Object.assign(new Error("Assigned branches must remain within your branch scope."), { statusCode: 403, code: "FORBIDDEN_BRANCH" });
}

function invitationShortUrl(request: Request, token: string, organisationId: string): string {
  const hostname = request.deployment?.hostname;
  if (!hostname || request.deployment?.organisationId !== organisationId) {
    throw Object.assign(new Error("A validated deployment domain is required to issue an invitation link."), { statusCode: 503, code: "INVITATION_DOMAIN_UNAVAILABLE" });
  }
  let canonical: string;
  try { canonical = canonicalHostname(hostname); }
  catch { throw Object.assign(new Error("The validated deployment domain is invalid."), { statusCode: 503, code: "INVITATION_DOMAIN_UNAVAILABLE" }); }
  const url = new URL("/invite/claim", `https://${canonical}`);
  // Fragment credentials are not sent in HTTP requests or server access logs.
  url.hash = `token=${token}`;
  return url.toString();
}

async function reauthenticate(user: ReturnType<typeof requireAuth>, password: string, otp?: string): Promise<void> {
  if (!await verifyAccountPassword(user.userId, user.email, password, otp)) throw Object.assign(new Error("Current password and authenticator code are required for this security-sensitive action."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" });
}
