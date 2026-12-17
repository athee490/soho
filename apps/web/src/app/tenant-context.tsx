import { createContext, useContext, type ReactNode } from "react";
import type { OrgContext } from "@soho/contracts";

const TenantContext = createContext<OrgContext | null>(null);

export function TenantContextProvider({ value, children }: { value: OrgContext; children: ReactNode }) {
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useTenantContext() {
  const tenant = useContext(TenantContext);
  if (!tenant) throw new Error("useTenantContext must be used inside the authenticated workspace shell.");
  return tenant;
}
