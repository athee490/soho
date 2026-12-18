import { BrowserRouter } from "./app/router";
import { TenantContextProvider } from "./app/tenant-context";
import WorkspaceShell from "./app/WorkspaceShell";

export default function App() {
  return <BrowserRouter><TenantContextProvider><WorkspaceShell /></TenantContextProvider></BrowserRouter>;
}
