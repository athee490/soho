import type { DemoState, ModuleKey, RoleKey } from "@soho/contracts";

export type Membership = { organisationId: string; organisationName: string; workspaceId: string; workspaceName: string; role: RoleKey; branchIds: string[] };
export type ApiUser = { id: string; email: string; name: string };
export type SessionInfo = { user: ApiUser; memberships: Membership[] };
export type ApiScope = { organisationId: string; workspaceId: string; branchId?: string };
export type ApiRecord = { id: string; module: ModuleKey; entity: string; recordKey?: string | null; data: Record<string, unknown>; version: number; createdAt: string; updatedAt: string; branchId?: string | null };
export type CursorPage<T> = { data: T[]; nextCursor: string | null; limit: number };
const baseUrl = import.meta.env.VITE_API_BASE_URL ?? "";

async function request<T>(path: string, options: RequestInit = {}, scope?: ApiScope): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (scope) { headers.set("X-Organisation-Id", scope.organisationId); headers.set("X-Workspace-Id", scope.workspaceId); if (scope.branchId) headers.set("X-Branch-Id", scope.branchId); }
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers, credentials: "include" });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => ({})) as { error?: { message?: string }; [key: string]: unknown };
  if (!response.ok) throw new Error(payload.error?.message ?? `Request failed (${response.status}).`);
  return payload as T;
}

export const apiClient = {
  login: (email: string, password: string) => request<SessionInfo & { expiresAt: string }>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  me: () => request<SessionInfo>("/api/v1/auth/me"),
  logout: () => request<{ success: true }>("/api/v1/auth/logout", { method: "POST" }),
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
  const payload = await request<{ data: { id: string; actorUserId: string | null; action: string; module: string; entity: string; recordId: string | null; summary: string; occurredAt: string }[] }>("/api/v1/audit?limit=50", {}, scope);
  return payload.data.map(event => ({ id: event.id, organisationId: scope.organisationId, actor: event.actorUserId ?? "Former or unavailable user", action: event.action, entity: `${event.module} · ${event.entity}`, entityId: event.recordId ?? "—", occurredAt: event.occurredAt, summary: event.summary })) as DemoState["audit"];
}
