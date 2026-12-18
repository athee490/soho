import { createContext, useCallback, useContext, useEffect, useMemo, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from "react";

type RouterContextValue = { pathname: string; navigate: (to: string, options?: { replace?: boolean }) => void };
const RouterContext = createContext<RouterContextValue | null>(null);

function currentPathname() {
  return typeof window === "undefined" ? "/" : window.location.pathname;
}

export function preserveTenantContext(destination: URL, current: URL): URL {
  const result = new URL(destination.href);
  for (const key of ["org", "workspace", "branch"]) {
    if (!result.searchParams.has(key) && current.searchParams.has(key)) result.searchParams.set(key, current.searchParams.get(key)!);
  }
  return result;
}

export function BrowserRouter({ children }: { children: ReactNode }) {
  const [pathname, setPathname] = useState(currentPathname);
  useEffect(() => {
    const sync = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const navigate = useCallback((to: string, options: { replace?: boolean } = {}) => {
    const current = new URL(window.location.href);
    const destination = preserveTenantContext(new URL(to, window.location.origin), current);
    const next = `${destination.pathname}${destination.search}${destination.hash}`;
    if (options.replace) window.history.replaceState({ ...window.history.state }, "", next);
    else window.history.pushState({ ...window.history.state }, "", next);
    setPathname(window.location.pathname);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);
  const value = useMemo(() => ({ pathname, navigate }), [pathname, navigate]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useBrowserRouter() {
  const value = useContext(RouterContext);
  if (!value) throw new Error("useBrowserRouter must be used inside BrowserRouter.");
  return value;
}

type RouterLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };
export function RouterLink({ to, onClick, target, download, ...props }: RouterLinkProps) {
  const { navigate } = useBrowserRouter();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || target || download) return;
    event.preventDefault();
    navigate(to);
  };
  return <a {...props} href={to} target={target} download={download} onClick={handleClick} />;
}
