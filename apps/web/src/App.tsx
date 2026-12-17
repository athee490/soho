import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ArrowRight, Bell, BookOpen, Boxes, CalendarDays, ChartColumn, ChevronDown, CircleHelp, ContactRound, FileText, FolderKanban, FolderOpen, Headphones, Home, LogOut, Mail, Menu, MessageCircle, Plus, Search, Settings, ShieldCheck, UsersRound, X } from "lucide-react";
import type { DemoState, ModuleKey, OrgContext, RoleKey } from "@soho/contracts";
import { calculateInvoiceTotals, formatMinorUnits, hasPermission, parseMoneyToMinor, validateBalancedJournal } from "@soho/contracts/business";
import { DEMO_STATE } from "./demo-data";
import { PageTitle, StatusPill } from "./components";
import { RecordDialog } from "./record-dialog";
const HomeScreen = lazy(() => import("./modules/home").then(module => ({ default: module.HomeScreen })));
const BooksScreen = lazy(() => import("./modules/books").then(module => ({ default: module.BooksScreen })));
const CrmScreen = lazy(() => import("./modules/crm").then(module => ({ default: module.CrmScreen })));
const PeopleScreen = lazy(() => import("./modules/people").then(module => ({ default: module.PeopleScreen })));
const InventoryScreen = lazy(() => import("./modules/inventory").then(module => ({ default: module.InventoryScreen })));
const DeskScreen = lazy(() => import("./modules/desk").then(module => ({ default: module.DeskScreen })));
const ProjectsScreen = lazy(() => import("./modules/projects").then(module => ({ default: module.ProjectsScreen })));
const CliqScreen = lazy(() => import("./modules/cliq").then(module => ({ default: module.CliqScreen })));
const MailScreen = lazy(() => import("./modules/mail").then(module => ({ default: module.MailScreen })));
const SettingsScreen = lazy(() => import("./modules/settings").then(module => ({ default: module.SettingsScreen })));
import type { CollectionKey, ScreenActions } from "./modules/types";
import { apiClient, loadWorkspace, type ApiScope, type Membership, type SessionInfo } from "./api-client";
import { LoginScreen } from "./login-screen";
import { AccountSecurityModal } from "./account-security";
import { persistCreate, persistPatch, refreshWorkspace } from "./server-workflows";
import { NotificationsPanel, QuickCreatePanel } from "./global-actions";
import { assertProductionAuthMode, SERVER_MODE } from "./runtime-mode";

assertProductionAuthMode();
const STORAGE_KEY = "soho-one-demo-state-v1";
const ORG_KEY = "soho-one-demo-org-v1";
const ROLE_KEY = "soho-one-demo-role-v1";
const roles: { id: RoleKey; label: string }[] = [{ id: "super_admin", label: "Super Admin" }, { id: "admin", label: "Admin" }, { id: "manager", label: "Manager" }, { id: "accountant", label: "Accountant" }, { id: "sales", label: "Sales" }, { id: "employee", label: "Employee" }, { id: "support_agent", label: "Support Agent" }, { id: "viewer", label: "Viewer" }];
const rolePermissions: Record<RoleKey, string[]> = {
  super_admin: ["*"], admin: ["*"], manager: ["home:read", "books:read", "crm:read", "people:read", "inventory:read", "desk:read", "projects:read", "cliq:read", "mail:read", "reports:read", "calendar:read", "files:read", "settings:read"], accountant: ["home:read", "books:read", "inventory:read", "reports:read", "files:read"], sales: ["home:read", "books:read", "crm:read", "projects:read", "cliq:read", "mail:read", "calendar:read", "files:read"], employee: ["home:read", "people:read", "projects:read", "cliq:read", "mail:read", "calendar:read", "files:read"], support_agent: ["home:read", "crm:read", "desk:read", "cliq:read", "mail:read", "calendar:read", "files:read"], viewer: ["home:read", "books:read", "crm:read", "people:read", "inventory:read", "desk:read", "projects:read", "cliq:read", "mail:read", "reports:read", "calendar:read", "files:read"],
};
type NavItem = { id: ModuleKey; label: string; icon: typeof Home; group: "Main" | "Workspace" | "Admin" };
const nav: NavItem[] = [
  { id: "home", label: "Home", icon: Home, group: "Main" }, { id: "books", label: "Soho Books", icon: BookOpen, group: "Main" }, { id: "crm", label: "Soho CRM", icon: ContactRound, group: "Main" }, { id: "people", label: "Soho People", icon: UsersRound, group: "Main" }, { id: "inventory", label: "Soho Inventory", icon: Boxes, group: "Main" }, { id: "desk", label: "Soho Desk", icon: Headphones, group: "Main" }, { id: "projects", label: "Soho Projects", icon: FolderKanban, group: "Main" }, { id: "cliq", label: "Soho Cliq", icon: MessageCircle, group: "Main" }, { id: "mail", label: "Soho Mail", icon: Mail, group: "Main" }, { id: "reports", label: "Reports", icon: ChartColumn, group: "Workspace" }, { id: "calendar", label: "Calendar", icon: CalendarDays, group: "Workspace" }, { id: "files", label: "Files", icon: FolderOpen, group: "Workspace" }, { id: "settings", label: "Settings", icon: Settings, group: "Admin" },
];
const moduleNames: Record<ModuleKey, string> = { home: "Home", books: "Soho Books", crm: "Soho CRM", people: "Soho People", inventory: "Soho Inventory", desk: "Soho Desk", projects: "Soho Projects", cliq: "Soho Cliq", mail: "Soho Mail", reports: "Reports", calendar: "Calendar", files: "Files", settings: "Settings" };
const blankState = (): DemoState => ({ parties: [], items: [], warehouses: [], invoices: [], estimates: [], bills: [], expenses: [], payments: [], journals: [], leads: [], contacts: [], deals: [], activities: [], employees: [], departments: [], attendance: [], payrollLite: [], leaveRequests: [], movements: [], purchaseOrders: [], tickets: [], comments: [], projects: [], milestones: [], tasks: [], timeEntries: [], channels: [], messages: [], mail: [], audit: [] });
const iso = () => new Date().toISOString();
const newId = () => globalThis.crypto?.randomUUID?.() ?? `soho-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const money = (value: string | number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(value));
function loadState(): DemoState { try { const stored = localStorage.getItem(STORAGE_KEY); if (stored) return { ...DEMO_STATE, ...JSON.parse(stored) as Partial<DemoState> }; } catch { /* use deterministic demo data if local storage is unavailable */ } return structuredClone(DEMO_STATE); }
function currentRole(): RoleKey { try { const value = localStorage.getItem(ROLE_KEY) as RoleKey | null; return value && roles.some(role => role.id === value) ? value : "super_admin"; } catch { return "super_admin"; } }
function displayInitials(name: string) { return name.split(/\s+/).map(part => part[0]).slice(0, 2).join("").toUpperCase(); }
function safeCsv(value: unknown): string { let text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value); if (/^[=+@\-]/.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; }

export default function App() {
  const [data, setData] = useState<DemoState>(loadState);
  const [serverData, setServerData] = useState<DemoState>(blankState);
  const [authLoading, setAuthLoading] = useState(SERVER_MODE);
  const [authError, setAuthError] = useState("");
  const [apiSession, setApiSession] = useState<SessionInfo | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [active, setActive] = useState<ModuleKey>("home");
  const [orgId, setOrgId] = useState(() => { try { return localStorage.getItem(ORG_KEY) ?? "demo-soho-india"; } catch { return "demo-soho-india"; } });
  const [role, setRole] = useState<RoleKey>(currentRole);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [accountSecurityOpen, setAccountSecurityOpen] = useState(false);
  const [organisationMenuOpen, setOrganisationMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<{ module: ModuleKey; entity: string } | null>(null);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [toast, setToast] = useState("");
  const acceptSession = (session: SessionInfo) => {
    setApiSession(session);
    if (session.securityNotice) setToast(session.securityNotice);
    if (session.mfaRequired && !session.mfaEnabled) setAccountSecurityOpen(true);
    setAuthError("");
    const selected = session.memberships[0] ?? null;
    setMembership(selected);
    if (selected) { setOrgId(selected.organisationId); setRole(selected.role); }
  };
  const effectiveRole = SERVER_MODE ? membership?.role ?? "viewer" : role;
  const permissions = rolePermissions[effectiveRole];
  const scopedData = SERVER_MODE ? serverData : orgId === "demo-soho-india" ? data : blankState();
  const allowed = (module: ModuleKey) => effectiveRole === "super_admin" || hasPermission(permissions, `${module}:read`);
  const navItems = nav.filter(item => allowed(item.id));
  const orgContext: OrgContext = SERVER_MODE && membership ? { organisationId: membership.organisationId, organisationName: membership.organisationName, workspaceId: membership.workspaceId, workspaceName: membership.workspaceName, branchId: membership.branchIds[0] ?? "", branchName: "Assigned branch", currency: "INR", timeZone: "Asia/Kolkata", role: effectiveRole, permissions } : { organisationId: orgId, organisationName: orgId === "demo-soho-india" ? "Soho One Demo Pvt. Ltd." : "Northstar Operations (empty demo)", workspaceId: `${orgId}-workspace`, workspaceName: orgId === "demo-soho-india" ? "Bengaluru workspace" : "Mumbai workspace", branchId: "branch-demo", branchName: "Head office", currency: "INR", timeZone: "Asia/Kolkata", role: effectiveRole, permissions };

  useEffect(() => { if (SERVER_MODE) return; try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch { setToast("Browser storage is unavailable; demo changes will not persist after refresh."); } }, [data]);
  useEffect(() => { if (SERVER_MODE) return; try { localStorage.setItem(ORG_KEY, orgId); } catch { /* storage is optional in demo mode */ } }, [orgId]);
  useEffect(() => { if (SERVER_MODE) return; try { localStorage.setItem(ROLE_KEY, role); } catch { /* storage is optional in demo mode */ } }, [role]);
  useEffect(() => { if (!SERVER_MODE) return; let cancelled = false; apiClient.me().then(session => { if (!cancelled) acceptSession(session); }).catch(error => { if (!cancelled) { setAuthError(error instanceof Error ? error.message : "Sign in required."); setApiSession(null); } }).finally(() => { if (!cancelled) setAuthLoading(false); }); return () => { cancelled = true; }; }, []);
  useEffect(() => { if (!SERVER_MODE || !membership) return; let cancelled = false; setWorkspaceLoading(true); const scope: ApiScope = { organisationId: membership.organisationId, workspaceId: membership.workspaceId, ...(membership.branchIds[0] ? { branchId: membership.branchIds[0] } : {}) }; loadWorkspace(scope).then(workspace => { if (!cancelled) setServerData(workspace); }).catch(error => { if (!cancelled) setToast(error instanceof Error ? error.message : "Workspace could not be loaded."); }).finally(() => { if (!cancelled) setWorkspaceLoading(false); }); return () => { cancelled = true; }; }, [membership?.organisationId, membership?.workspaceId]);
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(""), 3200); return () => window.clearTimeout(timer); }, [toast]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); setSearchText(""); }
      if (event.key === "Escape") { setSearchOpen(false); setDialog(null); setQuickCreateOpen(false); setNotificationsOpen(false); setProfileOpen(false); setMobileOpen(false); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  useEffect(() => { if (!allowed(active)) setActive("home"); }, [active, role]);

  const showToast = (message: string) => setToast(message);
  const patch = (collection: CollectionKey, id: string, changes: Record<string, unknown>) => {
    if (SERVER_MODE) {
      const mapping: Record<CollectionKey, { module: ModuleKey; entity: string }> = { parties: { module: "books", entity: "party" }, items: { module: "books", entity: "item" }, invoices: { module: "books", entity: "invoice" }, estimates: { module: "books", entity: "estimate" }, bills: { module: "books", entity: "bill" }, expenses: { module: "books", entity: "expense" }, payments: { module: "books", entity: "payment" }, journals: { module: "books", entity: "journal" }, leads: { module: "crm", entity: "lead" }, contacts: { module: "crm", entity: "contact" }, deals: { module: "crm", entity: "deal" }, activities: { module: "crm", entity: "activity" }, employees: { module: "people", entity: "employee" }, departments: { module: "people", entity: "department" }, attendance: { module: "people", entity: "attendance" }, payrollLite: { module: "people", entity: "payrollLite" }, leaveRequests: { module: "people", entity: "leaveRequest" }, movements: { module: "inventory", entity: "stockMovement" }, warehouses: { module: "inventory", entity: "warehouse" }, purchaseOrders: { module: "inventory", entity: "purchaseOrder" }, tickets: { module: "desk", entity: "ticket" }, comments: { module: "desk", entity: "comment" }, projects: { module: "projects", entity: "project" }, milestones: { module: "projects", entity: "milestone" }, tasks: { module: "projects", entity: "task" }, timeEntries: { module: "projects", entity: "timeEntry" }, channels: { module: "cliq", entity: "channel" }, messages: { module: "cliq", entity: "message" }, mail: { module: "mail", entity: "mailMessage" } };
      const row = (scopedData[collection] as unknown as (Record<string, unknown> & { id: string; version?: number })[]).find(item => item.id === id);
      if (!row) { showToast("Record is no longer available in this organisation."); return; }
      const version = Number(row.version ?? 1);
      const target = mapping[collection];
      const deskStatus: Record<string, string> = { Open: "open", "In progress": "in_progress", "Pending customer": "pending", Resolved: "resolved", Closed: "closed" };
      const projectStatus: Record<string, string> = { Backlog: "Open", "In progress": "In progress", Review: "Review", Blocked: "Blocked", Done: "Complete" };
      const normalizedChanges = target.module === "desk" ? { ...changes, ...(typeof changes.status === "string" && deskStatus[changes.status] ? { status: deskStatus[changes.status] } : {}), ...(typeof changes.priority === "string" ? { priority: changes.priority.toLowerCase() } : {}) } : target.module === "projects" && target.entity === "task" ? { ...changes, ...(typeof changes.status === "string" && projectStatus[changes.status] ? { status: projectStatus[changes.status] } : {}) } : changes;
      void persistPatch(collection, id, normalizedChanges, version, membership).then(() => refreshWorkspace(membership)).then(workspace => { setServerData(workspace); showToast("Saved by the organisation API."); }).catch(error => showToast(error instanceof Error ? error.message : "The server rejected this update."));
      return;
    }
    setData(previous => {
      const rows = previous[collection] as unknown as Record<string, unknown>[];
      const current = rows.find(row => row.id === id);
      if (!current) return previous;
      const updated = rows.map(row => row.id === id ? { ...row, ...changes, updatedAt: iso() } : row);
      const event = { id: newId(), organisationId: orgContext.organisationId, actor: "Priya Menon", action: "updated", entity: String(collection), entityId: id, occurredAt: iso(), summary: `Updated ${String(collection)} record ${id.slice(-6)}` };
      return { ...previous, [collection]: updated, audit: [event, ...previous.audit].slice(0, 100) } as DemoState;
    });
  };
  const create = (module: ModuleKey, entity: string, values: Record<string, unknown>) => {
    if (SERVER_MODE) {
      void persistCreate(module, entity, values, membership, scopedData).then(() => refreshWorkspace(membership)).then(workspace => { setServerData(workspace); showToast("The API accepted this record and it is now visible in your workspace."); }).catch(error => showToast(error instanceof Error ? error.message : "The server rejected this action."));
      return;
    }
    try {
      if (!allowed(module) || effectiveRole === "viewer") throw new Error("Your demo role is read-only for this workspace action.");
      const stamp = iso();
      const base = { id: newId(), organisationId: orgContext.organisationId, createdAt: stamp, updatedAt: stamp };
      const audit = (recordEntity: string, summary: string) => ({ id: newId(), organisationId: orgContext.organisationId, actor: "Priya Menon", action: "created", entity: recordEntity, entityId: base.id, occurredAt: stamp, summary });
      if (module === "books" && entity === "invoice") {
        const item = data.items.find(candidate => candidate.id === String(values.item) || candidate.name === String(values.item));
        const customer = data.parties.find(candidate => candidate.id === String(values.customer) || candidate.name === String(values.customer));
        if (!item) throw new Error("Select an item from the catalogue.");
        if (!customer || customer.type !== "Customer") throw new Error("Select a Books customer from the workspace.");
        const taxType = String(values.taxType ?? "CGST_SGST") as "CGST_SGST" | "IGST" | "EXEMPT" | "ZERO_RATED";
        const line = { itemId: item.id, description: item.name, quantity: Number(values.quantity), unitPrice: item.price, taxRate: item.taxRate, taxType, ...(item.hsnSac ? { hsnSac: item.hsnSac } : {}) };
        const totals = calculateInvoiceTotals([line]);
        const invoice = { ...base, number: `INV-2026-${String(149 + data.invoices.length).padStart(4, "0")}`, customerId: customer.id, customer: customer.name, issuedOn: new Date().toISOString().slice(0, 10), dueOn: String(values.dueOn), status: "Draft" as const, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), cgst: formatMinorUnits(totals.cgstMinor), sgst: formatMinorUnits(totals.sgstMinor), igst: formatMinorUnits(totals.igstMinor), total: formatMinorUnits(totals.totalMinor), paid: "0.00", taxType, lines: [line] };
        setData(previous => ({ ...previous, invoices: [invoice, ...previous.invoices], audit: [audit("Invoice", `Created draft ${invoice.number}`), ...previous.audit] })); showToast(`Draft ${invoice.number} created with calculated tax.`); return;
      }
      if (module === "books" && entity === "payment") {
        const amountMinor = parseMoneyToMinor(String(values.amount));
        if (amountMinor <= 0n) throw new Error("Payment must be greater than zero.");
        const selectedParty = data.parties.find(party => party.id === String(values.party) || party.name === String(values.party));
        if (!selectedParty) throw new Error("Select a customer or vendor from this workspace.");
        const direction = String(values.direction ?? "received");
        if ((direction === "received" && selectedParty.type !== "Customer") || (direction === "paid" && selectedParty.type !== "Vendor")) throw new Error("Payment direction must match the selected customer or vendor.");
        const invoiceId = String(values.invoice ?? "");
        if (direction === "paid" && invoiceId) throw new Error("Vendor bill allocation is not available in this demo yet; clear the invoice field to record this as unallocated.");
        const target = invoiceId ? data.invoices.find(invoice => invoice.id === invoiceId || invoice.number === invoiceId) : undefined;
        if (target) { if (target.status === "Draft" || target.status === "Void") throw new Error("Only sent, partially paid, or overdue invoices can accept receipts."); if (target.customerId && target.customerId !== selectedParty.id) throw new Error("The selected invoice belongs to a different customer."); if (!target.customerId && target.customer.toLowerCase() !== selectedParty.name.toLowerCase()) throw new Error("The selected invoice belongs to a different customer."); const due = parseMoneyToMinor(target.total) - parseMoneyToMinor(target.paid); if (amountMinor > due) throw new Error("Allocation exceeds the invoice balance."); }
        const invoiceNo = target?.number ?? "Unallocated";
        const amount = formatMinorUnits(amountMinor);
        const payment = { ...base, partyId: selectedParty.id, ...(target ? { invoiceId: target.id } : {}), reference: `RCPT-2026-${String(119 + data.payments.length).padStart(3, "0")}`, party: selectedParty.name, direction: direction === "paid" ? "Paid" as const : "Received" as const, date: String(values.date || new Date().toISOString().slice(0, 10)), method: String(values.method || "NEFT"), amount, allocated: target ? amount : "0.00", status: target ? "Allocated" as const : "Unallocated" as const };
        setData(previous => ({ ...previous, payments: [payment, ...previous.payments], invoices: target ? previous.invoices.map(invoice => { if (invoice.id !== target.id) return invoice; const nextPaid = parseMoneyToMinor(invoice.paid) + amountMinor; return { ...invoice, paid: formatMinorUnits(nextPaid), status: nextPaid >= parseMoneyToMinor(invoice.total) ? "Paid" as const : "Partially paid" as const }; }) : previous.invoices, audit: [audit("Payment", `Recorded receipt ${payment.reference}`), ...previous.audit] })); showToast(target ? `Payment recorded and allocated to ${invoiceNo}.` : `Receipt ${payment.reference} recorded as unallocated.`); return;
      }
      if (module === "books" && entity === "journal") {
        const validation = validateBalancedJournal([{ account: "Debit control", debit: String(values.debit), credit: "0" }, { account: "Credit control", debit: "0", credit: String(values.credit) }]);
        if (!validation.valid) throw new Error(validation.error ?? "Journal is not balanced.");
        const amount = formatMinorUnits(validation.debitMinor);
        const journal = { ...base, number: `JRN-2026-${String(47 + data.journals.length).padStart(3, "0")}`, date: String(values.date), memo: String(values.memo), status: "Draft" as const, debit: amount, credit: amount };
        setData(previous => ({ ...previous, journals: [journal, ...previous.journals], audit: [audit("Journal", `Created balanced draft ${journal.number}`), ...previous.audit] })); showToast("Balanced journal draft created; it still requires an authorised review before posting."); return;
      }
      if (module === "books" && entity === "estimate") {
        const customer = data.parties.find(party => party.id === String(values.customer) && party.type === "Customer"); const item = data.items.find(candidate => candidate.id === String(values.item));
        if (!customer || !item) throw new Error("Select a workspace customer and catalogue item.");
        const taxType = String(values.taxType ?? "CGST_SGST") as "CGST_SGST" | "IGST" | "EXEMPT" | "ZERO_RATED"; const line = { itemId: item.id, description: item.name, quantity: Number(values.quantity), unitPrice: item.price, taxRate: item.taxRate, taxType, ...(item.hsnSac ? { hsnSac: item.hsnSac } : {}) }; const totals = calculateInvoiceTotals([line]); const date = new Date().toISOString().slice(0, 10); const validUntil = String(values.validUntil);
        if (validUntil < date) throw new Error("Quote validity date cannot precede its creation date.");
        const estimate = { ...base, number: `EST-2026-${String(40 + data.estimates.length).padStart(3, "0")}`, customerId: customer.id, customer: customer.name, date, validUntil, status: "Draft" as const, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), taxType, lines: [line], total: formatMinorUnits(totals.totalMinor) };
        setData(previous => ({ ...previous, estimates: [estimate, ...previous.estimates], audit: [audit("Estimate", `Created ${estimate.number}`), ...previous.audit] })); showToast(`${estimate.number} saved with a tax-calculated total.`); return;
      }
      if (module === "books" && entity === "bill") {
        const vendor = data.parties.find(party => party.id === String(values.vendor) && party.type === "Vendor"); if (!vendor) throw new Error("Select a vendor from this workspace."); const billDate = new Date().toISOString().slice(0, 10); const dueDate = String(values.dueDate); if (dueDate < billDate) throw new Error("Bill due date cannot precede the bill date.");
        const taxType = String(values.taxType ?? "CGST_SGST") as "CGST_SGST" | "IGST" | "EXEMPT" | "ZERO_RATED"; const totals = calculateInvoiceTotals([{ quantity: 1, unitPrice: String(values.subtotal), taxRate: Number(values.taxRate ?? 18), taxType }]);
        const bill = { ...base, vendorId: vendor.id, number: String(values.number), vendor: vendor.name, description: String(values.description), billDate, dueDate, status: "Open" as const, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), taxType, total: formatMinorUnits(totals.totalMinor), paid: "0.00" };
        setData(previous => ({ ...previous, bills: [bill, ...previous.bills], audit: [audit("Bill", `Created ${bill.number}`), ...previous.audit] })); showToast(`${bill.number} recorded with calculated tax.`); return;
      }
      if (module === "books" && entity === "expense") {
        const taxType = String(values.taxType ?? "CGST_SGST") as "CGST_SGST" | "IGST" | "EXEMPT" | "ZERO_RATED"; const totals = calculateInvoiceTotals([{ quantity: 1, unitPrice: String(values.amount), taxRate: Number(values.taxRate ?? 18), taxType }]);
        const expense = { ...base, date: String(values.date), category: String(values.category || "Other"), description: String(values.description), submittedBy: "Workspace member", status: "Submitted" as const, amount: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), total: formatMinorUnits(totals.totalMinor) };
        setData(previous => ({ ...previous, expenses: [expense, ...previous.expenses], audit: [audit("Expense", `Submitted expense ${expense.description}`), ...previous.audit] })); showToast("Expense claim submitted for review with calculated GST."); return;
      }
      if (module === "books" && entity === "customer" || module === "crm" && entity === "account") {
        const name = String(values.name).trim();
        if (data.parties.some(party => party.name.toLowerCase() === name.toLowerCase())) throw new Error("A party with this name already exists; review the existing customer record.");
        const party = { ...base, name, type: "Customer" as const, email: String(values.email ?? ""), phone: String(values.phone ?? ""), gstin: String(values.gstin ?? ""), city: String(values.city ?? ""), balance: "0.00", paymentTerms: String(values.paymentTerms ?? "Net 30") };
        setData(previous => ({ ...previous, parties: [party, ...previous.parties], audit: [audit("Customer", `Created customer ${party.name}`), ...previous.audit] })); showToast(`${party.name} added to shared customer context.`); return;
      }
      if (module === "inventory" && entity === "item" || module === "books" && entity === "item") {
        const sku = String(values.sku).trim(); if (data.items.some(item => item.sku.toLowerCase() === sku.toLowerCase())) throw new Error("That SKU is already in use.");
        const item = { ...base, name: String(values.name), sku, kind: String(values.kind || "Product") as "Product" | "Service", unit: "pcs", hsnSac: String(values.hsnSac ?? ""), taxRate: 18, price: formatMinorUnits(parseMoneyToMinor(String(values.price))), cost: formatMinorUnits(parseMoneyToMinor(String(values.cost || "0"))), stock: Number(values.stock || 0), reorderPoint: Number(values.reorderPoint || 0) };
        setData(previous => ({ ...previous, items: [item, ...previous.items], audit: [audit("Item", `Created catalogue item ${item.sku}`), ...previous.audit] })); showToast(`${item.name} added to the shared catalogue.`); return;
      }
      if (module === "inventory" && entity === "warehouse") {
        const code = String(values.code).trim().toUpperCase(); if (data.warehouses.some(warehouse => warehouse.code.toUpperCase() === code)) throw new Error("Warehouse codes must be unique within this workspace.");
        const warehouse = { ...base, name: String(values.name).trim(), code, city: String(values.city).trim(), state: String(values.state).trim(), stateCode: String(values.stateCode).trim() };
        setData(previous => ({ ...previous, warehouses: [warehouse, ...previous.warehouses], audit: [audit("Warehouse", `Created warehouse ${warehouse.code}`), ...previous.audit] })); showToast(`${warehouse.name} added to Inventory.`); return;
      }
      if (module === "crm" && entity === "contact") {
        const account = data.parties.find(party => party.id === String(values.accountId) && party.type === "Customer"); if (!account) throw new Error("Select a customer account in this workspace."); const email = String(values.email).trim().toLowerCase(); if (data.contacts.some(contact => contact.email.toLowerCase() === email)) throw new Error("A CRM contact with this email already exists.");
        const contact = { ...base, name: String(values.name).trim(), email, phone: String(values.phone ?? ""), role: String(values.role ?? ""), accountId: account.id, account: account.name };
        setData(previous => ({ ...previous, contacts: [contact, ...previous.contacts], audit: [audit("CRM contact", `Created contact ${contact.name}`), ...previous.audit] })); showToast(`${contact.name} added to ${account.name}.`); return;
      }
      if (module === "crm" && entity === "activity") {
        const recordId = String(values.recordId ?? ""); const account = data.parties.find(party => party.id === recordId && party.type === "Customer"); const deal = data.deals.find(candidate => candidate.id === recordId); if (!account && !deal) throw new Error("Select an account or deal in this workspace.");
        const due = String(values.due ?? ""); if (!due) throw new Error("Set an activity date."); const activity = { ...base, type: String(values.type ?? "Task") as "Call" | "Email" | "Meeting" | "Task", subject: String(values.subject).trim(), record: account?.name ?? deal!.name, recordId, owner: "Workspace member", due, status: due < new Date().toISOString().slice(0, 10) ? "Completed" as const : "Upcoming" as const, notes: String(values.notes ?? "") };
        setData(previous => ({ ...previous, activities: [activity, ...previous.activities], audit: [audit("CRM activity", `Logged ${activity.type.toLowerCase()} for ${activity.record}`), ...previous.audit] })); showToast("CRM activity logged to this workspace."); return;
      }
      if (module === "crm" && entity === "lead") {
        if (values.email && data.leads.some(lead => lead.email.toLowerCase() === String(values.email).toLowerCase())) throw new Error("A lead with this email is already in the organisation.");
        const lead = { ...base, name: String(values.name), company: String(values.company), email: String(values.email ?? ""), source: String(values.source ?? "Website"), owner: String(values.owner ?? "Ananya Shah"), status: "New" as const, score: 35 };
        setData(previous => ({ ...previous, leads: [lead, ...previous.leads], audit: [audit("Lead", `Created lead ${lead.name}`), ...previous.audit] })); showToast(`${lead.name} added to CRM.`); return;
      }
      if (module === "crm" && entity === "deal") {
        const deal = { ...base, name: String(values.name), account: String(values.account), stage: "Qualification" as const, value: formatMinorUnits(parseMoneyToMinor(String(values.value))), probability: 20, owner: String(values.owner ?? "Ananya Shah"), closeDate: String(values.closeDate || new Date().toISOString().slice(0, 10)) };
        setData(previous => ({ ...previous, deals: [deal, ...previous.deals], audit: [audit("Deal", `Created deal ${deal.name}`), ...previous.audit] })); showToast(`${deal.name} added to the pipeline.`); return;
      }
      if (module === "crm" && entity === "handoff") {
        const deal = values.deal as DemoState["deals"][number];
        if (!deal?.id) throw new Error("The deal could not be loaded.");
        if (data.invoices.some(invoice => invoice.sourceDealId === deal.id)) throw new Error("This deal already has a Books draft invoice.");
        const customer = data.parties.find(party => party.name.toLowerCase() === deal.account.toLowerCase() && party.type === "Customer");
        const party = customer ?? { ...base, name: deal.account, type: "Customer" as const, email: "", phone: "", gstin: "", city: "", balance: "0.00", paymentTerms: "Net 30" };
        const totals = calculateInvoiceTotals([{ quantity: 1, unitPrice: deal.value, taxRate: 18, taxType: "CGST_SGST" }]);
        const invoice = { ...base, number: `INV-2026-${String(149 + data.invoices.length).padStart(4, "0")}`, customer: party.name, issuedOn: new Date().toISOString().slice(0, 10), dueOn: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), status: "Draft" as const, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), total: formatMinorUnits(totals.totalMinor), paid: "0.00", taxType: "CGST_SGST" as const, sourceDealId: deal.id };
        setData(previous => ({ ...previous, parties: customer ? previous.parties : [party, ...previous.parties], invoices: [invoice, ...previous.invoices], deals: previous.deals.map(record => record.id === deal.id ? { ...record, stage: "Won" as const, probability: 100 } : record), audit: [{ id: newId(), organisationId: orgContext.organisationId, actor: "Priya Menon", action: "created", entity: "Books handoff", entityId: invoice.id, occurredAt: stamp, summary: `Created ${invoice.number} from won deal ${deal.name}` }, ...previous.audit] })); showToast(`Books customer matched and ${invoice.number} created as a draft.`); return;
      }
      if (module === "crm" && entity === "lead from mail") {
        const selected = values.selected as DemoState["mail"][number];
        if (!selected) throw new Error("Select a message first.");
        if (data.leads.some(lead => lead.email.toLowerCase() === selected.from.toLowerCase())) throw new Error("A lead for this email address already exists.");
        const lead = { ...base, name: selected.fromName.split(" · ")[0] || selected.from, company: selected.fromName.split(" · ")[1] || "Unspecified", email: selected.from, source: "Connected mail", owner: "Ananya Shah", status: "New" as const, score: 30 };
        setData(previous => ({ ...previous, leads: [lead, ...previous.leads], audit: [audit("Lead", `Created lead from selected mail`), ...previous.audit] })); showToast("CRM lead created from selected message after duplicate check."); return;
      }
      if (module === "people" && entity === "employee") {
        if (data.employees.some(person => person.email.toLowerCase() === String(values.email).toLowerCase())) throw new Error("This employee email is already assigned.");
        const employee = { ...base, name: String(values.name), email: String(values.email), title: String(values.title || "Team member"), department: String(values.department || "Operations"), manager: String(values.manager || "Priya Menon"), status: "Active" as const, location: String(values.location || "Bengaluru"), salaryBand: "—" };
        setData(previous => ({ ...previous, employees: [employee, ...previous.employees], audit: [audit("Employee", `Added employee ${employee.name}`), ...previous.audit] })); showToast(`${employee.name} added to People.`); return;
      }
      if (module === "people" && entity === "attendance") {
        const employee = data.employees.find(person => person.id === String(values.employee)); if (!employee) throw new Error("Select an employee.");
        const status = String(values.status || "Present") as "Present" | "Remote" | "Absent" | "On leave";
        const record = { ...base, employeeId: employee.id, employee: employee.name, date: String(values.date), ...(values.checkIn ? { checkIn: String(values.checkIn) } : {}), ...(values.checkOut ? { checkOut: String(values.checkOut) } : {}), status, mode: String(values.mode || employee.location) };
        setData(previous => ({ ...previous, attendance: [record, ...previous.attendance], audit: [audit("Attendance", `Recorded ${status} for ${employee.name}`), ...previous.audit] })); showToast("Attendance event recorded in the local synthetic workspace."); return;
      }
      if (module === "people" && entity === "payroll-lite") {
        const employee = data.employees.find(person => person.id === String(values.employee)); const period = String(values.period ?? "");
        if (!employee || !/^\\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error("Select an employee and enter a valid YYYY-MM period.");
        const record = { ...base, employeeId: employee.id, period, grossBand: String(values.grossBand), status: "Estimate only · review required", currency: "INR" };
        setData(previous => ({ ...previous, payrollLite: [record, ...previous.payrollLite], audit: [audit("Payroll-lite estimate", `Prepared an indicative band for ${employee.name} (${period})`), ...previous.audit] })); showToast("Payroll-lite estimate saved. No statutory calculations, filing or payment were performed."); return;
      }
      if (module === "people" && entity === "leave request") {
        const from = String(values.from); const to = String(values.to); const days = Number(values.days);
        if (!from || !to || to < from || days <= 0 || days > 20) throw new Error("Check the leave dates and working-day count.");
        const employee = String(values.employee || "Aditi Kulkarni");
        const overlap = data.leaveRequests.some(request => request.employee === employee && request.status !== "Rejected" && request.from <= to && from <= request.to);
        if (overlap) throw new Error("This request overlaps a pending or approved leave record.");
        const request = { ...base, employee, type: String(values.type || "Casual leave"), from, to, days, status: "Pending" as const, approver: String(values.approver || "Priya Menon") };
        setData(previous => ({ ...previous, leaveRequests: [request, ...previous.leaveRequests], audit: [audit("Leave request", `Submitted leave request for ${request.employee}`), ...previous.audit] })); showToast("Leave request submitted; no balance is deducted until approval."); return;
      }
      if (module === "inventory" && entity === "movement") {
        const item = data.items.find(record => record.id === String(values.item) || record.name === String(values.item));
        const warehouse = data.warehouses.find(record => record.id === String(values.warehouse) || record.name === String(values.warehouse));
        if (!item || item.kind !== "Product" || item.sourceModule === "books") throw new Error("Select a tracked Inventory product.");
        if (!warehouse) throw new Error("Select an available warehouse.");
        const amount = Number(values.quantity); if (!Number.isFinite(amount) || amount <= 0) throw new Error("Quantity must be greater than zero.");
        const type = String(values.type || "Receipt"); const reference = String(values.reference || `MOV-${Date.now()}`); const reason = String(values.reason);
        if (type === "Transfer") {
          const destination = data.warehouses.find(record => record.id === String(values.destination)); if (!destination) throw new Error("Select a destination warehouse."); if (destination.id === warehouse.id) throw new Error("Source and destination warehouses must differ."); if (item.stock < amount) throw new Error("Transfer quantity exceeds total available stock.");
          const outgoing = { ...base, id: newId(), itemId: item.id, warehouseId: warehouse.id, item: item.name, warehouse: warehouse.name, type: "Transfer out" as const, quantity: -amount, reference, reason, occurredAt: stamp }; const incoming = { ...base, id: newId(), itemId: item.id, warehouseId: destination.id, item: item.name, warehouse: destination.name, type: "Transfer in" as const, quantity: amount, reference, reason, occurredAt: stamp };
          setData(previous => ({ ...previous, movements: [incoming, outgoing, ...previous.movements], audit: [audit("Stock transfer", `${amount} ${item.unit} moved from ${warehouse.name} to ${destination.name}`), ...previous.audit] })); showToast("Transfer posted as a balanced pair of stock ledger movements."); return;
        }
        const movementType = type as "Receipt" | "Issue" | "Adjustment"; const signed = movementType === "Issue" || movementType === "Adjustment" && String(values.adjustmentDirection) === "decrease" ? -amount : amount;
        if (item.stock + signed < 0) throw new Error("This movement would create negative stock. Movement was not recorded.");
        const movement = { ...base, itemId: item.id, warehouseId: warehouse.id, item: item.name, warehouse: warehouse.name, type: movementType, quantity: signed, reference, reason, occurredAt: stamp };
        setData(previous => ({ ...previous, items: previous.items.map(record => record.id === item.id ? { ...record, stock: record.stock + signed } : record), movements: [movement, ...previous.movements], audit: [audit("Stock movement", `${movementType} ${signed} ${item.unit} of ${item.name}`), ...previous.audit] })); showToast("Stock movement recorded with an audit entry."); return;
      }
      if (module === "inventory" && entity === "receipt") {
        const order = data.purchaseOrders.find(record => record.id === String(values.order) || record.number === String(values.order)); if (!order) throw new Error("Select a purchase order.");
        const quantity = Number(values.quantity); const remaining = order.ordered - order.received;
        if (quantity <= 0 || quantity > remaining) throw new Error("Receipt must be within the remaining purchase-order quantity.");
        const item = data.items.find(record => record.id === order.itemId && record.kind === "Product"); const warehouse = data.warehouses.find(record => record.id === order.warehouseId);
        if (!item || !warehouse) throw new Error("The purchase order needs a linked tracked item and warehouse.");
        const completed = order.received + quantity >= order.ordered;
        const movement = { ...base, itemId: item.id, warehouseId: warehouse.id, item: item.name, warehouse: warehouse.name, type: "Receipt" as const, quantity, reference: String(values.reference || `GRN-${Date.now()}`), reason: `Partial receipt for ${order.number}`, occurredAt: stamp };
        setData(previous => ({ ...previous, items: previous.items.map(record => record.id === item.id ? { ...record, stock: record.stock + quantity } : record), purchaseOrders: previous.purchaseOrders.map(record => record.id === order.id ? { ...record, received: record.received + quantity, status: completed ? "Received" as const : "Part received" as const } : record), movements: [movement, ...previous.movements], audit: [audit("Goods receipt", `Received ${quantity} units against ${order.number}`), ...previous.audit] })); showToast(`${quantity} units received; purchase order ${completed ? "closed" : "remains open"}.`); return;
      }
      if (module === "inventory" && entity === "purchase order") {
        const vendor = data.parties.find(party => party.id === String(values.vendor) && party.type === "Vendor"); const item = data.items.find(candidate => candidate.id === String(values.item) && candidate.sourceModule !== "books" && candidate.kind === "Product"); const warehouse = data.warehouses.find(candidate => candidate.id === String(values.warehouse));
        if (!vendor || !item || !warehouse) throw new Error("Select a vendor, tracked inventory product and receiving warehouse.");
        const ordered = Number(values.ordered); if (!Number.isFinite(ordered) || ordered <= 0) throw new Error("Ordered quantity must be positive.");
        const totals = calculateInvoiceTotals([{ quantity: ordered, unitPrice: item.cost, taxRate: item.taxRate, taxType: "CGST_SGST" }]);
        const order = { ...base, number: `PO-2026-${String(69 + data.purchaseOrders.length).padStart(3, "0")}`, vendorId: vendor.id, vendor: vendor.name, itemId: item.id, warehouseId: warehouse.id, expectedOn: String(values.expectedOn || ""), status: "Ordered" as const, total: formatMinorUnits(totals.totalMinor), received: 0, ordered };
        setData(previous => ({ ...previous, purchaseOrders: [order, ...previous.purchaseOrders], audit: [audit("Purchase order", `Created ${order.number}`), ...previous.audit] })); showToast(`${order.number} created.`); return;
      }
      if (module === "desk" && entity === "comment") {
        const ticket = data.tickets.find(candidate => candidate.id === String(values.ticketId));
        const body = String(values.body ?? "").trim();
        if (!ticket || !body) throw new Error("Select a ticket and write a reply before saving.");
        const comment = { ...base, ticketId: ticket.id, author: String(values.author ?? "Priya Menon"), body, kind: String(values.kind ?? "Reply") as "Reply" | "Internal note", occurredAt: stamp };
        setData(previous => ({ ...previous, comments: [comment, ...previous.comments], tickets: previous.tickets.map(record => record.id === ticket.id ? { ...record, updatedAt: stamp } : record), audit: [audit("Desk comment", `Added a ${comment.kind.toLowerCase()} to ${ticket.key}`), ...previous.audit] })); showToast(`Reply added to ${ticket.key}.`); return;
      }
      if (module === "desk" && entity === "ticket") {
        const ticket = { ...base, key: `SD-${285 + data.tickets.length}`, subject: String(values.subject), customer: String(values.customer), requester: String(values.requester), queue: String(values.queue || "Product support"), assignee: String(values.assignee || "Unassigned"), priority: String(values.priority || "Normal") as "Low" | "Normal" | "High" | "Urgent", status: "Open" as const, firstResponseDue: new Date(Date.now() + 4 * 3600000).toISOString(), resolutionDue: new Date(Date.now() + 48 * 3600000).toISOString(), updatedAt: stamp };
        setData(previous => ({ ...previous, tickets: [ticket, ...previous.tickets], audit: [audit("Ticket", `Created ${ticket.key}`), ...previous.audit] })); showToast(`${ticket.key} added to ${ticket.queue}.`); return;
      }
      if (module === "desk" && entity === "ticket from mail") {
        const selected = values.selected as DemoState["mail"][number]; if (!selected) throw new Error("Select a source email.");
        if (data.tickets.some(ticket => ticket.sourceMailId === selected.id)) throw new Error("A ticket from this email already exists.");
        const ticket = { ...base, key: `SD-${285 + data.tickets.length}`, subject: selected.subject, customer: selected.fromName.split(" · ")[1] || "Email requester", requester: selected.from, queue: "Unassigned", assignee: "Unassigned", priority: "Normal" as const, status: "Open" as const, firstResponseDue: new Date(Date.now() + 4 * 3600000).toISOString(), resolutionDue: new Date(Date.now() + 48 * 3600000).toISOString(), updatedAt: stamp, sourceMailId: selected.id };
        setData(previous => ({ ...previous, tickets: [ticket, ...previous.tickets], audit: [audit("Ticket", `Created ${ticket.key} from selected email`), ...previous.audit] })); showToast(`${ticket.key} created with a source-email reference.`); return;
      }
      if (module === "projects" && entity === "milestone") {
        const project = data.projects.find(candidate => candidate.id === String(values.project) || candidate.name === String(values.project));
        if (!project) throw new Error("Select a project in this workspace.");
        const milestone = { ...base, projectId: project.id, project: project.name, title: String(values.title), dueDate: String(values.dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)), status: String(values.status || "Planned") as "Planned" | "In progress" | "Complete", owner: String(values.owner || "") };
        setData(previous => ({ ...previous, milestones: [milestone, ...previous.milestones], audit: [audit("Milestone", `Created ${milestone.title} in ${milestone.project}`), ...previous.audit] })); showToast(`${milestone.title} added to ${milestone.project}.`); return;
      }
      if (module === "projects" && (entity === "task" || entity === "task from message")) {
        const sourceMessageId = String(values.sourceMessageId || "");
        if (sourceMessageId && data.tasks.some(task => (task as DemoState["tasks"][number] & { sourceMessageId?: string }).sourceMessageId === sourceMessageId)) throw new Error("A project task for this message already exists.");
        const selectedProject = data.projects.find(project => project.id === String(values.project) || project.name === String(values.project));
        const task = { ...base, key: `SOH-${219 + data.tasks.length}`, title: String(values.title), project: selectedProject?.name ?? String(values.project || "Meridian onboarding"), assignee: String(values.assignee || "Ananya Shah"), status: "Backlog" as const, priority: String(values.priority || "Medium") as "Low" | "Medium" | "High", dueDate: String(values.dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)), estimate: Number(values.estimate || 2), ...(selectedProject ? { projectId: selectedProject.id } : {}), ...(sourceMessageId ? { sourceMessageId } : {}) };
        setData(previous => ({ ...previous, tasks: [task, ...previous.tasks], audit: [audit("Task", `Created ${task.key}${sourceMessageId ? " from a selected Cliq message" : ""}`), ...previous.audit] })); showToast(`${task.key} created in ${task.project}.`); return;
      }
      if (module === "cliq" && entity === "message") {
        const message = { ...base, channel: String(values.channel), sender: "Priya Menon", text: String(values.text), occurredAt: stamp, threadCount: 0 };
        setData(previous => ({ ...previous, messages: [...previous.messages, message], audit: [audit("Message", `Added a message to #${message.channel}`), ...previous.audit] })); showToast("Message added to the local demo channel."); return;
      }
      if (module === "cliq" && entity === "channel") {
        const name = String(values.name || "").trim().replace(/^#/, "").toLowerCase().replace(/\s+/g, "-");
        if (!name) throw new Error("Enter a channel name.");
        if ([...data.channels, ...data.messages.map(message => ({ name: message.channel }))].some(channel => channel.name === name)) throw new Error(`The #${name} channel already exists.`);
        const channel = { ...base, name, visibility: String(values.visibility || "Public") as "Public" | "Private", topic: String(values.topic || ""), memberCount: 1 };
        setData(previous => ({ ...previous, channels: [channel, ...previous.channels], audit: [audit("Channel", `Created #${channel.name}`), ...previous.audit] })); showToast(`#${channel.name} created.`); return;
      }
      if (module === "mail" && entity === "send") {
        const message = { ...base, from: "priya@soho.example", fromName: "Priya Menon", subject: String(values.subject), preview: String(values.body || "Draft message").slice(0, 160), receivedAt: stamp, folder: "Drafts" as const, unread: false };
        setData(previous => ({ ...previous, mail: [message, ...previous.mail], audit: [audit("Mail draft", `Saved a draft: ${message.subject}`), ...previous.audit] })); showToast("Message saved as a draft. No external email was sent."); return;
      }
      if (module === "projects" && entity === "time entry") {
        const task = data.tasks.find(candidate => candidate.id === String(values.task) || candidate.key === String(values.task));
        const hours = Number(values.hours);
        if (!task || !Number.isFinite(hours) || hours <= 0) throw new Error("Select a task and enter a positive number of hours.");
        const entry = { ...base, taskId: task.id, task: task.title, user: "Priya Menon", hours, date: String(values.date || stamp.slice(0, 10)), notes: String(values.notes || ""), status: "Submitted" as const, billable: true };
        setData(previous => ({ ...previous, timeEntries: [entry, ...previous.timeEntries], audit: [audit("Time entry", `Submitted ${hours}h for ${task.title}`), ...previous.audit] })); showToast(`${hours}h submitted for ${task.title}.`); return;
      }
      if (module === "crm" && entity === "activity") { showToast(`Activity “${String(values.subject)}” added to the local CRM activity feed.`); return; }
      showToast(`${entity} is available through its module workflow.`);
    } catch (error) { showToast(error instanceof Error ? error.message : "Could not complete that workspace action."); }
  };
  const exportRows = (filename: string, rows: Record<string, unknown>[]) => {
    if (role === "viewer") { showToast("Exports require a role with explicit export permission."); return; }
    if (!rows.length) { showToast("There are no records to export."); return; }
    const download = () => {
      const columns = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
      const csv = [columns.map(safeCsv).join(","), ...rows.map(row => columns.map(column => safeCsv(row[column])).join(","))].join("\r\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url); showToast(`${filename} downloaded.`);
    };
    if (SERVER_MODE) {
      if (!membership) { showToast("Sign in to export workspace data."); return; }
      const prefix = filename.toLowerCase();
      const exportModule = prefix.startsWith("books") ? "books" : prefix.startsWith("crm") ? "crm" : prefix.startsWith("people") || prefix.startsWith("soho-attendance") ? "people" : prefix.startsWith("inventory") || prefix.startsWith("stock") || prefix.startsWith("purchase-order") ? "inventory" : prefix.startsWith("desk") ? "desk" : prefix.startsWith("projects") ? "projects" : prefix.startsWith("cliq") ? "cliq" : prefix.startsWith("mail") ? "mail" : prefix.startsWith("workspace-summary") ? "reports" : undefined;
      if (!exportModule) { showToast("This export does not have a server audit category and was not downloaded."); return; }
      const scope: ApiScope = { organisationId: membership.organisationId, workspaceId: membership.workspaceId, ...(membership.branchIds[0] ? { branchId: membership.branchIds[0] } : {}) };
      void apiClient.logBusinessExport(scope, exportModule, rows.length).then(download).catch(error => showToast(error instanceof Error ? error.message : "Export authorization or audit logging failed; no file was downloaded."));
      return;
    }
    download();
  };
  const actions: ScreenActions = { create, patch, toast: showToast, exportRows, openCreate: (module, entity) => setDialog({ module, entity }) };
  const openQuickCreate = () => { setQuickCreateOpen(true); setNotificationsOpen(false); };
  const openQuickAction = (module: ModuleKey, entity: string) => setDialog({ module, entity });

  const searchRecords = useMemo(() => {
    const records: { module: ModuleKey; title: string; detail: string; id: string }[] = [];
    if (allowed("books")) { scopedData.invoices.forEach(row => records.push({ module: "books", title: row.number, detail: `${row.customer} · ${money(row.total)}`, id: row.id })); scopedData.parties.forEach(row => records.push({ module: "books", title: row.name, detail: `${row.type} · ${row.city}`, id: row.id })); }
    if (allowed("crm")) { scopedData.leads.forEach(row => records.push({ module: "crm", title: row.name, detail: `${row.company} · ${row.status}`, id: row.id })); scopedData.contacts.forEach(row => records.push({ module: "crm", title: row.name, detail: `${row.account} · ${row.email}`, id: row.id })); scopedData.deals.forEach(row => records.push({ module: "crm", title: row.name, detail: `${row.account} · ${row.stage}`, id: row.id })); scopedData.activities.forEach(row => records.push({ module: "crm", title: row.subject, detail: `${row.record} · ${row.type}`, id: row.id })); }
    if (allowed("people")) scopedData.employees.forEach(row => records.push({ module: "people", title: row.name, detail: `${row.title} · ${row.department}`, id: row.id }));
    if (allowed("desk")) scopedData.tickets.forEach(row => records.push({ module: "desk", title: row.key, detail: row.subject, id: row.id }));
    if (allowed("projects")) scopedData.tasks.forEach(row => records.push({ module: "projects", title: row.key, detail: row.title, id: row.id }));
    if (allowed("inventory")) scopedData.items.forEach(row => records.push({ module: "inventory", title: row.name, detail: `${row.sku} · ${row.stock} on hand`, id: row.id }));
    if (allowed("mail")) scopedData.mail.forEach(row => records.push({ module: "mail", title: row.subject, detail: row.fromName, id: row.id }));
    return records;
  }, [scopedData, role]);
  const [serverSearchResults, setServerSearchResults] = useState<{ module: ModuleKey; title: string; detail: string; id: string }[]>([]);
  useEffect(() => {
    const query = searchText.trim();
    if (!SERVER_MODE || !searchOpen || query.length < 2 || !membership) { setServerSearchResults([]); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void apiClient.search(query, { organisationId: membership.organisationId, workspaceId: membership.workspaceId, ...(membership.branchIds[0] ? { branchId: membership.branchIds[0] } : {}) }).then(result => {
        if (cancelled) return;
        setServerSearchResults(result.data.map(record => { const data = record.data as Record<string, unknown>; const title = String(data.number ?? data.name ?? data.subject ?? data.key ?? record.entity); const detail = String(data.customer ?? data.company ?? data.status ?? data.title ?? record.entity); return { module: record.module, title, detail, id: record.id }; }));
      }).catch(error => { if (!cancelled) { setServerSearchResults([]); showToast(error instanceof Error ? error.message : "Search unavailable."); } });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [searchText, searchOpen, membership?.organisationId, membership?.workspaceId]);
  const searchResults = SERVER_MODE ? serverSearchResults : searchRecords.filter(record => `${record.title} ${record.detail}`.toLowerCase().includes(searchText.toLowerCase())).slice(0, 8);

  if (SERVER_MODE && authLoading) return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", color: "#61738c", fontSize: 12 }}>Checking your Soho workspace…</main>;
  if (SERVER_MODE && !apiSession) return <LoginScreen onLogin={session => { acceptSession(session); setAuthLoading(false); }} error={authError} />;
  if (SERVER_MODE && apiSession && !membership) return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20 }}><section className="card" style={{ maxWidth: 440, padding: 24 }}><h1 className="page-title">No workspace access</h1><p className="page-description">Your account is signed in but has no active organisation/workspace membership. Ask an organisation administrator to assign access.</p><button className="button" style={{ marginTop: 16 }} onClick={() => { void apiClient.logout().finally(() => { setApiSession(null); setAuthError(""); }); }}>Sign out</button></section></main>;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? "mobile-open" : ""}`} aria-label="Main navigation">
      <div className="brand"><div className="brand-mark">SO</div><div><div className="brand-name">soho one</div><div className="brand-sub">BUSINESS WORKSPACE</div></div><button className="icon-button" style={{ marginLeft: "auto" }} onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X /></button></div>
      <label className="side-section" htmlFor="organisation-select">Organisation</label><div style={{ position: "relative", margin: "0 2px 18px" }}><div className="org-switch" style={{ margin: 0, width: "100%" }}><div className="org-avatar">{orgId === "demo-soho-india" ? "SO" : "NO"}</div><div className="org-label"><strong>{orgContext.organisationName}</strong><span>{orgContext.workspaceName}</span></div><ChevronDown size={13} color="#8491a2" /></div><select id="organisation-select" className="select-control" value={orgId} onChange={event => { if (SERVER_MODE) { const selected = apiSession?.memberships.find(item => item.organisationId === event.target.value); if (selected) { setMembership(selected); setRole(selected.role); } } else setOrgId(event.target.value); setActive("home"); setMobileOpen(false); }} aria-label="Switch organisation" style={{ position: "absolute", inset: 0, width: "100%", opacity: 0, cursor: "pointer" }}>{SERVER_MODE ? apiSession?.memberships.map(item => <option value={item.organisationId} key={`${item.organisationId}-${item.workspaceId}`}>{item.organisationName} · {item.workspaceName}</option>) : <><option value="demo-soho-india">Soho One Demo Pvt. Ltd.</option><option value="demo-northstar">Northstar Operations (empty demo)</option></>}</select></div>
      {(["Main", "Workspace", "Admin"] as const).map(group => <div key={group}><div className="side-section" style={{ marginTop: group === "Main" ? 0 : 16 }}>{group === "Main" ? "Workspace" : group}</div><nav className="nav-list">{navItems.filter(item => item.group === group).map(item => <button key={item.id} className={`nav-item ${active === item.id ? "active" : ""}`} onClick={() => { setActive(item.id); setMobileOpen(false); }} aria-current={active === item.id ? "page" : undefined}><item.icon aria-hidden="true" /><span>{item.label}</span>{item.id === "desk" && scopedData.tickets.filter(ticket => ticket.priority === "Urgent" && !["Resolved", "Closed"].includes(ticket.status)).length > 0 && <span className="nav-count">1</span>}</button>)}</nav></div>)}
      <div className="sidebar-spacer" /><div className="sidebar-footer"><button className="nav-item" onClick={() => showToast("Help centre documentation is available in docs/.")}><CircleHelp /><span>Help & support</span></button><div className="user-switch"><div className="avatar">{displayInitials(SERVER_MODE ? apiSession?.user.name ?? "User" : "Priya Menon")}</div><div className="user-meta"><strong>{SERVER_MODE ? apiSession?.user.name : "Priya Menon"}</strong><span>{roles.find(item => item.id === effectiveRole)?.label}{SERVER_MODE ? " · authenticated" : " · local demo"}</span></div><button className="icon-button" aria-label="Profile and access information" onClick={() => setProfileOpen(open => !open)}><ChevronDown /></button></div>{profileOpen && <div className="card" style={{ position: "absolute", bottom: 75, left: 15, width: 228, padding: 12, zIndex: 50 }}>{SERVER_MODE ? <><div className="eyebrow">Authenticated access</div><div style={{ fontSize: 10, color: "#344c6c", overflowWrap: "anywhere" }}>{apiSession?.user.email}</div><div className="project-meta" style={{ marginTop: 8, lineHeight: 1.6 }}>Role and module access are loaded from the organisation membership; the API enforces every request.</div><button className="button small" style={{ marginTop: 8, width: "100%", justifyContent: "center" }} onClick={() => { setProfileOpen(false); void apiClient.logout().finally(() => { setApiSession(null); setMembership(null); setAuthError(""); }); }}><LogOut size={13} />Sign out</button></> : <><div className="eyebrow">Preview access role</div><select className="select-control" value={role} onChange={event => setRole(event.target.value as RoleKey)} style={{ width: "100%" }}>{roles.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select><div className="project-meta" style={{ marginTop: 8, lineHeight: 1.6 }}>Demo role preview only; this role picker is disabled in self-hosted server mode.</div><button className="button small" style={{ marginTop: 8, width: "100%", justifyContent: "center" }} onClick={() => { setProfileOpen(false); showToast("Demo session ended locally."); }}><LogOut size={13} />End demo</button></>}</div>}</div>
    </aside>
    {mobileOpen && <button aria-label="Close navigation overlay" onClick={() => setMobileOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 15, background: "rgba(12,27,48,.28)", border: 0 }} />}
    <div className="main-wrap">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu /></button><button className="search-trigger" onClick={() => { setSearchOpen(true); setSearchText(""); }}><Search /><span className="search-label">Search invoices, leads, employees, tasks…</span><span className="shortcut">⌘ K</span></button><div className="top-actions" style={{ position: "relative" }}><button className="quick-create" onClick={openQuickCreate}><Plus />Quick create</button><button className="icon-button" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={() => { setNotificationsOpen(value => !value); setQuickCreateOpen(false); }}><Bell /><span className="notification-dot" /></button>{notificationsOpen && <NotificationsPanel data={scopedData} onClose={() => setNotificationsOpen(false)} onOpen={module => { setActive(module); setMobileOpen(false); }} />}<button className="icon-button" aria-label="Organisation and workspace" aria-expanded={organisationMenuOpen} onClick={() => { if (SERVER_MODE) setOrganisationMenuOpen(value => !value); else showToast(`${orgContext.organisationName} · ${orgContext.workspaceName} · ${orgContext.role.replaceAll("_", " ")}`); }}><ShieldCheck /></button>{organisationMenuOpen && SERVER_MODE && apiSession && <div role="menu" aria-label="Your organisation workspaces" style={{ position: "absolute", top: 44, right: 0, zIndex: 40, width: 280, padding: 8, border: "1px solid #e3e8ef", borderRadius: 12, background: "white", boxShadow: "0 14px 35px rgba(15,42,90,.14)" }}>{apiSession.memberships.map((option, index) => <button key={`${option.organisationId}-${option.workspaceId}`} role="menuitem" className="panel-list-row" style={{ width: "100%", border: 0, background: "transparent", textAlign: "left", padding: 10, cursor: "pointer" }} onClick={() => { setMembership(option); setActive("home"); setOrganisationMenuOpen(false); }}><span><strong>{option.organisationName}</strong><span>{option.workspaceName} · {option.role.replaceAll("_", " ")}</span></span>{membership?.organisationId === option.organisationId && membership?.workspaceId === option.workspaceId ? <span className="tag">Current</span> : <span className="tag">Switch</span>}</button>)}</div>}</div></header>
      <main className="content" id="main-content">{orgId !== "demo-soho-india" && !SERVER_MODE && <div className="subtle-note" style={{ marginBottom: 17 }}><ShieldCheck /><div><strong>Empty organisation demo.</strong> This workspace has no seed records. Switch back to Soho One Demo to view synthetic Indian demo data.</div></div>}
        <Suspense fallback={<div className="card" role="status" style={{ padding: 24, color: "#61738c" }}>Loading this Soho module…</div>}>
        {active === "home" && <HomeScreen data={scopedData} actions={actions} />}
        {active === "books" && <BooksScreen data={scopedData} actions={actions} />}
        {active === "crm" && <CrmScreen data={scopedData} actions={actions} />}
        {active === "people" && <PeopleScreen data={scopedData} actions={actions} />}
        {active === "inventory" && <InventoryScreen data={scopedData} actions={actions} />}
        {active === "desk" && <DeskScreen data={scopedData} actions={actions} />}
        {active === "projects" && <ProjectsScreen data={scopedData} actions={actions} />}
        {active === "cliq" && <CliqScreen data={scopedData} actions={actions} />}
        {active === "mail" && <MailScreen data={scopedData} actions={actions} />}
        {active === "settings" && <SettingsScreen data={scopedData} actions={actions} serverMode={SERVER_MODE} {...(membership ? { scope: { organisationId: membership.organisationId, workspaceId: membership.workspaceId, ...(membership.branchIds[0] ? { branchId: membership.branchIds[0] } : {}) } } : {})} />}
        {active === "reports" && <ReportsScreen data={scopedData} actions={actions} />}
        {active === "calendar" && <CalendarScreen data={scopedData} />}
        {active === "files" && <FilesScreen actions={actions} />}
        </Suspense>
      </main>
    </div>
    {dialog && <RecordDialog module={dialog.module} entity={dialog.entity} data={scopedData} onClose={() => setDialog(null)} onSave={values => { create(dialog.module, dialog.entity, values); setDialog(null); }} />}
    {quickCreateOpen && <QuickCreatePanel active={active} onClose={() => setQuickCreateOpen(false)} onOpen={openQuickAction} />}
    {searchOpen && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSearchOpen(false); }}><section className="modal" role="dialog" aria-modal="true" aria-label="Global search" style={{ maxWidth: 620, alignSelf: "start", marginTop: "10vh", padding: 12 }}><label className="field-search" style={{ width: "100%", height: 43 }}><Search /><input autoFocus value={searchText} onChange={event => setSearchText(event.target.value)} placeholder="Search authorised workspace records…" aria-label="Search authorised workspace records" /><button className="icon-button" style={{ width: 25, height: 25 }} onClick={() => setSearchOpen(false)} aria-label="Close search"><X /></button></label><div style={{ padding: "9px 2px 4px" }}>{searchText.trim() === "" ? <div className="empty-state" style={{ padding: 22 }}>Search is scoped to your current organisation and visible modules. Try a customer, invoice, ticket or task.</div> : searchResults.length === 0 ? <div className="empty-state">No authorised records matched “{searchText}”.</div> : searchResults.map(result => <button key={`${result.module}-${result.id}`} className="panel-list-row" style={{ width: "100%", border: 0, background: "transparent", textAlign: "left", cursor: "pointer", padding: "11px 8px" }} onClick={() => { setActive(result.module); setSearchOpen(false); }}><span><strong>{result.title}</strong><span>{result.detail}</span></span><span className="tag">{moduleNames[result.module]}</span></button>)}</div><div className="project-meta" style={{ padding: "8px 8px 2px" }}>Press Esc to close · ⌘K to open</div></section></div>}
    {toast && <div className="toast" role="status">{toast}</div>}
    {SERVER_MODE && <button className="button" style={{ position: "fixed", right: 18, bottom: 18, zIndex: 25, boxShadow: "0 8px 24px rgba(15,42,90,.18)" }} onClick={() => setAccountSecurityOpen(true)}><ShieldCheck size={14} />Account security</button>}
    {accountSecurityOpen && <AccountSecurityModal mfaEnabled={apiSession?.mfaEnabled ?? false} mfaRequired={apiSession?.mfaRequired ?? false} onClose={() => setAccountSecurityOpen(false)} onPasswordChanged={() => { setAccountSecurityOpen(false); setApiSession(null); setMembership(null); setAuthError("Security settings changed. Sign in again."); setAuthLoading(false); }} />}
  </div>;
}

function ReportsScreen({ data, actions }: { data: DemoState; actions: ScreenActions }) {
  return <><PageTitle eyebrow="Shared workspace" title="Reports" description="Operational summaries from module-owned business records." actions={<button className="button" onClick={() => actions.exportRows("workspace-summary.csv", [{ invoices: data.invoices.length, leads: data.leads.length, employees: data.employees.length, openTickets: data.tickets.filter(ticket => !["Resolved", "Closed"].includes(ticket.status)).length, activeProjects: data.projects.length }])}><FileText />Export summary</button>} /><div className="grid report-grid">{[{ title: "Books", value: `${data.invoices.length} invoices`, detail: "Receivables, payables, sales, expenses and GST-oriented summaries." }, { title: "CRM", value: `${data.deals.length} deals`, detail: "Weighted pipeline, stage ageing and sales activity." }, { title: "People", value: `${data.employees.length} employees`, detail: "Headcount, attendance, leave and payroll-lite estimates." }, { title: "Inventory", value: `${data.items.length} catalogue items`, detail: "Stock ledger, valuation and reorder signals." }, { title: "Desk", value: `${data.tickets.length} tickets`, detail: "Backlog, SLA attention, first response and resolution metrics." }, { title: "Projects", value: `${data.projects.length} projects`, detail: "Task status, overdue work, milestones and approved time." }].map(item => <div className="card report-card" key={item.title}><h3>{item.title}</h3><div className="report-kpi">{item.value}</div><p>{item.detail}</p><button className="text-link" onClick={() => actions.toast(`${item.title} report opened.`)}>Open report <ArrowRight /></button></div>)}</div></>;
}
function CalendarScreen({ data }: { data: DemoState }) {
  const events = [...data.leaveRequests.map(request => ({ id: request.id, date: request.from, label: `${request.employee} · ${request.type}`, kind: "Leave" })), ...data.tasks.map(task => ({ id: task.id, date: task.dueDate, label: `${task.key} · ${task.title}`, kind: "Task due" }))].sort((a, b) => a.date.localeCompare(b.date));
  return <><PageTitle eyebrow="Shared workspace" title="Calendar" description="A permission-aware calendar view for tasks, leave and shared milestones." /><section className="card table-card"><div className="table-card-header"><div><h2 className="card-title">Upcoming work</h2><p className="card-subtitle">Sample dates are rendered in the organisation's Asia/Kolkata timezone.</p></div></div>{events.length === 0 ? <div className="empty-state">No upcoming calendar entries.</div> : <div className="panel-list" style={{ padding: "0 18px" }}>{events.map(event => <div className="panel-list-row" key={event.id}><span><strong>{event.label}</strong><span>{event.date}</span></span><StatusPill value={event.kind} /></div>)}</div>}</section></>;
}
function FilesScreen({ actions }: { actions: ScreenActions }) {
  return <><PageTitle eyebrow="Shared workspace" title="Files" description="Attachments are designed to live in organisation-scoped object storage, not in database rows." actions={<button className="button primary" onClick={() => actions.toast("File upload requires configured S3-compatible storage, size limits and access policy.")}>Upload file</button>} /><div className="grid report-grid">{[{ title: "Invoice documents", detail: "PDF-ready invoices and customer attachments." }, { title: "People documents", detail: "Restricted employee files and reviewed payslip outputs." }, { title: "Project files", detail: "Project documents with membership-based access." }].map(item => <div className="card report-card" key={item.title}><h3>{item.title}</h3><p>{item.detail}</p><StatusPill value="Storage not configured" tone="orange" /></div>)}</div><div style={{ marginTop: 14 }} className="subtle-note"><FolderOpen /><div><strong>Safe file boundary:</strong> production upload/download paths need tenant-scoped authorization, generated storage keys, content type/size checks and safe download headers.</div></div></>;
}
