import { BrowserRouter } from "./app/router";
import WorkspaceShell from "./app/WorkspaceShell";

export default function App() {
  return <BrowserRouter><WorkspaceShell /></BrowserRouter>;
}
