import type { DemoState, ModuleKey, RoleKey } from "@soho/contracts";

export type Membership = { organisationId: string; organisationName: string; workspaceId: string; workspaceName: string; role: RoleKey; branchIds: string[]; branches?: { id: string; name: string }[] };
export type ApiUser = { id: string; email: string; name: string };
export type SessionInfo = { user: ApiUser; memberships: Membership[]; mfaEnabled: boolean; mfaRequired: boolean; mfaRequiredRoles?: string[]; securityNotice?: string | null };
export type SecuritySessionInfo = { sessionId: string; deviceLabel: string; userAgent: string | null; ipCoarse: string | null; createdAt: string; lastSeenAt: string; expiresAt: string; idleExpiresAt: string; revokedAt: string | null; active: boolean; current: boolean };
export type SecurityEventInfo = { id: string; eventType: string; occurredAt: string; userAgent: string | null; ipCoarse: string | null };
export type ApiTokenInfo = { id: string; name: string; tokenPrefix: string; createdAt: string; expiresAt: string; lastUsedAt: string | null; active: boolean };
export type ApiScope = { organisationId: string; workspaceId: string; branchId?: string };
export type ApiRecord = { id: string; module: ModuleKey; entity: string; recordKey?: string | null; data: Record<string, unknown>; version: number; createdAt: string; updatedAt: string; branchId?: string | null };
export type CursorPage<T> = { data: T[]; nextCursor: string | null; limit: number };
export type AuditEvent = { id: string; actorUserId: string | null; action: string; module: string; entity: string; recordId: string | null; summary: string; occurredAt: string };
export type AuditFilters = { q?: string; action?: string; module?: string; entity?: string; cursor?: string };
export type MemberSummary = { userId: string; email: string; name: string; role: RoleKey; branchIds: string[]; active: boolean; lastLogin: string | null; activeSessions: number };
export type MemberDetail = { userId: string; email: string; name: string; accountActive: boolean; isOwner: boolean; lastLogin: string | null; memberships: { workspaceId: string; workspaceName: string; role: RoleKey; branchIds: string[]; active: boolean }[]; sessions: { deviceLabel: string | null; createdAt: string; lastSeenAt: string; expiresAt: string; active: boolean }[] };
export type WorkspaceScope = { id: string; name: string; branches: { id: string; name: string }[] };
export type MemberInvitation = { id: string; email: string | null; role: RoleKey; branchIds: string[]; expiresAt: string; uses: number; maxUses: number; revokedAt: string | null; createdAt: string; status: "revoked" | "claimed" | "expired" | "pending" };
export type Reauthentication = { currentPassword: string; otp?: string };
export type InvitationIssue = { data: { id: string; email: string | null; role: RoleKey; branchIds: string[]; expiresAt: string; token: string; claimPath: string; shortUrl: string }; warning: string };
export type ScopeAssignment = { id: string; name: string; description: string; assignments: { workspaceId: string; workspaceName: string; branchIds: string[] }[]; active: boolean };
export type RoleAccessPreview = { role: RoleKey; workspaceId: string; branchId: string | null; permissions: string[]; modules: string[]; previewOnly: true; sessionChanged: false };
const baseUrl = import.meta.env.VITE_API_BASE_URL ?? "";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidScope(scope: ApiScope): void {
  if (!UUID_PATTERN.test(scope.organisationId) || !UUID_PATTERN.test(scope.workspaceId) || (scope.branchId !== undefined && !UUID_PATTERN.test(scope.branchId))) {
    throw new Error("Invalid organisation, workspace, or branch scope identifier.");
  }
}

function cookieValue(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const item = document.cookie.split(";").map(value => value.trim()).find(value => value.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : undefined;
}

let refreshInFlight: Promise<boolean> | null = null;
function refreshAccess(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const headers = new Headers({ Accept: "application/json" });
      const csrf = cookieValue("soho_csrf");
      if (csrf) headers.set("X-CSRF-Token", csrf);
      try {
        const response = await fetch(`${baseUrl}/api/v1/auth/refresh`, { method: "POST", headers, credentials: "include" });
        return response.ok;
      } catch { return false; }
    })().finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

async function request<T>(path: string, options: RequestInit = {}, scope?: ApiScope): Promise<T> {
  if (scope) assertValidScope(scope);
  const send = () => {
    const headers = new Headers(options.headers);
    headers.set("Accept", "application/json");
    if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (scope) { headers.set("X-Organisation-Id", scope.organisationId); headers.set("X-Workspace-Id", scope.workspaceId); if (scope.branchId) headers.set("X-Branch-Id", scope.branchId); }
    const method = (options.method ?? "GET").toUpperCase();
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      const csrf = cookieValue("soho_csrf");
      if (csrf) headers.set("X-CSRF-Token", csrf);
    }
    return fetch(`${baseUrl}${path}`, { ...options, headers, credentials: "include" });
  };
  let response = await send();
  if (response.status === 401 && !path.endsWith("/auth/login") && !path.endsWith("/auth/refresh")) {
    if (await refreshAccess()) response = await send();
  }
  if (response.status === 204) return undefined as T;
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new Error(response.ok ? "The API returned an invalid JSON response." : `Request failed (${response.status}).`); }
  if (!response.ok) {
    const message = payload && typeof payload === "object" ? (payload as { error?: { message?: string } }).error?.message : undefined;
    throw new Error(message ?? `Request failed (${response.status}).`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("The API returned an invalid JSON response.");
  return payload as T;
}

function assertSessionPayload(payload: unknown): asserts payload is SessionInfo {
  if (!payload || typeof payload !== "object") throw new Error("The API returned an invalid authentication session.");
  const session = payload as Partial<SessionInfo>;
  if (!session.user || typeof session.user.id !== "string" || typeof session.user.email !== "string" || typeof session.user.name !== "string" || !Array.isArray(session.memberships)) {
    throw new Error("The API returned an invalid authentication session.");
  }
  for (const item of session.memberships) {
    if (!item || typeof item !== "object") throw new Error("The API returned an invalid authentication membership.");
    const membership = item as Partial<Membership>;
    if (!UUID_PATTERN.test(membership.organisationId ?? "") || !UUID_PATTERN.test(membership.workspaceId ?? "") || !Array.isArray(membership.branchIds) || membership.branchIds.some(id => typeof id !== "string" || !UUID_PATTERN.test(id)) || (membership.branches !== undefined && (!Array.isArray(membership.branches) || membership.branches.some(branch => !branch || !UUID_PATTERN.test(branch.id) || typeof branch.name !== "string")))) {
      throw new Error("The API returned an invalid authentication membership.");
    }
  }
}

async function downloadCsv(path: string, scope: ApiScope): Promise<Blob> {
  assertValidScope(scope);
  const send = () => fetch(`${baseUrl}${path}`, { credentials: "include", headers: { Accept: "text/csv", "X-Organisation-Id": scope.organisationId, "X-Workspace-Id": scope.workspaceId, ...(scope.branchId ? { "X-Branch-Id": scope.branchId } : {}) } });
  let response = await send();
  if (response.status === 401 && await refreshAccess()) response = await send();
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(payload.error?.message ?? `Request failed (${response.status}).`);
  }
  return response.blob();
}

function auditQuery(filters: AuditFilters): string {
  const params = new URLSearchParams();
  for (const key of ["q", "action", "module", "entity", "cursor"] as const) if (filters[key]) params.set(key, filters[key]!);
  return params.toString();
}

export const apiClient = {
  login: async (email: string, password: string, secondFactor?: string) => { const session = await request<unknown>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password, ...(secondFactor ? /^\d{6}$/.test(secondFactor) ? { otp: secondFactor } : { recoveryCode: secondFactor } : {}) }) }); assertSessionPayload(session); return session as SessionInfo & { expiresAt: string }; },
  setupMfa: (currentPassword: string, currentOtp?: string) => request<{ data: { secret: string; issuer: string; account: string; otpauth: string }; warning: string }>("/api/v1/auth/mfa/setup", { method: "POST", body: JSON.stringify({ currentPassword, ...(currentOtp ? { currentOtp } : {}) }) }),
  enableMfa: (currentPassword: string, secret: string, code: string, currentOtp?: string) => request<{ success: true; codes: string[]; message: string }>("/api/v1/auth/mfa/enable", { method: "POST", body: JSON.stringify({ currentPassword, secret, code, ...(currentOtp ? { currentOtp } : {}) }) }),
  disableMfa: (currentPassword: string, secondFactor: string) => request<{ success: true; message: string }>("/api/v1/auth/mfa/disable", { method: "POST", body: JSON.stringify({ currentPassword, ...(/^\d{6}$/.test(secondFactor) ? { otp: secondFactor } : { recoveryCode: secondFactor }) }) }),
  changePassword: (currentPassword: string, newPassword: string, otp?: string) => request<{ success: true; message: string }>("/api/v1/auth/password/change", { method: "POST", body: JSON.stringify({ currentPassword, newPassword, ...(otp ? { otp } : {}) }) }),
  issueRecoveryCodes: (currentPassword: string, otp?: string) => request<{ data: { codes: string[]; expiresAt: string }; warning: string }>("/api/v1/auth/recovery-codes", { method: "POST", body: JSON.stringify({ currentPassword, ...(otp ? { otp } : {}) }) }),
  recoverPassword: (email: string, recoveryCode: string, newPassword: string) => request<{ success: true; message: string }>("/api/v1/auth/recovery/complete", { method: "POST", body: JSON.stringify({ email, recoveryCode, newPassword }) }),
  me: async () => { const session = await request<unknown>("/api/v1/auth/me"); assertSessionPayload(session); return session; },
  logout: () => request<{ success: true }>("/api/v1/auth/logout", { method: "POST" }),
  listSecuritySessions: () => request<{ data: SecuritySessionInfo[] }>("/api/v1/auth/sessions"),
  revokeSecuritySession: (sessionId: string) => request<{ success: true }>(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}/revoke`, { method: "POST", body: "{}" }),
  revokeAllSecuritySessions: () => request<{ success: true; revoked: number }>("/api/v1/auth/sessions/revoke-all", { method: "POST", body: "{}" }),
  listSecurityEvents: () => request<{ data: SecurityEventInfo[] }>("/api/v1/auth/security-events"),
  listApiTokens: () => request<{ data: ApiTokenInfo[] }>("/api/v1/auth/api-tokens"),
  createApiToken: (input: { name: string; expiresInDays: number; currentPassword: string; secondFactor?: string }) => request<{ data: ApiTokenInfo; token: string; warning: string }>("/api/v1/auth/api-tokens", { method: "POST", body: JSON.stringify({ name: input.name, expiresInDays: input.expiresInDays, currentPassword: input.currentPassword, ...(input.secondFactor ? /^\d{6}$/.test(input.secondFactor) ? { otp: input.secondFactor } : { recoveryCode: input.secondFactor } : {}) }) }),
  revokeApiToken: (tokenId: string, input: { currentPassword: string; secondFactor?: string }) => request<{ success: true }>(`/api/v1/auth/api-tokens/${encodeURIComponent(tokenId)}/revoke`, { method: "POST", body: JSON.stringify({ currentPassword: input.currentPassword, ...(input.secondFactor ? /^\d{6}$/.test(input.secondFactor) ? { otp: input.secondFactor } : { recoveryCode: input.secondFactor } : {}) }) }),
  list: async (module: string, scope: ApiScope, cursor?: string) => (await request<CursorPage<ApiRecord>>(`/api/v1/records?module=${encodeURIComponent(module)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, {}, scope)).data,
  create: (module: ModuleKey, entity: string, data: Record<string, unknown>, scope: ApiScope, recordKey?: string) => request<{ data: ApiRecord }>("/api/v1/records", { method: "POST", body: JSON.stringify({ module, entity, data, ...(recordKey ? { recordKey } : {}) }) }, scope),
  patch: (id: string, data: Record<string, unknown>, expectedVersion: number, scope: ApiScope) => request<{ data: ApiRecord }>(`/api/v1/records/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ data, expectedVersion }) }, scope),
  search: (q: string, scope: ApiScope, cursor?: string) => request<CursorPage<ApiRecord>>(`/api/v1/search?q=${encodeURIComponent(q)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, {}, scope),
  convertLead: (id: string, scope: ApiScope) => request<{ data: { customerId: string; reused: boolean } }>(`/api/v1/crm/leads/${encodeURIComponent(id)}/convert`, { method: "POST", body: JSON.stringify({ confirm: true }) }, scope),
  handoffDeal: (id: string, scope: ApiScope) => request<{ data: { customerId: string; invoice: ApiRecord; reused: boolean } }>(`/api/v1/crm/deals/${encodeURIComponent(id)}/handoff`, { method: "POST", body: JSON.stringify({ confirm: true, createDraftInvoice: true }) }, scope),
  receivePurchaseOrder: (id: string, data: { quantity: number; reference: string }, scope: ApiScope) => request<{ data: ApiRecord }>(`/api/v1/inventory/purchase-orders/${encodeURIComponent(id)}/receive`, { method: "POST", body: JSON.stringify(data) }, scope),
  transferInventory: (data: { itemId: string; fromWarehouseId: string; toWarehouseId: string; quantity: number; reference?: string; reason: string }, scope: ApiScope) => request<{ data: ApiRecord[] }>("/api/v1/inventory/transfers", { method: "POST", body: JSON.stringify(data) }, scope),
  getSettings: (scope: ApiScope) => request<{ data: Record<string, unknown>; version: number }>("/api/v1/settings", {}, scope),
  saveSettings: (settings: Record<string, unknown>, expectedVersion: number, scope: ApiScope) => request<{ data: Record<string, unknown>; version: number }>("/api/v1/settings", { method: "PATCH", body: JSON.stringify({ settings, expectedVersion }) }, scope),
  listAudit: (scope: ApiScope, filters: AuditFilters = {}) => request<CursorPage<AuditEvent>>(`/api/v1/audit?limit=50${auditQuery(filters) ? `&${auditQuery(filters)}` : ""}`, {}, scope),
  exportAudit: (scope: ApiScope, filters: AuditFilters = {}) => downloadCsv(`/api/v1/audit/export${auditQuery(filters) ? `?${auditQuery(filters)}` : ""}`, scope),
  logBusinessExport: (scope: ApiScope, module: string, rowCount: number) => request<{ success: true }>("/api/v1/exports/log", { method: "POST", body: JSON.stringify({ module, rowCount }) }, scope),
  listMembers: (q: string, scope: ApiScope) => request<{ data: MemberSummary[] }>(`/api/v1/admin/members?q=${encodeURIComponent(q)}&limit=200`, {}, scope),
  getMember: (userId: string, scope: ApiScope) => request<{ data: MemberDetail }>(`/api/v1/admin/members/${encodeURIComponent(userId)}`, {}, scope),
  listMemberScopes: (scope: ApiScope) => request<{ data: WorkspaceScope[] }>("/api/v1/admin/member-scopes", {}, scope),
  listScopeAssignments: (scope: ApiScope) => request<{ data: ScopeAssignment[] }>("/api/v1/admin/scope-assignments", {}, scope),
  createScopeAssignment: (input: Reauthentication & { name: string; description: string; assignments: { workspaceId: string; branchIds: string[] }[] }, scope: ApiScope) => request<{ data: ScopeAssignment }>("/api/v1/admin/scope-assignments", { method: "POST", body: JSON.stringify(input) }, scope),
  deleteScopeAssignment: (id: string, input: Reauthentication, scope: ApiScope) => request<{ success: true }>(`/api/v1/admin/scope-assignments/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify(input) }, scope),
  applyScopeAssignment: (userId: string, id: string, input: Reauthentication & { role: Exclude<RoleKey, "super_admin"> }, scope: ApiScope) => request<{ success: true; updatedWorkspaces: string[] }>(`/api/v1/admin/members/${encodeURIComponent(userId)}/scope-assignments/${encodeURIComponent(id)}/apply`, { method: "POST", body: JSON.stringify(input) }, scope),
  previewRoleAccess: (input: { role: RoleKey; workspaceId: string; branchId?: string }, scope: ApiScope) => request<{ data: RoleAccessPreview }>("/api/v1/admin/access/preview", { method: "POST", body: JSON.stringify(input) }, scope),
  listInvitations: (scope: ApiScope) => request<{ data: MemberInvitation[] }>("/api/v1/admin/invitations", {}, scope),
  createInvitation: (input: Reauthentication & { email?: string; role: Exclude<RoleKey, "super_admin">; branchIds: string[]; expiresInHours: number }, scope: ApiScope) => request<InvitationIssue>("/api/v1/invitations", { method: "POST", body: JSON.stringify(input) }, scope),
  resendInvitation: (id: string, input: Reauthentication & { expiresInHours: number }, scope: ApiScope) => request<{ data: { id: string; token: string; claimPath: string; shortUrl: string; expiresAt: string }; warning: string }>(`/api/v1/admin/invitations/${encodeURIComponent(id)}/resend`, { method: "POST", body: JSON.stringify(input) }, scope),
  revokeInvitation: (id: string, input: Reauthentication, scope: ApiScope) => request<{ success: true }>(`/api/v1/invitations/${encodeURIComponent(id)}/revoke`, { method: "POST", body: JSON.stringify(input) }, scope),
  updateMember: (userId: string, input: Reauthentication & { role?: Exclude<RoleKey, "super_admin">; branchIds?: string[]; active?: boolean }, scope: ApiScope) => request<{ data: { userId: string; role: RoleKey; branchIds: string[]; active: boolean } }>(`/api/v1/admin/members/${encodeURIComponent(userId)}`, { method: "PATCH", body: JSON.stringify(input) }, scope),
  assignMemberWorkspace: (userId: string, input: Reauthentication & { workspaceId: string; role: Exclude<RoleKey, "super_admin">; branchIds: string[] }, scope: ApiScope) => request<{ success: true }>(`/api/v1/admin/members/${encodeURIComponent(userId)}/workspaces`, { method: "POST", body: JSON.stringify(input) }, scope),
  removeMember: (userId: string, input: Reauthentication, scope: ApiScope) => request<{ success: true; message: string }>(`/api/v1/admin/members/${encodeURIComponent(userId)}`, { method: "DELETE", body: JSON.stringify(input) }, scope),
  transferOwner: (userId: string, input: Reauthentication, scope: ApiScope) => request<{ success: true; message: string }>(`/api/v1/admin/members/${encodeURIComponent(userId)}/transfer-owner`, { method: "POST", body: JSON.stringify(input) }, scope),
  readiness: () => request<{ status: string; database?: string }>("/api/v1/ready"),
};

export async function loadWorkspace(scope: ApiScope): Promise<DemoState> {
  const blank: DemoState = { parties: [], items: [], warehouses: [], invoices: [], estimates: [], bills: [], expenses: [], payments: [], journals: [], leads: [], contacts: [], deals: [], activities: [], employees: [], departments: [], attendance: [], payrollLite: [], leaveRequests: [], movements: [], purchaseOrders: [], tickets: [], comments: [], projects: [], milestones: [], tasks: [], timeEntries: [], channels: [], messages: [], mail: [], audit: [] };
  const modules = ["books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail"];
  const recordsByModule = await Promise.all(modules.map(async module => {
    try { return await apiClient.list(module, scope); } catch (error) { if (error instanceof Error && /permission|forbidden/i.test(error.message)) return []; throw error; }
  }));
  const recordWithData = (record: ApiRecord) => {
    const value = { ...record.data, id: record.id, organisationId: scope.organisationId, createdAt: record.createdAt, updatedAt: record.updatedAt, version: record.version, branchId: record.branchId ?? null } as Record<string, unknown>;
    if (record.module === "desk" && record.entity === "ticket") {
      const statusLabels: Record<string, string> = { open: "Open", in_progress: "In progress", pending: "Pending customer", resolved: "Resolved", closed: "Closed" };
      const priorityLabels: Record<string, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };
      value.status = statusLabels[String(value.status)] ?? value.status ?? "Open";
      value.priority = priorityLabels[String(value.priority)] ?? value.priority ?? "Normal";
      value.key = value.key ?? record.recordKey ?? `SD-${record.id.slice(-6)}`;
    }
    if (record.module === "projects" && record.entity === "task") {
      const statusLabels: Record<string, string> = { Open: "Backlog", "In progress": "In progress", Review: "Review", Blocked: "Backlog", Complete: "Done" };
      value.status = statusLabels[String(value.status)] ?? value.status ?? "Backlog";
    }
    if (record.module === "cliq" && record.entity === "message") {
      value.channel = value.channel ?? value.channelName ?? value.channelId ?? "general";
      value.sender = value.sender ?? "Workspace member";
      value.occurredAt = value.occurredAt ?? record.createdAt;
      value.threadCount = value.threadCount ?? 0;
    }
    if (record.module === "mail" && record.entity === "mailMessage") {
      value.from = value.from ?? "workspace@soho.example";
      value.fromName = value.fromName ?? "Workspace member";
      value.preview = value.preview ?? String(value.body ?? "").slice(0, 160);
      value.receivedAt = value.receivedAt ?? record.createdAt;
      value.unread = value.unread ?? false;
    }
    return value;
  };
  const all = recordsByModule.flat().map(record => ({ ...recordWithData(record), _module: record.module, _entity: record.entity }));
  const select = (module: string, entity: string) => all.filter(record => record._module === module && record._entity === entity);
  const auditRows = await requestAudit(scope).catch(() => []);
  return {
    ...blank,
    parties: select("books", "party") as unknown as DemoState["parties"],
    items: [...select("books", "item").map(item => ({ ...item, sourceModule: "books" })), ...select("inventory", "item").map(item => ({ ...item, sourceModule: "inventory" }))] as unknown as DemoState["items"],
    warehouses: select("inventory", "warehouse") as unknown as DemoState["warehouses"],
    invoices: select("books", "invoice") as unknown as DemoState["invoices"],
    estimates: select("books", "estimate") as unknown as DemoState["estimates"],
    bills: select("books", "bill") as unknown as DemoState["bills"],
    expenses: select("books", "expense") as unknown as DemoState["expenses"],
    payments: select("books", "payment") as unknown as DemoState["payments"],
    journals: select("books", "journal") as unknown as DemoState["journals"],
    leads: select("crm", "lead") as unknown as DemoState["leads"],
    contacts: select("crm", "contact") as unknown as DemoState["contacts"],
    deals: select("crm", "deal") as unknown as DemoState["deals"],
    activities: select("crm", "activity") as unknown as DemoState["activities"],
    employees: select("people", "employee") as unknown as DemoState["employees"],
    departments: select("people", "department") as unknown as DemoState["departments"],
    attendance: select("people", "attendance") as unknown as DemoState["attendance"],
    payrollLite: select("people", "payrollLite") as unknown as DemoState["payrollLite"],
    leaveRequests: select("people", "leaveRequest") as unknown as DemoState["leaveRequests"],
    movements: select("inventory", "stockMovement") as unknown as DemoState["movements"],
    purchaseOrders: select("inventory", "purchaseOrder") as unknown as DemoState["purchaseOrders"],
    tickets: select("desk", "ticket") as unknown as DemoState["tickets"],
    comments: select("desk", "comment") as unknown as DemoState["comments"],
    projects: select("projects", "project") as unknown as DemoState["projects"],
    milestones: select("projects", "milestone") as unknown as DemoState["milestones"],
    tasks: select("projects", "task") as unknown as DemoState["tasks"],
    timeEntries: select("projects", "timeEntry") as unknown as DemoState["timeEntries"],
    channels: select("cliq", "channel") as unknown as DemoState["channels"],
    messages: select("cliq", "message") as unknown as DemoState["messages"],
    mail: select("mail", "mailMessage") as unknown as DemoState["mail"],
    audit: auditRows,
  };
}
async function requestAudit(scope: ApiScope) {
  const payload = await apiClient.listAudit(scope);
  return payload.data.map(event => ({ id: event.id, organisationId: scope.organisationId, actor: event.actorUserId ?? "Former or unavailable user", action: event.action, entity: `${event.module} · ${event.entity}`, entityId: event.recordId ?? "—", occurredAt: event.occurredAt, summary: event.summary })) as DemoState["audit"];
}
