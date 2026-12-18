type TenantSubscriptionCloser = () => void;

const tenantSubscriptions = new Set<TenantSubscriptionCloser>();

export function registerTenantSubscription(close: TenantSubscriptionCloser): () => void {
  tenantSubscriptions.add(close);
  return () => tenantSubscriptions.delete(close);
}

export function clearTenantSubscriptions(): void {
  for (const close of [...tenantSubscriptions]) {
    try { close(); } catch { /* continue closing the remaining tenant-scoped connections */ }
  }
  tenantSubscriptions.clear();
}
