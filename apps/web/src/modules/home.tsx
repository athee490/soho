import { ArrowDownRight, ArrowRight, ArrowUpRight, BriefcaseBusiness, CircleDollarSign, ClipboardCheck, Clock3, FileText, Headphones, PackageCheck, Plus, UsersRound } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DemoState } from "@soho/contracts";
import { ActivityLine, CardHeading, DataTable, MetricCard, PageTitle, StatusPill } from "../components";
import type { ScreenActions } from "./types";

const revenue = [
  { month: "Jul", revenue: 3.2, expenses: 2.1 }, { month: "Aug", revenue: 3.8, expenses: 2.5 }, { month: "Sep", revenue: 3.5, expenses: 2.4 }, { month: "Oct", revenue: 4.4, expenses: 2.7 }, { month: "Nov", revenue: 4.1, expenses: 2.6 }, { month: "Dec", revenue: 5.2, expenses: 3.0 },
];
const inr = (value: string | number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(value));

export function HomeScreen({ data, actions }: { data: DemoState; actions: ScreenActions }) {
  const outstanding = data.invoices.reduce((sum, item) => sum + Math.max(Number(item.total) - Number(item.paid), 0), 0);
  const weightedPipeline = data.deals.filter(deal => deal.stage !== "Won" && deal.stage !== "Lost").reduce((sum, deal) => sum + Number(deal.value) * deal.probability / 100, 0);
  const openTickets = data.tickets.filter(ticket => !["Resolved", "Closed"].includes(ticket.status)).length;
  const dueTasks = data.tasks.filter(task => task.status !== "Done").length;
  const recentInvoices = [...data.invoices].sort((a, b) => b.issuedOn.localeCompare(a.issuedOn)).slice(0, 4);
  return <>
    <PageTitle eyebrow="Wednesday, 16 December 2026 · Bengaluru" title="Good morning, Priya" description="A clear view of the work moving across your organisation." actions={<><button className="button" onClick={() => actions.toast("Workspace activity report is ready to export.")}><ArrowDownRight />Export</button><button className="button primary" onClick={() => actions.openCreate("books", "invoice")}><Plus />New invoice</button></>} />
    <div className="grid metric-grid">
      <MetricCard label="Receivables" value={inr(outstanding)} delta="8.4%" note="vs. previous month" icon={CircleDollarSign} tone="blue" />
      <MetricCard label="Weighted pipeline" value={inr(weightedPipeline)} delta="12.1%" note="across open deals" icon={BriefcaseBusiness} tone="purple" />
      <MetricCard label="Open support tickets" value={String(openTickets).padStart(2, "0")} note="1 ticket nearing SLA" icon={Headphones} tone="orange" />
      <MetricCard label="Tasks in progress" value={String(dueTasks).padStart(2, "0")} note="Across 3 active projects" icon={ClipboardCheck} tone="green" />
    </div>
    <div className="grid dashboard-grid">
      <section className="card section-card"><CardHeading title="Revenue & expenses" subtitle="Monthly movement · ₹ lakh" action={<button className="text-link" onClick={() => actions.toast("Financial reports are available in Reports.")}>View report <ArrowRight /></button>} /><div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><LineChart data={revenue} margin={{ left: -20, right: 8, top: 4, bottom: 0 }}><CartesianGrid vertical={false} strokeDasharray="3 4" /><XAxis dataKey="month" tickLine={false} axisLine={false} /><YAxis tickLine={false} axisLine={false} tickFormatter={value => `₹${value}`} /><Tooltip formatter={(value) => [`₹${value}L`, ""]} contentStyle={{ border: "1px solid #e7ebf0", borderRadius: 8, fontSize: 10 }} /><Line type="monotone" dataKey="revenue" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3, fill: "#2563eb", strokeWidth: 0 }} activeDot={{ r: 5 }} /><Line type="monotone" dataKey="expenses" stroke="#91a3be" strokeWidth={2} strokeDasharray="4 4" dot={false} /></LineChart></ResponsiveContainer></div><div style={{ display: "flex", gap: 16, marginTop: 5, color: "#8592a3", fontSize: 9 }}><span><i style={{ display: "inline-block", background: "#2563eb", width: 7, height: 7, borderRadius: 10, marginRight: 6 }} />Revenue</span><span><i style={{ display: "inline-block", background: "#91a3be", width: 7, height: 7, borderRadius: 10, marginRight: 6 }} />Expenses</span><span style={{ marginLeft: "auto" }}>December revenue <strong style={{ color: "#1c3559" }}>₹5.2L</strong></span></div></section>
      <section className="card section-card"><CardHeading title="Needs your attention" subtitle="A few items to keep moving" action={<button className="text-link" onClick={() => actions.toast("Showing all organisation tasks.")}>See all <ArrowRight /></button>} /><div className="panel-list">
        <button className="panel-list-row" onClick={() => actions.openCreate("books", "payment")}><span><strong>4 invoices awaiting payment</strong><span>₹3,27,160 outstanding</span></span><StatusPill value="Follow up" tone="orange" /></button>
        <button className="panel-list-row" onClick={() => actions.patch("tickets", "ticket-3", { status: "In progress", assignee: "Kabir Iyer" })}><span><strong>Urgent access ticket</strong><span>SD-282 · First response target passed</span></span><StatusPill value="Urgent" tone="red" /></button>
        <button className="panel-list-row" onClick={() => actions.openCreate("people", "leave request")}><span><strong>Leave request to review</strong><span>Aditi Kulkarni · 22–24 Dec</span></span><StatusPill value="Pending" tone="orange" /></button>
        <button className="panel-list-row" onClick={() => actions.toast("Reorder view opened.")}><span><strong>2 items below reorder point</strong><span>USB-C docking station · Bengaluru HQ</span></span><PackageCheck size={15} color="#8392a5" /></button>
      </div></section>
    </div>
    <div className="grid split-bottom">
      <section className="card table-card"><div className="table-card-header"><div><h2 className="card-title">Recent invoices</h2><p className="card-subtitle">Latest customer billing activity</p></div><button className="text-link" onClick={() => actions.toast("Open Soho Books from the sidebar to view all invoices.")}>All invoices <ArrowRight /></button></div><DataTable rows={recentInvoices} columns={[
        { key: "number", title: "Invoice", render: row => <><span className="cell-primary">{row.number}</span><span className="cell-secondary">Issued {row.issuedOn}</span></> },
        { key: "customer", title: "Customer", render: row => <span className="cell-primary">{row.customer}</span> },
        { key: "total", title: "Amount", render: row => <span className="cell-primary">{inr(row.total)}</span> },
        { key: "status", title: "Status", render: row => <StatusPill value={row.status} /> },
      ]} />
      </section>
      <section className="card section-card"><CardHeading title="Latest activity" subtitle="Across your business workspace" action={<button className="text-link" onClick={() => actions.toast("Audit history is available in Settings → Audit history.")}>History <ArrowRight /></button>} />
        <div className="activity-list"><ActivityLine icon={ArrowUpRight} title="Ananya Shah" detail="moved Meridian workspace rollout to Proposal" time="2h" /><ActivityLine icon={FileText} title="Invoice INV-2026-0148" detail="was sent to Aarav Systems" time="3h" tone="green" /><ActivityLine icon={UsersRound} title="Leave request" detail="submitted by Aditi Kulkarni" time="4h" tone="orange" /><ActivityLine icon={Clock3} title="SD-284" detail="updated by Kabir Iyer" time="5h" tone="purple" /></div>
      </section>
    </div>
  </>;
}
