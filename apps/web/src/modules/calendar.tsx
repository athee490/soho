import type { DemoState } from "@soho/contracts";
import { PageTitle, StatusPill } from "../components";

export function CalendarScreen({ data }: { data: DemoState }) {
  const events = [...data.leaveRequests.map(request => ({ id: request.id, date: request.from, label: `${request.employee} · ${request.type}`, kind: "Leave" })), ...data.tasks.map(task => ({ id: task.id, date: task.dueDate, label: `${task.key} · ${task.title}`, kind: "Task due" }))].sort((a, b) => a.date.localeCompare(b.date));
  return <><PageTitle eyebrow="Shared workspace" title="Calendar" description="A permission-aware calendar view for tasks, leave and shared milestones." /><section className="card table-card"><div className="table-card-header"><div><h2 className="card-title">Upcoming work</h2><p className="card-subtitle">Sample dates are rendered in the organisation's Asia/Kolkata timezone.</p></div></div>{events.length === 0 ? <div className="empty-state">No upcoming calendar entries.</div> : <div className="panel-list" style={{ padding: "0 18px" }}>{events.map(event => <div className="panel-list-row" key={event.id}><span><strong>{event.label}</strong><span>{event.date}</span></span><StatusPill value={event.kind} /></div>)}</div>}</section></>;
}
