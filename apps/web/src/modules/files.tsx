import { FolderOpen } from "lucide-react";
import { PageTitle, StatusPill } from "../components";
import type { ScreenActions } from "./types";

export function FilesScreen({ actions }: { actions: ScreenActions }) {
  return <><PageTitle eyebrow="Shared workspace" title="Files" description="Attachments are designed to live in organisation-scoped object storage, not in database rows." actions={<button className="button primary" onClick={() => actions.toast("File upload requires configured S3-compatible storage, size limits and access policy.")}>Upload file</button>} /><div className="grid report-grid">{[{ title: "Invoice documents", detail: "PDF-ready invoices and customer attachments." }, { title: "People documents", detail: "Restricted employee files and reviewed payslip outputs." }, { title: "Project files", detail: "Project documents with membership-based access." }].map(item => <div className="card report-card" key={item.title}><h3>{item.title}</h3><p>{item.detail}</p><StatusPill value="Storage not configured" tone="orange" /></div>)}</div><div style={{ marginTop: 14 }} className="subtle-note"><FolderOpen /><div><strong>Safe file boundary:</strong> production upload/download paths need tenant-scoped authorization, generated storage keys, content type/size checks and safe download headers.</div></div></>;
}
