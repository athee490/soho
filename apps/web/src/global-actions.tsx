import { Bell, Boxes, BriefcaseBusiness, CalendarClock, CheckCircle2, ContactRound, FileText, Headphones, Mail, MessageCircle, Plus, ReceiptIndianRupee, Settings2, UsersRound, X } from "lucide-react";
import type { DemoState, ModuleKey } from "@soho/contracts";
import { StatusPill } from "./components";

type QuickCreateProps = {
  active: ModuleKey;
  onOpen: (module: ModuleKey, entity: string) => void;
  onClose: () => void;
};

type QuickAction = { module: ModuleKey; entity: string; label: string; detail: string; icon: typeof Plus };

const primaryActions: QuickAction[] = [
  { module: "books", entity: "invoice", label: "Invoice", detail: "Bill a customer with GST-aware totals", icon: ReceiptIndianRupee },
  { module: "crm", entity: "lead", label: "Lead", detail: "Capture a prospect in the CRM pipeline", icon: ContactRound },
  { module: "desk", entity: "ticket", label: "Support ticket", detail: "Create a ticket and start its SLA clock", icon: Headphones },
  { module: "projects", entity: "task", label: "Project task", detail: "Add assigned work to a project board", icon: BriefcaseBusiness },
];

const secondaryActions: QuickAction[] = [
  { module: "books", entity: "customer", label: "Customer", detail: "Add a shared Books and CRM account", icon: UsersRound },
  { module: "inventory", entity: "item", label: "Inventory item", detail: "Add a product to the shared catalogue", icon: Boxes },
  { module: "people", entity: "leave request", label: "Leave request", detail: "Submit a request for review", icon: CalendarClock },
  { module: "cliq", entity: "message", label: "Message", detail: "Post a message to a team channel", icon: MessageCircle },
  { module: "mail", entity: "compose", label: "Mail draft", detail: "Save a connected-mail draft", icon: Mail },
];

function actionClass(action: QuickAction, active: ModuleKey) {
  return `quick-action ${action.module === active ? "active" : ""}`;
}

export function QuickCreatePanel({ active, onOpen, onClose }: QuickCreateProps) {
  const choose = (action: QuickAction) => {
    onClose();
    onOpen(action.module, action.entity);
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal quick-create-modal" role="dialog" aria-modal="true" aria-labelledby="quick-create-title">
      <div className="modal-head"><div><div className="eyebrow">Workspace action</div><h2 id="quick-create-title">Quick create</h2><p>Start a record without leaving the current workspace.</p></div><button className="icon-button" onClick={onClose} aria-label="Close quick create"><X /></button></div>
      <div className="quick-create-section"><div className="quick-create-heading"><span>Common actions</span><span className="tag">Permission checked on save</span></div><div className="quick-action-grid">{primaryActions.map(action => { const Icon = action.icon; return <button key={`${action.module}-${action.entity}`} className={actionClass(action, active)} onClick={() => choose(action)}><span className="quick-action-icon"><Icon /></span><span><strong>{action.label}</strong><small>{action.detail}</small></span></button>; })}</div></div>
      <div className="quick-create-section"><div className="quick-create-heading"><span>More workspace records</span></div><div className="quick-action-grid">{secondaryActions.map(action => { const Icon = action.icon; return <button key={`${action.module}-${action.entity}`} className={actionClass(action, active)} onClick={() => choose(action)}><span className="quick-action-icon"><Icon /></span><span><strong>{action.label}</strong><small>{action.detail}</small></span></button>; })}</div></div>
      <div className="subtle-note" style={{ marginTop: 16 }}><Settings2 /><div><strong>Guardrail:</strong> actions are opened in the existing module dialog, so module permissions, validation, audit entries and organisation scope remain in one place.</div></div>
    </section>
  </div>;
}

type NotificationItem = { id: string; title: string; detail: string; module: ModuleKey; tone: "blue" | "orange" | "red" | "green" };

type NotificationsProps = { data: DemoState; onClose: () => void; onOpen: (module: ModuleKey) => void };

export function NotificationsPanel({ data, onClose, onOpen }: NotificationsProps) {
  const items: NotificationItem[] = [
    ...data.tickets.filter(ticket => ticket.priority === "Urgent" && !["Resolved", "Closed"].includes(ticket.status)).map(ticket => ({ id: ticket.id, title: `${ticket.key} needs attention`, detail: `${ticket.subject} · ${ticket.assignee}`, module: "desk" as const, tone: "red" as const })),
    ...data.leaveRequests.filter(request => request.status === "Pending").map(request => ({ id: request.id, title: "Leave request to review", detail: `${request.employee} · ${request.from}–${request.to}`, module: "people" as const, tone: "orange" as const })),
    ...data.invoices.filter(invoice => invoice.status === "Overdue").map(invoice => ({ id: invoice.id, title: `${invoice.number} is overdue`, detail: `${invoice.customer} · ₹${invoice.total}`, module: "books" as const, tone: "orange" as const })),
    ...data.audit.slice(0, 3).map(event => ({ id: event.id, title: event.summary, detail: `${event.actor} · ${new Date(event.occurredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`, module: "home" as const, tone: "blue" as const })),
  ].slice(0, 8);
  return <div className="notification-popover" role="dialog" aria-label="Notifications"><div className="notification-head"><div><div className="eyebrow">Workspace updates</div><h2>Notifications</h2><p>Signals from your current organisation.</p></div><button className="icon-button" onClick={onClose} aria-label="Close notifications"><X /></button></div>{items.length === 0 ? <div className="empty-state"><CheckCircle2 /><p>You are all caught up.</p></div> : <div className="notification-list">{items.map(item => <button key={item.id} className="notification-item" onClick={() => { onClose(); onOpen(item.module); }}><span className={`notification-icon ${item.tone}`}><Bell /></span><span><strong>{item.title}</strong><small>{item.detail}</small></span><StatusPill value={item.module === "home" ? "Activity" : item.module} /></button>)}</div>}<div className="notification-foot"><FileText size={14} />Notifications are scoped to visible records in this workspace.</div></div>;
}
