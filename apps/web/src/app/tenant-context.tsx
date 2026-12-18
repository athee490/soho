import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OrgContext } from "@soho/contracts";
import { apiClient, type Membership, type SessionInfo } from "../api-client";
import { SERVER_MODE } from "../runtime-mode";
import { clearTenantSubscriptions } from "./tenant-subscriptions";

type Selection = { membership: Membership | null; branchId: string; revision: number };
type TenantSelectionContextValue = {
  apiSession: SessionInfo | null;
  authLoading: boolean;
  authError: string;
  membership: Membership | null;
  branchId: string;
  activeBranchId: string;
  contextKey: string;
  setSession: (session: SessionInfo) => void;
  clearSession: (error?: string) => void;
  selectContext: (organisationId: string, workspaceId: string, branchId?: string) => void;
};

const TenantSelectionContext = createContext<TenantSelectionContextValue | null>(null);
const OrgContextValue = createContext<OrgContext | null>(null);
const validUuid = (value: string | null | undefined): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function chooseMembershipContext(memberships: Membership[], search: string): { membership: Membership | null; branchId: string } {
  const params = new URLSearchParams(search);
  const organisationId = params.get("org");
  const workspaceId = params.get("workspace");
  const requestedBranchId = params.get("branch");
  const requested = memberships.find(item => item.organisationId === organisationId && item.workspaceId === workspaceId);
  const membership = requested ?? memberships[0] ?? null;
  if (!membership) return { membership: null, branchId: "" };
  const branchId = requested === membership && requestedBranchId && membership.branchIds.includes(requestedBranchId)
    ? requestedBranchId
    : membership.branchIds[0] ?? "";
  return { membership, branchId };
}

function persistContextToUrl(membership: Membership | null, branchId: string, replace = false): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (membership) {
    url.searchParams.set("org", membership.organisationId);
    url.searchParams.set("workspace", membership.workspaceId);
    if (branchId) url.searchParams.set("branch", branchId);
    else url.searchParams.delete("branch");
  } else {
    url.searchParams.delete("org");
    url.searchParams.delete("workspace");
    url.searchParams.delete("branch");
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (replace) window.history.replaceState({ ...window.history.state, sohoTenantContext: true }, "", next);
  else window.history.pushState({ ...window.history.state, sohoTenantContext: true }, "", next);
}

export function TenantContextProvider({ children }: { children: ReactNode }) {
  const [apiSession, setApiSession] = useState<SessionInfo | null>(null);
  const [authLoading, setAuthLoading] = useState(SERVER_MODE);
  const [authError, setAuthError] = useState("");
  const [selection, setSelection] = useState<Selection>({ membership: null, branchId: "", revision: 0 });
  const sessionRef = useRef<SessionInfo | null>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const applySelection = useCallback((membership: Membership | null, branchId: string, persist: "push" | "replace" | "none") => {
    const previous = selectionRef.current;
    const changed = previous.membership?.organisationId !== membership?.organisationId || previous.membership?.workspaceId !== membership?.workspaceId || previous.branchId !== branchId;
    if (changed) clearTenantSubscriptions();
    if (persist === "push") persistContextToUrl(membership, branchId);
    else if (persist === "replace") persistContextToUrl(membership, branchId, true);
    const next = { membership, branchId, revision: previous.revision + (changed ? 1 : 0) };
    selectionRef.current = next;
    setSelection(next);
  }, []);

  const installSession = useCallback((session: SessionInfo) => {
    sessionRef.current = session;
    setApiSession(session);
    setAuthError("");
    const selected = chooseMembershipContext(session.memberships, typeof window === "undefined" ? "" : window.location.search);
    applySelection(selected.membership, selected.branchId, "replace");
  }, [applySelection]);

  const setSession = useCallback((session: SessionInfo) => {
    installSession(session);
    setAuthLoading(false);
  }, [installSession]);

  const clearSession = useCallback((error = "") => {
    sessionRef.current = null;
    setApiSession(null);
    setAuthError(error);
    applySelection(null, "", "replace");
  }, [applySelection]);

  const selectContext = useCallback((organisationId: string, workspaceId: string, requestedBranchId?: string) => {
    const session = sessionRef.current;
    const membership = session?.memberships.find(item => item.organisationId === organisationId && item.workspaceId === workspaceId) ?? null;
    if (!membership) return;
    const branchId = requestedBranchId && membership.branchIds.includes(requestedBranchId) ? requestedBranchId : membership.branchIds[0] ?? "";
    applySelection(membership, branchId, "push");
  }, [applySelection]);

  useEffect(() => {
    if (!SERVER_MODE) return;
    let cancelled = false;
    void apiClient.me().then(session => { if (!cancelled) { installSession(session); setAuthLoading(false); } })
      .catch(error => { if (!cancelled) { setAuthError(error instanceof Error ? error.message : "Sign in required."); setAuthLoading(false); } });
    return () => { cancelled = true; };
  }, [installSession]);

  useEffect(() => () => clearTenantSubscriptions(), []);

  useEffect(() => {
    if (!SERVER_MODE) return;
    const restoreFromHistory = () => {
      const session = sessionRef.current;
      if (!session) return;
      const requested = chooseMembershipContext(session.memberships, window.location.search);
      const params = new URLSearchParams(window.location.search);
      const isValid = requested.membership !== null && requested.membership.organisationId === params.get("org") && requested.membership.workspaceId === params.get("workspace") && (!params.has("branch") || requested.branchId === params.get("branch"));
      applySelection(requested.membership, requested.branchId, isValid ? "none" : "replace");
    };
    window.addEventListener("popstate", restoreFromHistory);
    return () => window.removeEventListener("popstate", restoreFromHistory);
  }, [applySelection]);

  const membership = selection.membership;
  const activeBranchId = membership?.branchIds.includes(selection.branchId) ? selection.branchId : membership?.branchIds[0] ?? "";
  const contextKey = `${membership?.organisationId ?? "none"}:${membership?.workspaceId ?? "none"}:${activeBranchId || "all"}:${selection.revision}`;
  const value = useMemo<TenantSelectionContextValue>(() => ({ apiSession, authLoading, authError, membership, branchId: selection.branchId, activeBranchId, contextKey, setSession, clearSession, selectContext }), [apiSession, authLoading, authError, membership, selection.branchId, activeBranchId, contextKey, setSession, clearSession, selectContext]);
  return <TenantSelectionContext.Provider value={value}>{children}</TenantSelectionContext.Provider>;
}

export function useTenantContext(): TenantSelectionContextValue {
  const value = useContext(TenantSelectionContext);
  if (!value) throw new Error("useTenantContext must be used inside TenantContextProvider.");
  return value;
}

export function OrgContextProvider({ value, children }: { value: OrgContext; children: ReactNode }) {
  return <OrgContextValue.Provider value={value}>{children}</OrgContextValue.Provider>;
}

export function useOrgContext(): OrgContext {
  const value = useContext(OrgContextValue);
  if (!value) throw new Error("useOrgContext must be used inside the authenticated workspace shell.");
  return value;
}

export function isValidContextIdentifier(value: string | null | undefined): value is string {
  return validUuid(value);
}
