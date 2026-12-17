import { writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button, DataTable, DateField, Dialog, EmptyState, ErrorState, LoadingState, Menu, MenuItem, MoneyField, SelectField, StatusPill, TextAreaField, TextField, Toast } from "./components";

const visualHtml = "/tmp/soho-ui-visual-regression.html";

function renderGallery() {
  return renderToStaticMarkup(createElement("main", { className: "visual-gallery" },
    createElement("header", { className: "visual-heading" }, createElement("span", { className: "eyebrow" }, "SOHO ONE · SHARED UI"), createElement("h1", null, "Core component states"), createElement("p", null, "Token-driven controls, feedback, tables and accessible overlays.")),
    createElement("section", { className: "visual-card" },
      createElement("h2", null, "Buttons and status"),
      createElement("div", { className: "visual-row" }, createElement(Button, { variant: "primary" }, "Save changes"), createElement(Button, null, "Cancel"), createElement(Button, { variant: "ghost" }, "More options"), createElement(StatusPill, { value: "Approved" }), createElement(StatusPill, { value: "In progress" }), createElement(StatusPill, { value: "Overdue" })),
    ),
    createElement("section", { className: "visual-card" },
      createElement("h2", null, "Form controls and validation"),
      createElement("div", { className: "form-grid" },
        createElement(TextField, { label: "Workspace name", defaultValue: "Bengaluru Operations", hint: "Visible to your team." }),
        createElement(DateField, { label: "Start date", defaultValue: "2026-12-17" }),
        createElement(MoneyField, { label: "Monthly budget (INR)", defaultValue: "125000", error: "Confirm the approved amount." }),
        createElement(SelectField, { label: "Branch", defaultValue: "blr", options: [{ value: "blr", label: "Bengaluru HQ" }, { value: "mum", label: "Mumbai office" }] }),
        createElement(TextAreaField, { label: "Notes", rows: 2, defaultValue: "Shared primitives keep forms consistent." }),
      ),
    ),
    createElement("section", { className: "visual-card" },
      createElement("h2", null, "Table and feedback states"),
      createElement(DataTable<{ id: string; invoice: string; total: string }>, { caption: "Recent invoices", rows: [{ id: "1", invoice: "INV-2026-0148", total: "₹2,83,200" }, { id: "2", invoice: "INV-2026-0147", total: "₹94,400" }], columns: [{ key: "invoice", title: "Invoice", render: row => row.invoice }, { key: "total", title: "Total", render: row => row.total, align: "right" }] }),
      createElement("div", { className: "visual-feedback" }, createElement(EmptyState, { title: "No matching records", description: "Adjust the filters to see results." }), createElement(LoadingState, { label: "Loading workspace" }), createElement(ErrorState, { description: "The request could not be completed." })),
    ),
    createElement("section", { className: "visual-card" }, createElement("h2", null, "Dialog and menu"), createElement(Menu, { label: "Actions" }, createElement(MenuItem, { onSelect: () => undefined }, "Edit workspace"), createElement(MenuItem, { onSelect: () => undefined }, "Archive")), createElement(Dialog, { title: "Create record", description: "Enter details before saving.", onClose: () => undefined }, createElement("p", null, "Dialog spacing and focus treatment."), createElement("div", { className: "modal-actions" }, createElement(Button, null, "Cancel"), createElement(Button, { variant: "primary" }, "Save record")))),
    createElement(Toast, { tone: "success" }, "Workspace changes saved."),
  ));
}

describe("Soho UI pixel visual fixture", () => {
  it("renders the shared component gallery with the real token and app styles", () => {
    const markup = renderGallery();
    const tokenCss = new URL("./tokens.css", import.meta.url).href;
    const appCss = new URL("../../../apps/web/src/styles.css", import.meta.url).href;
    const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${tokenCss}"><link rel="stylesheet" href="${appCss}"><style>
      *{box-sizing:border-box}body{margin:0;padding:28px;background:var(--soho-color-page);color:var(--soho-color-ink);font-family:var(--soho-font-body)}.visual-gallery{width:100%;max-width:1040px;margin:0 auto;padding:26px;border:1px solid var(--soho-color-line);border-radius:16px;background:var(--soho-color-surface);box-shadow:var(--soho-shadow-card)}.visual-heading{margin-bottom:18px}.visual-heading h1{margin:5px 0;font-size:23px;color:var(--soho-color-heading)}.visual-heading p{margin:0;color:var(--soho-color-muted);font-size:12px}.visual-card{margin-top:14px;padding:15px;border:1px solid var(--soho-color-line);border-radius:var(--soho-radius-lg);background:var(--soho-color-surface)}.visual-card h2{margin:0 0 12px;color:var(--soho-color-heading);font-size:13px}.visual-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.visual-feedback{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:14px}.visual-feedback>*{min-height:80px;padding:10px;border:1px dashed var(--soho-color-line);border-radius:8px}.visual-gallery .ui-spinner{animation:none}.visual-gallery .ui-dialog-backdrop{position:relative!important;inset:auto!important;z-index:auto!important;display:block!important;min-height:0!important;padding:0!important;background:transparent!important}.visual-gallery .ui-dialog{width:100%;max-width:430px;margin:12px auto 0!important;padding:14px!important;box-shadow:var(--soho-shadow-dialog)}.visual-gallery .ui-dialog .modal-head{margin-bottom:8px}.visual-gallery .ui-dialog .modal-head p{margin:3px 0 0}.visual-gallery .ui-menu[open]>[role=menu]{position:static;box-shadow:none;margin-top:6px}.visual-gallery .ui-toast{position:static;display:inline-block;margin-top:14px;box-shadow:none}.visual-gallery .ui-input{font-size:11px}.visual-gallery .form-grid{gap:11px}
    </style></head><body>${markup}<script>document.querySelectorAll('.ui-menu').forEach(menu=>menu.open=true)</script></body></html>`;
    writeFileSync(visualHtml, document);
    expect(markup).toContain("Core component states");
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('role="menuitem"');
    expect(markup).toContain('class="ui-input-affix"');
  });
});
