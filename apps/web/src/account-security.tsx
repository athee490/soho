import { useEffect, useState, type FormEvent } from "react";
import { Download, KeyRound, X } from "lucide-react";
import { apiClient, type ApiTokenInfo, type SecurityEventInfo, type SecuritySessionInfo } from "./api-client";

export function AccountSecurityModal({ onClose, onPasswordChanged, mfaEnabled, mfaRequired }: { onClose: () => void; onPasswordChanged: () => void; mfaEnabled: boolean; mfaRequired: boolean }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [mfaActive, setMfaActive] = useState(mfaEnabled);
  const [mfaSecret, setMfaSecret] = useState("");
  const [enrollmentCode, setEnrollmentCode] = useState("");
  const [mfaCodes, setMfaCodes] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState<SecuritySessionInfo[]>([]);
  const [events, setEvents] = useState<SecurityEventInfo[]>([]);
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [centerLoading, setCenterLoading] = useState(true);
  const [tokenName, setTokenName] = useState("");
  const [tokenExpiry, setTokenExpiry] = useState(90);
  const [tokenFactor, setTokenFactor] = useState("");
  const [oneTimeToken, setOneTimeToken] = useState("");

  const reloadSecurityCenter = async () => {
    setCenterLoading(true);
    try {
      const [sessionResult, eventResult, tokenResult] = await Promise.all([apiClient.listSecuritySessions(), apiClient.listSecurityEvents(), apiClient.listApiTokens()]);
      setSessions(sessionResult.data); setEvents(eventResult.data); setTokens(tokenResult.data);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not load account security details."); }
    finally { setCenterLoading(false); }
  };
  useEffect(() => { void reloadSecurityCenter(); }, []);

  const issueCodes = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice(""); setCodes([]);
    try { const result = await apiClient.issueRecoveryCodes(currentPassword, otp || undefined); setCodes(result.data.codes); setNotice(result.warning); setCurrentPassword(""); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not create recovery codes."); }
    finally { setBusy(false); }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try { const result = await apiClient.changePassword(currentPassword, newPassword, otp || undefined); setNotice(result.message); onPasswordChanged(); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not change the password."); }
    finally { setBusy(false); }
  };

  const startMfaSetup = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try { const result = await apiClient.setupMfa(currentPassword, otp || undefined); setMfaSecret(result.data.secret); setNotice(result.warning); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not start authenticator setup."); }
    finally { setBusy(false); }
  };

  const confirmMfaSetup = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try { const result = await apiClient.enableMfa(currentPassword, mfaSecret, enrollmentCode, otp || undefined); setMfaCodes(result.codes); setMfaActive(true); setCurrentPassword(""); setOtp(""); setEnrollmentCode(""); setNotice(result.message); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not enable MFA."); }
    finally { setBusy(false); }
  };

  const disableMfa = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try { const result = await apiClient.disableMfa(currentPassword, otp.trim()); setNotice(result.message); onPasswordChanged(); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not disable MFA."); }
    finally { setBusy(false); }
  };

  const revokeSession = async (session: SecuritySessionInfo) => {
    setBusy(true); setError(""); setNotice("");
    try { await apiClient.revokeSecuritySession(session.sessionId); if (session.current) { onPasswordChanged(); return; } setNotice("That device session was revoked."); await reloadSecurityCenter(); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not revoke the device session."); }
    finally { setBusy(false); }
  };

  const revokeAllSessions = async () => {
    setBusy(true); setError(""); setNotice("");
    try { const result = await apiClient.revokeAllSecuritySessions(); setNotice(`${result.revoked} device session(s) revoked. Sign in again.`); onPasswordChanged(); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not revoke device sessions."); }
    finally { setBusy(false); }
  };

  const createToken = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice(""); setOneTimeToken("");
    try { const result = await apiClient.createApiToken({ name: tokenName, expiresInDays: tokenExpiry, currentPassword, ...(tokenFactor ? { secondFactor: tokenFactor } : {}) }); setTokens(current => [result.data, ...current]); setOneTimeToken(result.token); setNotice(result.warning); setTokenName(""); setCurrentPassword(""); setTokenFactor(""); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not create the API token."); }
    finally { setBusy(false); }
  };

  const revokeToken = async (tokenId: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await apiClient.revokeApiToken(tokenId, { currentPassword, ...(tokenFactor ? { secondFactor: tokenFactor } : {}) }); setTokens(current => current.map(token => token.id === tokenId ? { ...token, active: false } : token)); setCurrentPassword(""); setTokenFactor(""); setOneTimeToken(""); setNotice("API token revoked."); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not revoke the API token."); }
    finally { setBusy(false); }
  };

  const downloadCodes = () => {
    const blob = new Blob([`Soho One offline recovery codes\nIssued ${new Date().toISOString()}\n\n${codes.join("\n")}\n\nEach code can be used once. Store this file offline and delete it from shared devices.`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "soho-one-recovery-codes.txt"; link.click(); URL.revokeObjectURL(url);
  };

  const downloadMfaCodes = () => {
    const blob = new Blob([`Soho One MFA recovery codes\nIssued ${new Date().toISOString()}\n\n${mfaCodes.join("\n")}\n\nEach code can be used once. Store this file offline and delete it from shared devices.`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "soho-one-mfa-recovery-codes.txt"; link.click(); URL.revokeObjectURL(url);
  };

  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="account-security-title" style={{ maxWidth: 680, maxHeight: "88vh", overflowY: "auto", padding: 22 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14 }}><div><div className="eyebrow">Local account security</div><h2 id="account-security-title" className="page-title" style={{ fontSize: 20, margin: "5px 0 0" }}>Password & recovery</h2></div><button className="icon-button" aria-label="Close account security" onClick={onClose}><X /></button></header>
      <p className="page-description" style={{ marginTop: 12 }}>Passwords use local Argon2id hashing. There is no outbound email reset; keep offline recovery codes somewhere safe and separate from this device.</p>

      <section className="card" aria-labelledby="sessions-title" style={{ padding: 14, marginTop: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}><div><h3 id="sessions-title" className="card-title">Devices & sessions</h3><p className="project-meta" style={{ margin: "6px 0 0" }}>Device, first sign-in, last activity, approximate network location, and browser details.</p></div><button className="button" disabled={busy || centerLoading || sessions.length === 0} onClick={() => void revokeAllSessions()}>Revoke all</button></div>
        {centerLoading ? <p className="project-meta" role="status">Loading device sessions…</p> : sessions.length === 0 ? <p className="project-meta">No device sessions are listed.</p> : <ul style={{ paddingLeft: 18, marginBottom: 0 }}>{sessions.map(session => <li key={session.sessionId} style={{ padding: "10px 0", borderBottom: "1px solid #e8ebef" }}><div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}><div><strong>{session.deviceLabel || "Browser"}{session.current ? " · This device" : ""}</strong><div className="project-meta">{session.active ? "Active" : "Revoked or expired"} · Created <time dateTime={session.createdAt}>{formatDateTime(session.createdAt)}</time> · Last seen <time dateTime={session.lastSeenAt}>{formatDateTime(session.lastSeenAt)}</time></div><div className="project-meta">Approx. IP: {session.ipCoarse ?? "Unavailable"}</div><div className="project-meta" style={{ overflowWrap: "anywhere" }}>User-agent: {session.userAgent ?? "Unavailable"}</div></div>{session.active && <button className="button" disabled={busy} onClick={() => void revokeSession(session)}>{session.current ? "Sign out this device" : "Revoke"}</button>}</div></li>)}</ul>}
      </section>

      <section className="card" aria-labelledby="security-events-title" style={{ padding: 14, marginTop: 14 }}><h3 id="security-events-title" className="card-title">Recent security activity</h3><p className="project-meta" style={{ margin: "6px 0 10px" }}>New-device sign-ins are recorded with a coarse IP address. Older raw event IPs are cleared by retention cleanup.</p>{centerLoading ? <p className="project-meta">Loading security activity…</p> : events.length === 0 ? <p className="project-meta">No recent security alerts.</p> : <ul style={{ paddingLeft: 18, marginBottom: 0 }}>{events.map(item => <li key={item.id} style={{ padding: "7px 0" }}><strong>{securityEventLabel(item.eventType)}</strong><div className="project-meta"><time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time>{item.ipCoarse ? ` · Approx. IP ${item.ipCoarse}` : ""}{item.userAgent ? ` · ${item.userAgent}` : ""}</div></li>)}</ul>}</section>

      <section className="card" aria-labelledby="api-tokens-title" style={{ padding: 14, marginTop: 14 }}><h3 id="api-tokens-title" className="card-title">Personal API tokens (read-only)</h3><p className="project-meta" style={{ margin: "6px 0 10px" }}>Tokens can read data allowed to your account. They cannot create, change, or delete records. The full token is shown once.</p>
        {oneTimeToken && <div role="status" className="subtle-note" style={{ marginBottom: 12 }}><div><strong>Copy this token now. It will not be shown again.</strong><code style={{ display: "block", overflowWrap: "anywhere", marginTop: 8 }}>{oneTimeToken}</code></div></div>}
        {tokens.length > 0 && <ul style={{ paddingLeft: 18, marginBottom: 12 }}>{tokens.map(token => <li key={token.id} style={{ padding: "8px 0" }}><div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}><div><strong>{token.name}</strong><div className="project-meta">{token.active ? "Active" : "Revoked or expired"} · {token.tokenPrefix} · Expires {formatDateTime(token.expiresAt)}{token.lastUsedAt ? ` · Last used ${formatDateTime(token.lastUsedAt)}` : " · Never used"}</div></div>{token.active && <button className="button" disabled={busy || !currentPassword} onClick={() => void revokeToken(token.id)}>Revoke token</button>}</div></li>)}</ul>}
        <form onSubmit={createToken}><div className="form-field"><label htmlFor="api-token-name">Token name</label><input id="api-token-name" required minLength={2} maxLength={80} value={tokenName} onChange={event => setTokenName(event.target.value)} placeholder="Read-only reporting" /></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="api-token-expiry">Expires after</label><select id="api-token-expiry" value={tokenExpiry} onChange={event => setTokenExpiry(Number(event.target.value))}><option value={30}>30 days</option><option value={90}>90 days</option><option value={180}>180 days</option><option value={365}>365 days</option></select></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="api-token-password">Current password</label><input id="api-token-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="api-token-factor">Authenticator code or unused recovery code, if MFA is enabled</label><input id="api-token-factor" autoComplete="one-time-code" value={tokenFactor} onChange={event => setTokenFactor(event.target.value)} /></div><button className="button primary" disabled={busy || centerLoading} style={{ marginTop: 12 }}><KeyRound size={14} />{busy ? "Working…" : "Create read-only token"}</button></form>
      </section>

      <section className="card" style={{ padding: 14, marginTop: 14 }}><h3 className="card-title">Multi-factor authentication</h3><p className="project-meta" style={{ margin: "6px 0 10px" }}>{mfaActive ? "Authenticator MFA is enabled." : "Authenticator MFA is not enabled."} No browser is trusted to bypass MFA; each sign-in requires an authenticator or unused recovery code.</p>{mfaRequired && !mfaActive && <div role="alert" className="subtle-note" style={{ marginBottom: 12 }}>MFA is required for this privileged role. Tenant data and actions remain blocked until enrollment is completed.</div>}
        {mfaCodes.length > 0 ? <><p className="project-meta">Save these ten MFA codes once. Enrollment revoked existing sessions, so sign in again after saving them.</p><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: 12, background: "#f4f6f8", borderRadius: 8, fontSize: 12 }}>{mfaCodes.join("\n")}</pre><button className="button primary" onClick={downloadMfaCodes}><Download size={14} />Download MFA codes</button><button className="button" style={{ marginLeft: 8 }} onClick={() => { setMfaCodes([]); onPasswordChanged(); }}>I saved them; sign out</button></> : mfaActive ? <form onSubmit={disableMfa}><div className="form-field"><label htmlFor="mfa-disable-password">Current password</label><input id="mfa-disable-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="mfa-disable-otp">Authenticator code or unused MFA recovery code</label><input id="mfa-disable-otp" autoComplete="one-time-code" spellCheck={false} required value={otp} onChange={event => setOtp(event.target.value)} /><span className="project-meta">If your device is lost, use a different unused recovery code than the one used at sign-in.</span></div><button className="button" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Disabling…" : "Disable MFA and sign out all devices"}</button></form> : !mfaSecret ? <form onSubmit={startMfaSetup}><div className="form-field"><label htmlFor="mfa-setup-password">Current password</label><input id="mfa-setup-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div>{mfaEnabled && <div className="form-field" style={{ marginTop: 10 }}><label htmlFor="mfa-current-otp">Current authenticator code</label><input id="mfa-current-otp" inputMode="numeric" autoComplete="one-time-code" required value={otp} onChange={event => setOtp(event.target.value)} /></div>}<button className="button" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Starting…" : "Set up authenticator"}</button></form> : <form onSubmit={confirmMfaSetup}><p className="project-meta">Enter this key into an authenticator app, then confirm its current six-digit code:</p><code style={{ display: "block", overflowWrap: "anywhere", padding: 10, background: "#f4f6f8", borderRadius: 8 }}>{mfaSecret}</code><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="mfa-enrollment-code">New authenticator code</label><input id="mfa-enrollment-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required value={enrollmentCode} onChange={event => setEnrollmentCode(event.target.value)} /></div>{mfaEnabled && <div className="form-field" style={{ marginTop: 10 }}><label htmlFor="mfa-reconfirm-otp">Existing authenticator code (reauthentication)</label><input id="mfa-reconfirm-otp" inputMode="numeric" autoComplete="one-time-code" required value={otp} onChange={event => setOtp(event.target.value)} /></div>}<div className="form-field" style={{ marginTop: 10 }}><label htmlFor="mfa-confirm-password">Current password</label><input id="mfa-confirm-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div><button className="button primary" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Confirming…" : "Enable MFA and issue recovery codes"}</button></form>}
      </section>
      {notice && <div role="status" aria-live="polite" className="subtle-note" style={{ margin: "12px 0" }}><KeyRound /><div>{notice}</div></div>}
      {error && <div role="alert" style={{ margin: "12px 0", color: "#b54440", fontSize: 11 }}>{error}</div>}
      {codes.length > 0 ? <section className="card" style={{ padding: 14, marginTop: 14 }}><h3 className="card-title">Save these codes now</h3><p className="project-meta" style={{ margin: "6px 0 10px" }}>They are displayed once and expire after one year. Issuing another set invalidates this set.</p><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: 12, background: "#f4f6f8", borderRadius: 8, fontSize: 12 }}>{codes.join("\n")}</pre><button className="button primary" onClick={downloadCodes}><Download size={14} />Download codes</button><button className="button" style={{ marginLeft: 8 }} onClick={() => setCodes([])}>I saved them</button></section> : <form onSubmit={issueCodes} className="card" style={{ padding: 14, marginTop: 14 }}><h3 className="card-title">Generate offline recovery codes</h3><p className="project-meta" style={{ margin: "6px 0 10px" }}>Requires your current password and, when enabled, an authenticator code. The previous set is invalidated.</p><div className="form-field"><label htmlFor="security-current-password">Current password</label><input id="security-current-password" type="password" autoComplete="current-password" minLength={1} required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="security-otp">Authenticator code (if enabled)</label><input id="security-otp" inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={event => setOtp(event.target.value)} /></div><button className="button" disabled={busy} style={{ marginTop: 12 }}><KeyRound size={14} />{busy ? "Generating…" : "Generate 10 codes"}</button></form>}
      <form onSubmit={changePassword} className="card" style={{ padding: 14, marginTop: 14 }}><h3 className="card-title">Change password</h3><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="security-change-current">Current password</label><input id="security-change-current" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="security-change-new">New password</label><input id="security-change-new" type="password" autoComplete="new-password" minLength={14} required value={newPassword} onChange={event => setNewPassword(event.target.value)} /></div><div className="form-field" style={{ marginTop: 10 }}><label htmlFor="security-change-otp">Authenticator code (if enabled)</label><input id="security-change-otp" inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={event => setOtp(event.target.value)} /></div><button className="button primary" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Changing…" : "Change password and sign out all devices"}</button></form>
    </section>
  </div>;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function securityEventLabel(eventType: string): string {
  const labels: Record<string, string> = { new_device_login: "New device sign-in", password_changed: "Password changed", password_recovered: "Password recovered", recovery_codes_rotated: "Recovery codes replaced", mfa_enabled: "MFA enabled", mfa_disabled: "MFA disabled", mfa_recovery_code_used: "MFA recovery code used", mfa_admin_reset: "MFA reset by administrator" };
  return labels[eventType] ?? "Account security event";
}
