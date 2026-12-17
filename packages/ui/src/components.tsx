import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

export type Tone = "green" | "blue" | "orange" | "red" | "purple" | "neutral";
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "md" | "sm";

export function Button({ variant = "secondary", size = "md", type = "button", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  const classes = ["button", variant === "primary" ? "primary" : "", variant === "ghost" ? "ghost" : "", variant === "danger" ? "danger" : "", size === "sm" ? "small" : "", className].filter(Boolean).join(" ");
  return <button {...props} type={type} className={classes} />;
}

export function IconButton({ label, className = "", type = "button", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return <button {...props} type={type} className={["icon-button", className].filter(Boolean).join(" ")} aria-label={label}>{children}</button>;
}

type FieldCommon = { label: string; hint?: string | undefined; error?: string | undefined; id?: string | undefined; required?: boolean | undefined; className?: string | undefined; controlClassName?: string | undefined };
type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & FieldCommon & { prefix?: ReactNode; suffix?: ReactNode };

function useFieldId(explicitId?: string) {
  const generated = useId().replaceAll(":", "");
  return explicitId ?? `soho-field-${generated}`;
}

function FieldLabel({ htmlFor, label, required }: { htmlFor: string; label: string; required?: boolean | undefined }) {
  return <label className="ui-field-label" htmlFor={htmlFor}>{label}{required && <span className="ui-required" aria-hidden="true"> *</span>}</label>;
}

function FieldMessages({ id, hint, error }: { id: string; hint?: string | undefined; error?: string | undefined }) {
  return <>
    {hint && <span className="ui-field-hint" id={`${id}-hint`}>{hint}</span>}
    {error && <span className="ui-field-error" id={`${id}-error`} role="alert">{error}</span>}
  </>;
}

export function TextField({ label, hint, error, id: providedId, required, className = "", controlClassName = "", prefix, suffix, "aria-describedby": externalDescription, ...inputProps }: TextFieldProps) {
  const id = useFieldId(providedId);
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : "", externalDescription ?? ""].filter(Boolean).join(" ") || undefined;
  const control = <input {...inputProps} id={id} required={required} aria-invalid={error ? true : inputProps["aria-invalid"]} aria-describedby={describedBy} className={["ui-input", controlClassName].filter(Boolean).join(" ")} />;
  return <div className={["form-field", "ui-field", className].filter(Boolean).join(" ")}>
    <FieldLabel htmlFor={id} label={label} required={required} />
    {prefix || suffix ? <div className="ui-input-affix">{prefix && <span aria-hidden="true">{prefix}</span>}{control}{suffix && <span aria-hidden="true">{suffix}</span>}</div> : control}
    <FieldMessages id={id} hint={hint} error={error} />
  </div>;
}

export function DateField(props: Omit<TextFieldProps, "type" | "prefix" | "suffix">) {
  return <TextField {...props} type="date" />;
}

export function MoneyField({ currency = "₹", ...props }: Omit<TextFieldProps, "type" | "prefix" | "suffix"> & { currency?: string }) {
  return <TextField {...props} type="number" min={0} step="0.01" inputMode="decimal" prefix={currency} />;
}

type SelectOption = string | { value: string; label: string };
type SelectFieldProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> & FieldCommon & { options: SelectOption[]; placeholder?: string | undefined };
export function SelectField({ label, hint, error, id: providedId, required, className = "", controlClassName = "", options, placeholder, "aria-describedby": externalDescription, ...selectProps }: SelectFieldProps) {
  const id = useFieldId(providedId);
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : "", externalDescription ?? ""].filter(Boolean).join(" ") || undefined;
  return <div className={["form-field", "ui-field", className].filter(Boolean).join(" ")}>
    <FieldLabel htmlFor={id} label={label} required={required} />
    <select {...selectProps} id={id} required={required} aria-invalid={error ? true : selectProps["aria-invalid"]} aria-describedby={describedBy} className={["select-control", "ui-input", controlClassName].filter(Boolean).join(" ")}>
      {placeholder && <option value="">{placeholder}</option>}
      {options.map(option => { const value = typeof option === "string" ? option : option.value; const text = typeof option === "string" ? option : option.label; return <option key={value} value={value}>{text}</option>; })}
    </select>
    <FieldMessages id={id} hint={hint} error={error} />
  </div>;
}

type TextAreaFieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id"> & FieldCommon;
export function TextAreaField({ label, hint, error, id: providedId, required, className = "", controlClassName = "", "aria-describedby": externalDescription, ...textareaProps }: TextAreaFieldProps) {
  const id = useFieldId(providedId);
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : "", externalDescription ?? ""].filter(Boolean).join(" ") || undefined;
  return <div className={["form-field", "ui-field", className].filter(Boolean).join(" ")}>
    <FieldLabel htmlFor={id} label={label} required={required} />
    <textarea {...textareaProps} id={id} required={required} aria-invalid={error ? true : textareaProps["aria-invalid"]} aria-describedby={describedBy} className={["ui-input", controlClassName].filter(Boolean).join(" ")} />
    <FieldMessages id={id} hint={hint} error={error} />
  </div>;
}

export function StatusPill({ value, tone }: { value: string; tone?: Tone }) {
  const derived = tone ?? (/(paid|approved|active|resolved|done|on track|won|received)/i.test(value) ? "green" : /(overdue|urgent|rejected|lost|at risk)/i.test(value) ? "red" : /(pending|draft|backlog|new|ordered)/i.test(value) ? "orange" : /(in progress|sent|qualified|proposal|review)/i.test(value) ? "blue" : "neutral");
  return <span className={`status ${derived}`}>{value}</span>;
}

export type Column<T> = { key: string; title: string; render: (row: T) => ReactNode; align?: "right" };
export function DataTable<T extends { id: string }>({ rows, columns, empty = "No records yet.", caption = "Records", onSelect }: { rows: T[]; columns: Column<T>[]; empty?: string; caption?: string; onSelect?: (row: T) => void }) {
  if (rows.length === 0) return <EmptyState description={empty} />;
  return <div className="table-wrap"><table className="ui-data-table"><caption className="ui-visually-hidden">{caption}</caption><thead><tr>{columns.map(column => <th scope="col" key={column.key} style={column.align ? { textAlign: column.align } : undefined}>{column.title}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id} onClick={onSelect ? () => onSelect(row) : undefined} onKeyDown={onSelect ? event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(row); } } : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={onSelect ? `Open ${caption.toLowerCase()} row` : undefined} style={onSelect ? { cursor: "pointer" } : undefined}>{columns.map(column => <td key={column.key} style={column.align ? { textAlign: column.align } : undefined}>{column.render(row)}</td>)}</tr>)}</tbody></table></div>;
}

export function EmptyState({ title, description, action }: { title?: string; description: string; action?: ReactNode }) {
  return <div className="empty-state ui-state" role="status" aria-live="polite">{title && <strong>{title}</strong>}<p>{description}</p>{action}</div>;
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return <div className="empty-state ui-state" role="status" aria-live="polite"><span className="ui-spinner" aria-hidden="true" />{label}</div>;
}

export function ErrorState({ title = "Something went wrong", description, action }: { title?: string; description: string; action?: ReactNode }) {
  return <div className="empty-state ui-state ui-state-error" role="alert"><strong>{title}</strong><p>{description}</p>{action}</div>;
}

export function Toast({ children, tone = "neutral" }: { children?: ReactNode; tone?: "neutral" | "success" | "error" }) {
  return <div className={`toast ui-toast ${tone}`} role={tone === "error" ? "alert" : "status"} aria-live={tone === "error" ? "assertive" : "polite"}>{children}</div>;
}

export function Dialog({ title, description, onClose, children, className = "" }: { title: string; description?: string | undefined; onClose: () => void; children?: ReactNode; className?: string | undefined }) {
  const titleId = `soho-dialog-title-${useId().replaceAll(":", "")}`;
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const panel = panelRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusables = () => panel?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [];
    (focusables()[0] ?? panel)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onCloseRef.current(); return; }
      if (event.key !== "Tab" || !panel) return;
      const items = Array.from(focusables());
      if (!items.length) { event.preventDefault(); panel.focus(); return; }
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, []);
  return <div className="modal-backdrop ui-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onCloseRef.current(); }}>
    <section ref={panelRef} className={[
      "modal", "ui-dialog", className,
    ].filter(Boolean).join(" ")} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <div className="modal-head"><div><h2 id={titleId}>{title}</h2>{description && <p>{description}</p>}</div><IconButton label="Close dialog" onClick={onClose}><span aria-hidden="true">×</span></IconButton></div>
      {children}
    </section>
  </div>;
}

export function Menu({ label, children, className = "" }: { label: ReactNode; children?: ReactNode; className?: string | undefined }) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const focusItem = (index: number) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
    items[index]?.focus();
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDetailsElement>) => {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") { event.preventDefault(); event.currentTarget.open = false; setOpen(false); event.currentTarget.querySelector("summary")?.focus(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); event.currentTarget.open = true; setOpen(true); focusItem(currentIndex < 0 ? 0 : (currentIndex + 1) % items.length); }
    else if (event.key === "ArrowUp") { event.preventDefault(); event.currentTarget.open = true; setOpen(true); focusItem(currentIndex <= 0 ? items.length - 1 : currentIndex - 1); }
    else if (event.key === "Home" && items.length) { event.preventDefault(); focusItem(0); }
    else if (event.key === "End" && items.length) { event.preventDefault(); focusItem(items.length - 1); }
  };
  return <details ref={menuRef} className={["ui-menu", className].filter(Boolean).join(" ")} onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={handleKeyDown}>
    <summary aria-haspopup="menu" aria-expanded={open}>{label}</summary><div role="menu">{children}</div>
  </details>;
}

export function MenuItem({ children, onSelect, disabled = false, className = "", style }: { children?: ReactNode; onSelect: () => void; disabled?: boolean; className?: string; style?: CSSProperties }) {
  return <button type="button" role="menuitem" disabled={disabled} className={className} style={style} onClick={event => { onSelect(); event.currentTarget.closest("details")?.removeAttribute("open"); }}>{children}</button>;
}
