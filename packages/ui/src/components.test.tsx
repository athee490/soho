import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, DataTable, DateField, Dialog, EmptyState, ErrorState, LoadingState, Menu, MenuItem, MoneyField, SelectField, StatusPill, TextAreaField, TextField, Toast } from "./components";

describe("Soho UI primitive snapshots", () => {
  it("matches the stable rendered markup for the core control set", () => {
    const html = renderToStaticMarkup(createElement("div", null,
      createElement(Button, { variant: "primary" }, "Save"),
      createElement(StatusPill, { value: "Approved" }),
      createElement(TextField, { label: "Workspace name", required: true, hint: "Visible to your team" }),
      createElement(DateField, { label: "Start date", required: true }),
      createElement(MoneyField, { label: "Budget (INR)", error: "Enter a valid amount" }),
      createElement(SelectField, { label: "Branch", options: ["Bengaluru", { value: "blr-2", label: "Bengaluru North" }] }),
      createElement(TextAreaField, { label: "Description", rows: 3 }),
      createElement(DataTable<{ id: string; number: string }>, { caption: "Invoices", rows: [{ id: "inv-1", number: "INV-1" }], columns: [{ key: "number", title: "Invoice", render: row => row.number }] }),
      createElement(EmptyState, { title: "No invoices", description: "Create an invoice to get started." }),
      createElement(LoadingState, { label: "Loading invoices…" }),
      createElement(ErrorState, { description: "Try again." }),
      createElement(Toast, null, "Saved."),
      createElement(Dialog, { title: "Create record", description: "Enter the record details.", onClose: () => undefined }, createElement(Button, { variant: "primary" }, "Save")),
      createElement(Menu, { label: "Actions" }, createElement(MenuItem, { onSelect: () => undefined }, "Edit")),
    ));
    expect(html).toMatchSnapshot();
  });
});

describe("Soho UI accessibility contracts", () => {
  it("associates each form label, error, and hint with its control", () => {
    const html = renderToStaticMarkup(createElement("div", null,
      createElement(TextField, { label: "Email address", type: "email", required: true, hint: "Use your work email.", error: "Enter a valid email." }),
      createElement(SelectField, { label: "Workspace", options: ["Bengaluru"], required: true }),
      createElement(DateField, { label: "Due date" }),
      createElement(MoneyField, { label: "Invoice amount" }),
      createElement(TextAreaField, { label: "Notes" }),
    ));
    expect(html.match(/<label[^>]+for="([^"]+)"/g)).toHaveLength(5);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('type="date"');
    expect(html).toContain('inputMode="decimal"');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const referencedIds = [...html.matchAll(/aria-describedby="([^"]+)"/g)].flatMap(match => (match[1] ?? "").split(/\s+/));
    expect(referencedIds.every(id => ids.includes(id))).toBe(true);
  });

  it("exposes semantic dialog, menu, table, status, and live-state roles", () => {
    const html = renderToStaticMarkup(createElement("div", null,
      createElement(Dialog, { title: "Confirm action", onClose: () => undefined }, "Details"),
      createElement(Menu, { label: "More actions" }, createElement(MenuItem, { onSelect: () => undefined }, "Edit")),
      createElement(DataTable<{ id: string; name: string }>, { caption: "Customers", rows: [{ id: "c-1", name: "Northstar" }], columns: [{ key: "name", title: "Name", render: row => row.name }] }),
      createElement(StatusPill, { value: "Paid" }),
      createElement(LoadingState),
      createElement(ErrorState, { description: "Retry." }),
      createElement(Toast, null, "Updated."),
    ));
    expect(html).toContain('role="dialog" aria-modal="true" aria-labelledby=');
    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(labelledBy).toBeTruthy();
    expect(html).toContain(`id="${labelledBy}"`);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('role="menuitem"');
    expect(html).toContain('<caption class="ui-visually-hidden">Customers</caption>');
    expect(html).toContain('scope="col"');
    expect(html).toContain('role="status"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="polite"');
  });
});
