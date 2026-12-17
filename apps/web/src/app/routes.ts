import type { ModuleKey } from "@soho/contracts";

export type FeatureRoute = { id: ModuleKey; path: string; label: string; group: "Main" | "Workspace" | "Admin" };

export const featureRoutes: FeatureRoute[] = [
  { id: "home", path: "/home", label: "Home", group: "Main" },
  { id: "books", path: "/books", label: "Soho Books", group: "Main" },
  { id: "crm", path: "/crm", label: "Soho CRM", group: "Main" },
  { id: "people", path: "/people", label: "Soho People", group: "Main" },
  { id: "inventory", path: "/inventory", label: "Soho Inventory", group: "Main" },
  { id: "desk", path: "/desk", label: "Soho Desk", group: "Main" },
  { id: "projects", path: "/projects", label: "Soho Projects", group: "Main" },
  { id: "cliq", path: "/cliq", label: "Soho Cliq", group: "Main" },
  { id: "mail", path: "/mail", label: "Soho Mail", group: "Main" },
  { id: "reports", path: "/reports", label: "Reports", group: "Workspace" },
  { id: "calendar", path: "/calendar", label: "Calendar", group: "Workspace" },
  { id: "files", path: "/files", label: "Files", group: "Workspace" },
  { id: "settings", path: "/settings", label: "Settings", group: "Admin" },
];

export function routePath(module: ModuleKey) {
  return featureRoutes.find(route => route.id === module)?.path ?? "/home";
}

export function resolveRoute(pathname: string): FeatureRoute | undefined {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (normalized === "/") return featureRoutes[0];
  return featureRoutes.find(route => route.path === normalized);
}
