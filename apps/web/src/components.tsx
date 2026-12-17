import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { DataTable, StatusPill, type Tone } from "@soho/ui";

export { Button, DateField, Dialog, EmptyState, ErrorState, IconButton, LoadingState, Menu, MenuItem, MoneyField, SelectField, StatusPill, TextAreaField, TextField, Toast, DataTable } from "@soho/ui";
export type { Column, Tone } from "@soho/ui";

export function PageTitle({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return <div className="page-heading"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1 className="page-title">{title}</h1>{description && <p className="page-description">{description}</p>}</div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}

export function CardHeading({ title, subtitle, action }: { title: string; subtitle?: string | undefined; action?: ReactNode | undefined }) {
  return <div className="card-heading"><div><h2 className="card-title">{title}</h2>{subtitle && <p className="card-subtitle">{subtitle}</p>}</div>{action}</div>;
}

export function MetricCard({ label, value, delta, note, icon: Icon, tone = "blue" }: { label: string; value: string; delta?: string; note?: string; icon: LucideIcon; tone?: Tone }) {
  return <div className="card metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}><Icon aria-hidden="true" /></span></div><div className="metric-value">{value}</div><div className="metric-foot">{delta && <span className="trend-up">{delta}</span>} {note}</div></div>;
}

export function Panel({ title, subtitle, action, children, className = "" }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card section-card ${className}`}><CardHeading title={title} subtitle={subtitle} action={action} />{children}</section>;
}

export function MiniStat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="mini-stat"><div className="mini-stat-label">{label}</div><div className="mini-stat-value">{value}</div>{note && <div className="mini-stat-note">{note}</div>}</div>;
}

export function ActivityLine({ icon: Icon, title, detail, time, tone = "blue" }: { icon: LucideIcon; title: string; detail: string; time: string; tone?: Tone }) {
  return <div className="activity-item"><div className={`activity-marker ${tone}`}><Icon aria-hidden="true" /></div><div className="activity-copy"><strong>{title}</strong> {detail}</div><time className="activity-time">{time}</time></div>;
}

export function Callout({ children }: { children: ReactNode }) {
  return <div className="subtle-note"><span aria-hidden="true">i</span><div>{children}</div></div>;
}

export function PageSection({ children, columns = 1 }: { children: ReactNode; columns?: 1 | 2 | 3 }) {
  return <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{children}</div>;
}
