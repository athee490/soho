import { useState, type FormEvent } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { apiClient, type SessionInfo } from "./api-client";

type Mode = "login" | "recovery";

export function LoginScreen({ onLogin, error: initialError }: { onLogin: (session: SessionInfo) => void; error?: string }) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [secondFactor, setSecondFactor] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState(initialError ?? "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try { onLogin(await apiClient.login(email, password, secondFactor.trim() || undefined)); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not sign in."); }
    finally { setBusy(false); }
  };

  const submitRecovery = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await apiClient.recoverPassword(email, recoveryCode, newPassword);
      setNotice(result.message);
      setRecoveryCode(""); setNewPassword("");
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Recovery could not be completed."); }
    finally { setBusy(false); }
  };

  return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20, background: "radial-gradient(circle at 12% 10%, #e7eefb 0, #f6f7f9 42%, #f6f7f9 100%)" }}>
    <div className="card" style={{ width: "min(420px, 100%)", padding: 28 }}>
      <div className="brand" style={{ padding: 0, marginBottom: 26 }}><div className="brand-mark">SO</div><div><div className="brand-name">soho one</div><div className="brand-sub">SELF-HOSTED BUSINESS WORKSPACE</div></div></div>
      <h1 className="page-title" style={{ fontSize: 23 }}>{mode === "login" ? "Sign in to your workspace" : "Recover with an offline code"}</h1>
      <p className="page-description" style={{ marginBottom: 22 }}>{mode === "login" ? "Your organisation and permissions are verified by the server after sign-in." : "Enter one of the recovery codes you saved offline. Soho One does not send password-reset email in the local-only profile."}</p>
      {mode === "login" ? <form onSubmit={submitLogin}>
        <div className="form-field"><label htmlFor="login-email">Email</label><input id="login-email" type="email" autoComplete="username" value={email} required onChange={event => setEmail(event.target.value)} /></div>
        <div className="form-field" style={{ marginTop: 13 }}><label htmlFor="login-password">Password</label><input id="login-password" type="password" autoComplete="current-password" value={password} required onChange={event => setPassword(event.target.value)} /></div>
        <div className="form-field" style={{ marginTop: 13 }}><label htmlFor="login-second-factor">Authenticator code or MFA recovery code (if enabled)</label><input id="login-second-factor" autoComplete="one-time-code" spellCheck={false} value={secondFactor} onChange={event => setSecondFactor(event.target.value)} /><span className="project-meta">Each recovery code works once. Trusted-device bypass is disabled.</span></div>
        {error && <div role="alert" style={{ marginTop: 12, color: "#b54440", fontSize: 10, lineHeight: 1.6 }}>{error}</div>}
        {notice && <div role="status" aria-live="polite" style={{ marginTop: 12, color: "#25644b", fontSize: 10, lineHeight: 1.6 }}>{notice}</div>}
        <button className="button primary" disabled={busy} style={{ width: "100%", justifyContent: "center", marginTop: 19, height: 39 }}>{busy ? "Signing in…" : <>Sign in <ArrowRight size={14} /></>}</button>
        <button type="button" className="text-link" style={{ marginTop: 14 }} onClick={() => { setMode("recovery"); setError(""); setNotice(""); }}>Use an offline recovery code</button>
      </form> : <form onSubmit={submitRecovery}>
        <div className="form-field"><label htmlFor="recovery-email">Account email</label><input id="recovery-email" type="email" autoComplete="username" value={email} required onChange={event => setEmail(event.target.value)} /></div>
        <div className="form-field" style={{ marginTop: 13 }}><label htmlFor="recovery-code">Offline recovery code</label><input id="recovery-code" autoComplete="off" spellCheck={false} value={recoveryCode} required onChange={event => setRecoveryCode(event.target.value)} /></div>
        <div className="form-field" style={{ marginTop: 13 }}><label htmlFor="recovery-new-password">New password</label><input id="recovery-new-password" type="password" autoComplete="new-password" minLength={14} value={newPassword} required onChange={event => setNewPassword(event.target.value)} /></div>
        {error && <div role="alert" style={{ marginTop: 12, color: "#b54440", fontSize: 10, lineHeight: 1.6 }}>{error}</div>}
        {notice && <div role="status" aria-live="polite" style={{ marginTop: 12, color: "#25644b", fontSize: 10, lineHeight: 1.6 }}>{notice}</div>}
        <button className="button primary" disabled={busy} style={{ width: "100%", justifyContent: "center", marginTop: 19, height: 39 }}>{busy ? "Checking recovery details…" : "Change password"}</button>
        <button type="button" className="text-link" style={{ marginTop: 14 }} onClick={() => { setMode("login"); setError(""); setNotice(""); }}>Back to sign in</button>
      </form>}
      <div className="subtle-note" style={{ marginTop: 19 }}><ShieldCheck /><div>First owner? Configure the environment, run the schema migrations, and use the one-time owner bootstrap command described in <code>docs/operations/self-hosting.md</code>. There is no public registration endpoint.</div></div>
    </div>
  </main>;
}
