import { useEffect, useState } from "react";
import { Check, CircleHelp, DatabaseBackup, FileClock, Globe2, KeyRound, Settings2, Shield, ShieldCheck } from "lucide-react";
import { INDIAN_BUSINESS_DEFAULTS } from "@soho/contracts";
import type { DemoState } from "@soho/contracts";
import { DataTable, PageTitle, StatusPill } from "../components";
import type { ScreenActions } from "./types";
import { apiClient, type ApiScope } from "../api-client";
import { MemberAdministration } from "./member-administration";

const sections = ["Company", "Taxes", "Access & roles", "Members", "Audit history", "Integrations", "System"] as const;
type Section = (typeof sections)[number];
export function isAuditPermissionError(error: unknown): boolean {
  return error instanceof Error && /permission|forbidden/i.test(error.message);
}
export function SettingsScreen({ data, actions, serverMode = false, scope }: { data: DemoState; actions: ScreenActions; serverMode?: boolean; scope?: ApiScope }) {
  const [section, setSection] = useState<Section>("Company");
  const [company, setCompany] = useState("Soho One Demo Pvt. Ltd.");
  const [registeredAddress, setRegisteredAddress] = useState("Bengaluru, Karnataka, India");
  const [settingsVersion, setSettingsVersion] = useState(1);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [gstin, setGstin] = useState(INDIAN_BUSINESS_DEFAULTS.gstin);
  const [placeOfSupply, setPlaceOfSupply] = useState("Karnataka");
  const [currency, setCurrency] = useState("INR");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [defaultRate, setDefaultRate] = useState("18");
  const [taxMode, setTaxMode] = useState("CGST_SGST");
  const [aiEnabled, setAiEnabled] = useState(false);
  const [mailEnabled, setMailEnabled] = useState(false);
  const [auditSearchDraft, setAuditSearchDraft] = useState("");
  const [auditSearch, setAuditSearch] = useState("");
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditBackCursors, setAuditBackCursors] = useState<(string | null)[]>([]);
  const [auditNextCursor, setAuditNextCursor] = useState<string | null>(null);
  const [auditRows, setAuditRows] = useState<DemoState["audit"]>(data.audit);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [auditAllowed, setAuditAllowed] = useState(true);
  useEffect(() => {
    if (!serverMode || !scope) return;
    let cancelled = false; setSettingsLoading(true);
    apiClient.getSettings(scope).then(result => { if (cancelled) return; const value = result.data; setSettingsVersion(result.version); setCompany(String(value.legalName ?? "")); setRegisteredAddress(String(value.registeredAddress ?? "")); setGstin(String(value.gstin ?? "")); setPlaceOfSupply(String(value.placeOfSupply ?? "Karnataka")); setCurrency(String(value.currency ?? "INR")); setTimezone(String(value.timeZone ?? "Asia/Kolkata")); setDefaultRate(String(value.defaultGstRate ?? 18)); setTaxMode(String(value.taxMode ?? "CGST_SGST")); }).catch(error => { if (!cancelled) actions.toast(error instanceof Error ? error.message : "Settings could not be loaded."); }).finally(() => { if (!cancelled) setSettingsLoading(false); });
    return () => { cancelled = true; };
  }, [serverMode, scope?.organisationId, scope?.workspaceId]);
  useEffect(() => {
    if (!serverMode || !scope || section !== "Audit history") { if (!serverMode) setAuditRows(data.audit); return; }
    let cancelled = false; setAuditLoading(true); setAuditError("");
    apiClient.listAudit(scope, { ...(auditSearch ? { q: auditSearch } : {}), ...(auditCursor ? { cursor: auditCursor } : {}) }).then(result => {
      if (cancelled) return;
      setAuditAllowed(true); setAuditNextCursor(result.nextCursor);
      setAuditRows(result.data.map(event => ({ id: event.id, organisationId: scope.organisationId, actor: event.actorUserId ?? "Former or unavailable user", action: event.action, entity: `${event.module} · ${event.entity}`, entityId: event.recordId ?? "—", occurredAt: event.occurredAt, summary: event.summary })) as DemoState["audit"]);
    }).catch(error => {
      if (cancelled) return;
      const message = error instanceof Error ? error.message : "Audit history could not be loaded.";
      if (isAuditPermissionError(error)) setAuditAllowed(false);
      setAuditError(message); setAuditRows([]); setAuditNextCursor(null);
    }).finally(() => { if (!cancelled) setAuditLoading(false); });
    return () => { cancelled = true; };
  }, [serverMode, scope?.organisationId, scope?.workspaceId, section, auditSearch, auditCursor, data.audit]);
  const downloadAudit = async () => {
    if (!serverMode || !scope) { actions.exportRows("audit-history.csv", data.audit as unknown as Record<string, unknown>[]); return; }
    try {
      const blob = await apiClient.exportAudit(scope, auditSearch ? { q: auditSearch } : {});
      const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = "audit-history.csv"; anchor.click(); URL.revokeObjectURL(url);
      actions.toast("Audit history downloaded.");
    } catch (error) { actions.toast(error instanceof Error ? error.message : "Audit history could not be exported."); }
  };
  const saveSettings = async () => {
    if (!serverMode || !scope) { actions.toast("Saved only in this browser demo; use server mode for organisation persistence."); return; }
    const normalizedGstin = gstin.trim().toUpperCase();
    if (normalizedGstin && !/^[0-9A-Z]{15}$/.test(normalizedGstin)) { actions.toast("Enter a 15-character GSTIN or leave it blank until verified."); return; }
    setSettingsSaving(true);
    try { const result = await apiClient.saveSettings({ legalName: company, registeredAddress, gstin: normalizedGstin, currency, timeZone: timezone, defaultGstRate: Number(defaultRate), taxMode, gstEnabled: true, placeOfSupply, financialYearStartMonth: 4 }, settingsVersion, scope); setSettingsVersion(result.version); actions.toast("Organisation settings saved on the server."); }
    catch (error) { actions.toast(error instanceof Error ? error.message : "Settings were not saved."); }
    finally { setSettingsSaving(false); }
  };
  return <>
    <PageTitle eyebrow="Workspace administration" title="Settings" description="Organisation, regional defaults, access controls and operational integrations." actions={<button className="button primary" disabled={settingsSaving || settingsLoading} onClick={() => void saveSettings()}><Check />{settingsSaving ? "Saving…" : serverMode ? "Save changes" : "Save demo settings"}</button>} />
    <div className="settings-grid"><nav className="card settings-nav" aria-label="Settings sections">{sections.filter(item => item !== "Audit history" || !serverMode || auditAllowed).map(item => <button key={item} className={section === item ? "active" : ""} onClick={() => setSection(item)}>{item}</button>)}</nav><section className="card settings-panel">
      {section === "Company" && <><h2 className="card-title">Company profile</h2><p className="card-subtitle">Organisation context used across business documents and reports.</p><div className="form-grid" style={{ marginTop: 20 }}><div className="form-field full"><label htmlFor="company-name">Legal name</label><input id="company-name" value={company} onChange={event => setCompany(event.target.value)} /></div><div className="form-field"><label htmlFor="company-gstin">GSTIN</label><input id="company-gstin" value={gstin} onChange={event => setGstin(event.target.value.toUpperCase())} maxLength={15} /></div><div className="form-field"><label htmlFor="currency">Default currency</label><select id="currency" value={currency} onChange={event => setCurrency(event.target.value)}><option>INR</option><option>USD</option><option>EUR</option><option>GBP</option></select></div><div className="form-field"><label htmlFor="timezone">Time zone</label><select id="timezone" value={timezone} onChange={event => setTimezone(event.target.value)}><option>Asia/Kolkata</option><option>Asia/Dubai</option><option>UTC</option></select></div><div className="form-field"><label>Financial year</label><input value="1 April — 31 March" readOnly /></div><div className="form-field full"><label>Registered address</label><textarea value={registeredAddress} onChange={event => setRegisteredAddress(event.target.value)} /></div></div><div className="setting-section"><h3>Organisation workspaces</h3><p>{serverMode ? "This workspace’s legal identity and GST defaults are loaded from server-managed organisation settings." : "Switching organisations should replace server-derived membership, branch and workspace scopes. This screen uses a local demo context only."}</p></div></>}
      {section === "Taxes" && <><h2 className="card-title">Tax configuration</h2><p className="card-subtitle">Regional defaults are configurable, not tax advice or a filing configuration.</p><div className="form-grid" style={{ marginTop: 20 }}><div className="form-field"><label htmlFor="tax-mode">Default tax treatment</label><select id="tax-mode" value={taxMode} onChange={event => setTaxMode(event.target.value)}><option value="CGST_SGST">CGST + SGST</option><option value="IGST">IGST</option><option value="EXEMPT">Exempt</option><option value="ZERO_RATED">Zero-rated</option></select></div><div className="form-field"><label htmlFor="default-rate">Default GST rate (%)</label><input id="default-rate" value={defaultRate} onChange={event => setDefaultRate(event.target.value)} inputMode="decimal" /></div><div className="form-field"><label>HSN / SAC</label><input defaultValue="Required where applicable" readOnly /></div><div className="form-field"><label>Place of supply</label><input value={placeOfSupply} onChange={event => setPlaceOfSupply(event.target.value)} /></div></div><div className="setting-section"><h3>India-first defaults</h3><p>Currency: {currency}; GSTIN: {gstin || "Not configured"}; supported tax concepts: CGST, SGST, IGST, exempt and zero-rated.</p></div><div style={{ marginTop: 15 }} className="subtle-note"><CircleHelp /><div><strong>Specialist review required.</strong> Tax calculations and GSTR-oriented summaries must be validated against current rules, report formats, and transaction-specific place-of-supply facts before filing.</div></div></>}
      {section === "Access & roles" && <><h2 className="card-title">Roles & permissions</h2><p className="card-subtitle">Built-in role templates are starting points; API authorization remains the enforcement boundary.</p><div className="panel-list" style={{ marginTop: 16 }}>{[["Super Admin", "Full organisation administration; sensitive actions should be audited"], ["Admin", "Users, modules and non-security settings"], ["Manager", "Assigned team work and defined approvals"], ["Accountant", "Books transactions, posting and financial reports"], ["Sales", "Owned CRM records and limited Books access"], ["Employee", "Self-service, assigned work and personal messages"], ["Support Agent", "Assigned tickets and permitted customer context"], ["Viewer", "Read-only access to explicitly allowed records"]].map(([role, detail]) => <div className="panel-list-row" key={role}><span><strong>{role}</strong><span>{detail}</span></span><ShieldCheck size={15} color="#6e85a4" /></div>)}</div><div style={{ marginTop: 14 }} className="subtle-note"><Shield /><div><strong>UI visibility is not authorization.</strong> Every API, export, attachment and search result must independently validate the active user’s organisation membership and scope.</div></div></>}
      {section === "Audit history" && <><h2 className="card-title">Audit history</h2><p className="card-subtitle">Search tenant-scoped actions. Passwords, tokens and raw secrets are not included.</p>{serverMode && <form style={{ display: "flex", gap: 8, marginTop: 14 }} onSubmit={event => { event.preventDefault(); setAuditBackCursors([]); setAuditCursor(null); setAuditSearch(auditSearchDraft.trim()); }}><label className="sr-only" htmlFor="audit-search">Search audit history</label><input id="audit-search" value={auditSearchDraft} onChange={event => setAuditSearchDraft(event.target.value)} maxLength={120} placeholder="Search action, module, entity, summary" /><button className="button" type="submit">Search</button></form>}{auditError && <p role="status" className="subtle-note" style={{ marginTop: 12 }}>{auditError}</p>}<div style={{ marginTop: 15 }}><DataTable rows={auditRows} columns={[{ key: "time", title: "When", render: row => new Date(row.occurredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) }, { key: "actor", title: "Actor", render: row => row.actor }, { key: "action", title: "Action", render: row => <StatusPill value={row.action} /> }, { key: "entity", title: "Record", render: row => `${row.entity} · ${row.entityId}` }, { key: "summary", title: "Summary", render: row => row.summary }]} empty={auditLoading ? "Loading audit history…" : "No matching audit events."} /></div><div style={{ display: "flex", gap: 8, marginTop: 15 }}><button className="button" disabled={auditLoading || !auditAllowed || (serverMode && !scope)} onClick={() => void downloadAudit()}><FileClock />Export audit history</button>{serverMode && <><button className="button" disabled={auditLoading || auditBackCursors.length === 0} onClick={() => { const back = [...auditBackCursors]; const cursor = back.pop() ?? null; setAuditBackCursors(back); setAuditCursor(cursor); }}>Previous</button><button className="button" disabled={auditLoading || !auditNextCursor} onClick={() => { setAuditBackCursors(previous => [...previous, auditCursor]); setAuditCursor(auditNextCursor); }}>Next</button><span aria-live="polite">{auditLoading ? "Loading…" : `${auditRows.length} entries`}</span></>}</div></>}
      {section === "Integrations" && <><h2 className="card-title">Integrations</h2><p className="card-subtitle">Optional provider capabilities do not block core business workflows.</p><div className="setting-section toggle-line"><div><h3>AI assistant</h3><p>Disabled by default. Provider configuration and user action are required before any external data processing.</p></div><button className={`toggle ${aiEnabled ? "on" : ""}`} role="switch" aria-checked={aiEnabled} aria-label="Enable optional AI" disabled={serverMode} onClick={() => setAiEnabled(value => !value)} /></div><div className="setting-section toggle-line"><div><h3>Connected mailbox</h3><p>External IMAP/SMTP transport only; this app does not host an email server or send mail in demo mode.</p></div><button className={`toggle ${mailEnabled ? "on" : ""}`} role="switch" aria-checked={mailEnabled} aria-label="Configure connected mail" disabled={serverMode} onClick={() => setMailEnabled(value => !value)} /></div><div className="setting-section"><h3>Secrets and credentials</h3><p>Store provider credentials in deployment-managed secrets or an encrypted vault. This demo does not save credentials.</p><button className="button" style={{ marginTop: 10 }} onClick={() => actions.toast("Credential entry is unavailable in the local demo.")}><KeyRound />Configure secrets</button></div><div className="setting-section"><h3>Mail account health</h3><p>Not connected · no sync cursor · no external messages fetched.</p></div></>}
      {section === "System" && <><h2 className="card-title">System & recovery</h2><p className="card-subtitle">Operator-owned deployment, diagnostics, backups and restore.</p><div className="setting-section"><h3>Health</h3><p>{serverMode ? "Check the live API and PostgreSQL readiness endpoint." : "Local synthetic demo; readiness checks require the self-host API."}</p><button className="button" style={{ marginTop: 10 }} onClick={() => { if (!serverMode) { actions.toast("Run the self-hosted API and open /api/v1/ready."); return; } void apiClient.readiness().then(result => actions.toast(`API ${result.status}; database ${result.database ?? "unknown"}.`)).catch(error => actions.toast(error instanceof Error ? error.message : "Readiness check failed.")); }}>Run health check</button></div><div className="setting-section"><h3>Backup</h3><p>Backups are operator-run from the documented PostgreSQL procedures. This release does not schedule backups or store archive files for you.</p><button className="button" style={{ marginTop: 10 }} onClick={() => actions.toast("Follow docs/operations/backup-restore.md; backup jobs and off-site retention are deployment-owned.")}><DatabaseBackup />View backup guide</button></div><div className="setting-section"><h3>Restore</h3><p>Restore is a privileged operation. Take a pre-restore backup, verify compatibility and rehearse rollback before production use.</p><button className="button danger" style={{ marginTop: 10 }} onClick={() => actions.toast("Restore is intentionally unavailable from this demo workspace.")}>Review restore guidance</button></div><div className="setting-section"><h3>Application build</h3><p>Soho One · {serverMode ? "authenticated self-hosted API" : "local synthetic demo"} · operator guidance in docs/operations.</p></div></>}
      {section === "Members" && <><h2 className="card-title">Member administration</h2><p className="card-subtitle">Manage workspace access, invitations, roles, branch assignment and security-sensitive ownership actions.</p><MemberAdministration serverMode={serverMode} scope={scope} /></>}
    </section></div>
  </>;
}
