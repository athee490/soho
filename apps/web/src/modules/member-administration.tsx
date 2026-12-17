import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { apiClient, type ApiScope, type MemberDetail, type MemberInvitation, type MemberSummary, type WorkspaceScope } from "../api-client";

const roles = ["admin", "manager", "accountant", "sales", "employee", "support_agent", "viewer"] as const;
type AssignableRole = typeof roles[number];
const roleLabels: Record<AssignableRole, string> = { admin: "Admin", manager: "Manager", accountant: "Accountant", sales: "Sales", employee: "Employee", support_agent: "Support agent", viewer: "Viewer" };
type TokenNotice = Pick<MemberInvitation, "email" | "role" | "branchIds" | "maxUses"> & { shortUrl: string; expiresAt: string; warning: string; status: "pending"; uses: 0 };
const panelStyle = { border: "1px solid #dce3ec", borderRadius: 10, padding: 16, marginTop: 16 } as const;
const inputStyle = { width: "100%", minHeight: 38, padding: "8px 10px", borderRadius: 7, border: "1px solid #c9d3e0", background: "#fff", color: "#1b2735" } as const;
const gridStyle = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 12 } as const;

export function MemberAdministration({ scope, serverMode }: { scope: ApiScope | undefined; serverMode: boolean }) {
  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceScope[]>([]);
  const [invitations, setInvitations] = useState<MemberInvitation[]>([]);
  const [viewerRole, setViewerRole] = useState<string>("");
  const [viewerBranches, setViewerBranches] = useState<string[]>([]);
  const [detail, setDetail] = useState<MemberDetail | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [memberRole, setMemberRole] = useState<AssignableRole>("employee");
  const [memberBranches, setMemberBranches] = useState<string[]>([]);
  const [assignWorkspaceId, setAssignWorkspaceId] = useState("");
  const [assignRole, setAssignRole] = useState<AssignableRole>("employee");
  const [assignBranches, setAssignBranches] = useState<string[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AssignableRole>("employee");
  const [inviteBranches, setInviteBranches] = useState<string[]>([]);
  const [inviteExpiry, setInviteExpiry] = useState(72);
  const [tokenNotice, setTokenNotice] = useState<TokenNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const workspace = workspaces.find(item => item.id === scope?.workspaceId);
  const assignmentWorkspace = workspaces.find(item => item.id === assignWorkspaceId);
  const selectedMembership = detail?.memberships.find(item => item.workspaceId === scope?.workspaceId);
  const branchRestricted = viewerRole === "admin" && viewerBranches.length > 0;
  const allowedBranches = (branches: { id: string; name: string }[]) => branchRestricted ? branches.filter(branch => viewerBranches.includes(branch.id)) : branches;
  const effectiveBranches = (ids: string[]) => branchRestricted ? ids.length ? ids.filter(id => viewerBranches.includes(id)) : viewerBranches : ids;
  const branchLabel = branchRestricted ? "Choose branches within your assigned scope" : "Allowed branches (leave all unchecked for all branches)";
  const authInput = () => {
    if (!currentPassword.trim()) throw new Error("Enter your current password to reauthenticate before this action.");
    return { currentPassword, ...(otp.trim() ? { otp: otp.trim() } : {}) };
  };

  useEffect(() => {
    setTokenNotice(null);
    if (!serverMode || !scope) return;
    let cancelled = false;
    setLoading(true); setError("");
    Promise.all([apiClient.listMembers("", scope), apiClient.listMemberScopes(scope), apiClient.listInvitations(scope), apiClient.me()])
      .then(([memberResult, scopeResult, invitationResult, session]) => {
        if (cancelled) return;
        setMembers(memberResult.data); setWorkspaces(scopeResult.data); setInvitations(invitationResult.data);
        const currentMembership = session.memberships.find(item => item.organisationId === scope.organisationId && item.workspaceId === scope.workspaceId);
        setViewerRole(currentMembership?.role ?? ""); setViewerBranches(currentMembership?.branchIds ?? []);
        setAssignWorkspaceId(current => current || scope.workspaceId);
        if (currentMembership?.role === "admin" && currentMembership.branchIds.length) setInviteBranches(currentMembership.branchIds);
      })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Member administration could not be loaded."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [serverMode, scope?.organisationId, scope?.workspaceId]);

  async function reload() {
    if (!scope) return;
    const [memberResult, invitationResult] = await Promise.all([apiClient.listMembers(query, scope), apiClient.listInvitations(scope)]);
    setMembers(memberResult.data); setInvitations(invitationResult.data);
    if (selectedId) {
      try { const result = await apiClient.getMember(selectedId, scope); setDetail(result.data); }
      catch { setDetail(null); setSelectedId(""); }
    }
  }

  async function selectMember(userId: string) {
    if (!scope) return;
    setSelectedId(userId); setDetail(null); setError(""); setMessage("");
    try {
      const result = await apiClient.getMember(userId, scope); setDetail(result.data);
      const membership = result.data.memberships.find(item => item.workspaceId === scope.workspaceId);
      if (membership) { setMemberRole((roles as readonly string[]).includes(membership.role) ? membership.role as AssignableRole : "employee"); setMemberBranches(branchRestricted && membership.branchIds.length === 0 ? viewerBranches : membership.branchIds); }
      setAssignBranches([]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Member details could not be loaded."); }
  }

  async function runAction(action: (reauth: ReturnType<typeof authInput>) => Promise<unknown>, success: string) {
    setBusy(true); setError(""); setMessage("");
    try { await action(authInput()); await reload(); setMessage(success); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The requested member action failed."); }
    finally { setBusy(false); }
  }

  async function createInvitation() {
    setBusy(true); setError(""); setMessage(""); setTokenNotice(null);
    try {
      const result = await apiClient.createInvitation({ ...authInput(), ...(inviteEmail.trim() ? { email: inviteEmail.trim() } : {}), role: inviteRole, branchIds: effectiveBranches(inviteBranches), expiresInHours: inviteExpiry }, scope!);
      setTokenNotice({ shortUrl: result.data.shortUrl, expiresAt: result.data.expiresAt, warning: result.warning, email: result.data.email, role: result.data.role, branchIds: result.data.branchIds, maxUses: 1, status: "pending", uses: 0 });
      await reload(); setMessage("One-use invitation QR/link created. Share it privately; no email was sent.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invitation could not be created."); }
    finally { setBusy(false); }
  }

  async function resendInvitation(item: MemberInvitation) {
    setBusy(true); setError(""); setMessage(""); setTokenNotice(null);
    try {
      const result = await apiClient.resendInvitation(item.id, { ...authInput(), expiresInHours: 72 }, scope!);
      setTokenNotice({ shortUrl: result.data.shortUrl, expiresAt: result.data.expiresAt, warning: result.warning, email: item.email, role: item.role, branchIds: item.branchIds, maxUses: item.maxUses, status: "pending", uses: 0 });
      await reload(); setMessage("A replacement QR/link was created with a new 72-hour expiry; the previous token is invalid.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invitation could not be resent."); }
    finally { setBusy(false); }
  }

  async function copyInvitationLink() {
    if (!tokenNotice) return;
    try { await navigator.clipboard.writeText(tokenNotice.shortUrl); setMessage("One-time invitation link copied. Keep it private."); }
    catch { setMessage("Clipboard is unavailable; select and copy the invitation link manually."); }
  }

  async function transferOwnership(userId: string) {
    setBusy(true); setError(""); setMessage("");
    try { await apiClient.transferOwner(userId, authInput(), scope!); setDetail(null); setSelectedId(""); setMessage("Ownership transferred. Your session was ended; sign in again."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Ownership transfer failed."); }
    finally { setBusy(false); }
  }

  if (!serverMode || !scope) return <div style={panelStyle}><h3>Member administration requires server mode</h3><p>Switch to the authenticated API-backed workspace to manage members. Demo data is not persisted and cannot issue real invitations.</p></div>;

  return <div>
    <h2 className="card-title">Members & invitations</h2>
    <p className="card-subtitle">Search workspace access, review last login and active sessions, manage roles and branch scope, and issue private one-use invitation tokens. Sensitive changes require your current password; no invitation email is sent.</p>
    <div style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>Reauthentication</h3>
      <div style={gridStyle}>
        <label>Current password<input style={inputStyle} type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></label>
        <label>Authenticator code (if enabled)<input style={inputStyle} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={event => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
      </div>
    </div>
    {error && <p role="alert" style={{ ...panelStyle, color: "#9b1c1c", borderColor: "#e6b3b3" }}>{error}</p>}
    {message && <p role="status" style={{ ...panelStyle, color: "#205b38" }}>{message}</p>}
    {tokenNotice && <InvitationTokenPreview notice={tokenNotice} workspaceName={workspace?.name ?? "Current workspace"} branches={workspace?.branches ?? []} onCopy={() => void copyInvitationLink()} onDismiss={() => setTokenNotice(null)} />}
    <div style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>Find members</h3>
      <form onSubmit={event => { event.preventDefault(); setQuery(searchInput.trim()); if (scope) void apiClient.listMembers(searchInput.trim(), scope).then(result => setMembers(result.data)).catch(reason => setError(reason instanceof Error ? reason.message : "Search failed.")); }} style={{ display: "flex", gap: 8, maxWidth: 620 }}>
        <input style={inputStyle} aria-label="Search member name or email" placeholder="Search name or email" value={searchInput} onChange={event => setSearchInput(event.target.value)} />
        <button className="button" disabled={loading || busy}>Search</button>
      </form>
      {loading ? <p>Loading members…</p> : members.length === 0 ? <p>No matching workspace members.</p> : <div className="panel-list" style={{ marginTop: 12 }}>{members.map(member => <button type="button" key={member.userId} onClick={() => void selectMember(member.userId)} style={{ width: "100%", textAlign: "left", padding: 12, border: "1px solid #e0e6ee", borderRadius: 7, marginTop: 7, background: selectedId === member.userId ? "#eef4ff" : "#fff", color: "inherit", cursor: "pointer" }}>
        <strong>{member.name || member.email}</strong> · {member.email}<span style={{ display: "block", marginTop: 4, fontSize: 13, color: "#5f6f80" }}>{member.role} · {member.active ? "Active" : "Deactivated in this workspace"} · Last login: {member.lastLogin ? new Date(member.lastLogin).toLocaleString() : "Never recorded"} · Active sessions: {member.activeSessions}</span>
      </button>)}</div>}
    </div>
    {detail && <div style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>{detail.name} {detail.isOwner ? <span>(organisation owner)</span> : null}</h3>
      <p>{detail.email} · Account {detail.accountActive ? "active" : "inactive"} · Last login: {detail.lastLogin ? new Date(detail.lastLogin).toLocaleString() : "Never recorded"}</p>
      <h4>Workspace access</h4>
      <ul>{detail.memberships.map(item => <li key={item.workspaceId}>{item.workspaceName}: {item.role}, {item.active ? "active" : "inactive"}; branches {item.branchIds.length ? item.branchIds.join(", ") : "all branches"}</li>)}</ul>
      {selectedMembership ? <>
        <h4>Update this workspace membership</h4>
        <div style={gridStyle}><label>Role<select style={inputStyle} value={memberRole} onChange={event => setMemberRole(event.target.value as AssignableRole)}>{roles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></label></div>
        <BranchChoices branches={allowedBranches(workspace?.branches ?? [])} selected={memberBranches} onChange={setMemberBranches} label={branchLabel} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          <button className="button primary" disabled={busy || !currentPassword} onClick={() => void runAction(auth => apiClient.updateMember(detail.userId, { ...auth, role: memberRole, branchIds: effectiveBranches(memberBranches) }, scope), "Member role and branch scope saved.")}>Save role and branches</button>
          <button className="button" disabled={busy || !currentPassword || detail.isOwner} onClick={() => void runAction(auth => apiClient.updateMember(detail.userId, { ...auth, active: !selectedMembership.active }, scope), selectedMembership.active ? "Member deactivated in this workspace." : "Member reactivated in this workspace.")}>{selectedMembership.active ? "Deactivate in workspace" : "Reactivate in workspace"}</button>
          <button className="button danger" disabled={busy || !currentPassword || detail.isOwner} onClick={() => { if (window.confirm("Remove this member from the current workspace only? Their account and other-tenant access will remain unchanged.")) void runAction(auth => apiClient.removeMember(detail.userId, auth, scope), "Workspace membership removed; other workspaces and tenants are unchanged."); }}>Remove from workspace</button>
          {viewerRole === "super_admin" && !detail.isOwner && <button className="button danger" disabled={busy || !currentPassword} onClick={() => { if (window.confirm(`Transfer organisation ownership to ${detail.name}? Both owners will be signed out.`)) void transferOwnership(detail.userId); }}>Transfer ownership to this member</button>}
        </div>
      </> : <p>This member has no active membership in the selected workspace.</p>}
      {detail.sessions.length > 0 && <><h4>Recent sessions</h4><ul>{detail.sessions.map((session, index) => <li key={`${session.createdAt}-${index}`}>{session.deviceLabel || "Unlabelled device"} · last seen {new Date(session.lastSeenAt).toLocaleString()} · expires {new Date(session.expiresAt).toLocaleString()} · {session.active ? "Active" : "Inactive"}</li>)}</ul></>}
      <h4>Assign an existing organisation member to a workspace</h4>
      <div style={gridStyle}><label>Workspace<select style={inputStyle} value={assignWorkspaceId} onChange={event => { setAssignWorkspaceId(event.target.value); setAssignBranches([]); }}><option value="">Select workspace</option>{workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Role<select style={inputStyle} value={assignRole} onChange={event => setAssignRole(event.target.value as AssignableRole)}>{roles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></label></div>
      <BranchChoices branches={allowedBranches(assignmentWorkspace?.branches ?? [])} selected={assignBranches} onChange={setAssignBranches} label={branchLabel} />
      <button className="button" style={{ marginTop: 10 }} disabled={busy || !currentPassword || !assignWorkspaceId} onClick={() => void runAction(auth => apiClient.assignMemberWorkspace(detail.userId, { ...auth, workspaceId: assignWorkspaceId, role: assignRole, branchIds: effectiveBranches(assignBranches) }, scope), "Workspace assignment saved.")}>Assign workspace access</button>
    </div>}
    <div style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>Create a private invitation</h3>
      <p>Creates a single-use invitation for one person by default. The QR is generated locally in your browser; no email is sent. The QR and copyable URL are bearer credentials—anyone holding them can claim the invitation, so share privately. The one-time preview clears when dismissed or when you switch workspaces.</p>
      <div style={gridStyle}><label>Email (optional)<input style={inputStyle} type="email" autoComplete="off" value={inviteEmail} onChange={event => setInviteEmail(event.target.value)} placeholder="member@example.com" /></label><label>Initial role<select style={inputStyle} value={inviteRole} onChange={event => setInviteRole(event.target.value as AssignableRole)}>{roles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></label><label>Token expires in hours<input style={inputStyle} type="number" min={1} max={720} value={inviteExpiry} onChange={event => setInviteExpiry(Number(event.target.value))} /></label></div>
      <BranchChoices branches={allowedBranches(workspace?.branches ?? [])} selected={inviteBranches} onChange={setInviteBranches} label={branchLabel} />
      <button className="button primary" style={{ marginTop: 10 }} disabled={busy || !currentPassword} onClick={() => void createInvitation()}>Create one-use token</button>
    </div>
    <div style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>Invitations</h3>
      <p>Workspace: {workspace?.name ?? "Current workspace"}</p>
      {invitations.length === 0 ? <p>No invitations in this workspace.</p> : <div className="panel-list">{invitations.map(item => <InvitationLifecycleEntry key={item.id} item={item} branches={workspace?.branches ?? []} busy={busy || !currentPassword} onResend={() => void resendInvitation(item)} onRevoke={() => { if (window.confirm("Revoke this bearer invitation? The link and QR will stop working.")) void runAction(auth => apiClient.revokeInvitation(item.id, auth, scope), "Invitation revoked."); }} />)}</div>}
    </div>
  </div>;
}

export function LocalInvitationQr({ value }: { value: string }) {
  return <QRCodeSVG value={value} size={256} level="H" includeMargin title="Locally generated one-time invitation QR code" style={{ width: "100%", height: "auto" }} />;
}

export function InvitationTokenPreview({ notice, workspaceName, branches, onCopy, onDismiss }: { notice: TokenNotice; workspaceName: string; branches: { id: string; name: string }[]; onCopy: () => void; onDismiss: () => void }) {
  return <div role="status" style={{ ...panelStyle, borderColor: "#d39a33", background: "#fff9e9" }}>
    <strong>Invitation preview — QR and copyable link, shown once</strong>
    <p>{notice.warning}</p>
    <p>The QR and link are bearer credentials. Anyone holding them can claim this invitation; share them privately.</p>
    <dl><div><dt>Status</dt><dd>Pending</dd></div><div><dt>Invited email</dt><dd>{notice.email ?? "Not restricted to a specific email"}</dd></div><div><dt>Role</dt><dd>{roleLabels[notice.role as AssignableRole] ?? notice.role}</dd></div><div><dt>Workspace</dt><dd>{workspaceName}</dd></div><div><dt>Branch scope</dt><dd>{branchScopeLabel(notice.branchIds, branches)}</dd></div><div><dt>Uses</dt><dd>{notice.uses} of {notice.maxUses} (single-use)</dd></div><div><dt>Expires</dt><dd><time dateTime={notice.expiresAt}>{formatInvitationDate(notice.expiresAt)}</time></dd></div></dl>
    <div style={{ width: 280, maxWidth: "100%", padding: 10, background: "#fff", border: "1px solid #e8d5ae", borderRadius: 6 }}><LocalInvitationQr value={notice.shortUrl} /></div>
    <code style={{ display: "block", overflowWrap: "anywhere", padding: 10, marginTop: 10, background: "#fff", border: "1px solid #e8d5ae", borderRadius: 6 }}>{notice.shortUrl}</code>
    <button type="button" className="button" style={{ marginTop: 10 }} onClick={onCopy}>Copy invitation link</button><button type="button" className="button" style={{ marginTop: 10, marginLeft: 8 }} onClick={onDismiss}>Dismiss</button>
  </div>;
}

export function InvitationLifecycleEntry({ item, branches, busy, onResend, onRevoke }: { item: MemberInvitation; branches: { id: string; name: string }[]; busy: boolean; onResend: () => void; onRevoke: () => void }) {
  const status = { pending: "Pending", claimed: "Claimed", expired: "Expired", revoked: "Revoked" }[item.status];
  return <div style={{ borderTop: "1px solid #e0e6ee", padding: "12px 0" }}>
    <strong>{item.email || "Email not specified"}</strong>
    <dl><div><dt>Role</dt><dd>{roleLabels[item.role as AssignableRole] ?? item.role}</dd></div><div><dt>Branch scope</dt><dd>{branchScopeLabel(item.branchIds, branches)}</dd></div><div><dt>Status</dt><dd>{status}</dd></div><div><dt>Uses</dt><dd>{item.uses} of {item.maxUses}</dd></div><div><dt>Expires</dt><dd><time dateTime={item.expiresAt}>{formatInvitationDate(item.expiresAt)}</time></dd></div></dl>
    {item.status === "pending" && <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}><button type="button" className="button" disabled={busy} onClick={onResend}>Resend (rotate link; new 72-hour expiry)</button><button type="button" className="button danger" disabled={busy} onClick={onRevoke}>Revoke</button></div>}
  </div>;
}

function branchScopeLabel(ids: string[], branches: { id: string; name: string }[]) {
  if (ids.length === 0) return "All branches";
  return ids.map(id => branches.find(branch => branch.id === id)?.name ?? `Branch ${id}`).join(", ");
}

function formatInvitationDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }).format(new Date(value));
}

function BranchChoices({ branches, selected, onChange, label }: { branches: { id: string; name: string }[]; selected: string[]; onChange: (ids: string[]) => void; label: string }) {
  return <fieldset style={{ border: 0, padding: 0, marginTop: 12 }}><legend>{label}</legend>{branches.length === 0 ? <p>No active branches in this workspace.</p> : <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>{branches.map(branch => <label key={branch.id} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><input type="checkbox" checked={selected.includes(branch.id)} onChange={event => onChange(event.target.checked ? [...selected, branch.id] : selected.filter(id => id !== branch.id))} />{branch.name}</label>)}</div>}</fieldset>;
}
