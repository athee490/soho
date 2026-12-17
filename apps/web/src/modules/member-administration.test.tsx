import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MemberInvitation } from "../api-client";
import { InvitationLifecycleEntry, InvitationTokenPreview, LocalInvitationQr } from "./member-administration";

const branchId = "0e6dd8c0-0434-41b7-92d2-680145b14710";
const branches = [{ id: branchId, name: "Bengaluru HQ" }];
const expiresAt = "2026-12-18T12:30:00.000Z";
const invitation: MemberInvitation = {
  id: "a05b1e61-cd6f-4af7-9ad1-923bccd4430f",
  email: "member@example.test",
  role: "employee",
  branchIds: [branchId],
  expiresAt,
  uses: 0,
  maxUses: 1,
  revokedAt: null,
  createdAt: "2026-12-17T12:30:00.000Z",
  status: "pending",
};

describe("invitation QR lifecycle", () => {
  it("renders a self-contained accessible SVG without external QR resources", () => {
    const markup = renderToStaticMarkup(<LocalInvitationQr value="https://soho.example.test/invite/claim#token=sample" />);
    expect(markup).toContain("<svg");
    expect(markup).toContain("<path");
    expect(markup).toContain("Locally generated one-time invitation QR code");
    expect(markup).toMatch(/viewBox="0 0 \d+ \d+"/);
    expect(markup).not.toMatch(/(?:src|href)="https?:\/\//i);
  });

  it("previews the exact invitation policy beside the QR and copyable bearer link", () => {
    const markup = renderToStaticMarkup(<InvitationTokenPreview
      notice={{ shortUrl: "https://soho.example.test/invite/claim#token=private-token", expiresAt, warning: "Share privately.", email: invitation.email, role: invitation.role, branchIds: invitation.branchIds, maxUses: 1, status: "pending", uses: 0 }}
      workspaceName="Main workspace"
      branches={branches}
      now={Date.parse("2026-12-17T00:00:00.000Z")}
      onCopy={vi.fn()}
      onDismiss={vi.fn()}
    />);
    expect(markup).toContain("Invitation preview");
    expect(markup).toContain("Status</dt><dd>Pending");
    expect(markup).toContain("member@example.test");
    expect(markup).toContain("Employee");
    expect(markup).toContain("Main workspace");
    expect(markup).toContain("Bengaluru HQ");
    expect(markup).toContain("0 of 1 (single-use)");
    expect(markup).toContain(`dateTime="${expiresAt}"`);
    expect(markup).toContain("Anyone holding them can claim");
    expect(markup).toContain("https://soho.example.test/invite/claim#token=private-token");
    expect(markup).toContain("Copy invitation link");
    expect(markup).toContain("<svg");
  });

  it("hides the expired one-time QR and bearer URL", () => {
    const markup = renderToStaticMarkup(<InvitationTokenPreview
      notice={{ shortUrl: "https://soho.example.test/invite/claim#token=expired-private-token", expiresAt, warning: "Share privately.", email: invitation.email, role: invitation.role, branchIds: invitation.branchIds, maxUses: 1, status: "pending", uses: 0 }}
      workspaceName="Main workspace"
      branches={branches}
      now={Date.parse("2026-12-19T00:00:00.000Z")}
      onCopy={vi.fn()}
      onDismiss={vi.fn()}
    />);
    expect(markup).toContain("Status</dt><dd>Expired");
    expect(markup).toContain("Create a new invitation");
    expect(markup).not.toContain("expired-private-token");
    expect(markup).not.toContain("<svg");
    expect(markup).not.toContain("Copy invitation link");
  });

  it("shows lifecycle scope, status, use count, expiry, and only pending resend/revoke actions", () => {
    const pendingMarkup = renderToStaticMarkup(<InvitationLifecycleEntry item={invitation} branches={branches} busy={false} now={Date.parse("2026-12-17T00:00:00.000Z")} onResend={vi.fn()} onRevoke={vi.fn()} />);
    expect(pendingMarkup).toContain("Bengaluru HQ");
    expect(pendingMarkup).toContain("Pending");
    expect(pendingMarkup).toContain("0 of 1");
    expect(pendingMarkup).toContain(`dateTime="${expiresAt}"`);
    expect(pendingMarkup).toContain("Resend (rotate link; new 72-hour expiry)");
    expect(pendingMarkup).toContain("Revoke");

    const claimedMarkup = renderToStaticMarkup(<InvitationLifecycleEntry item={{ ...invitation, status: "claimed", uses: 1 }} branches={branches} busy={false} onResend={vi.fn()} onRevoke={vi.fn()} />);
    expect(claimedMarkup).toContain("Claimed");
    expect(claimedMarkup).not.toContain("Resend");
    expect(claimedMarkup).not.toContain("Revoke");

    const expiredMarkup = renderToStaticMarkup(<InvitationLifecycleEntry item={invitation} branches={branches} busy={false} now={Date.parse("2026-12-19T00:00:00.000Z")} onResend={vi.fn()} onRevoke={vi.fn()} />);
    expect(expiredMarkup).toContain("Expired");
    expect(expiredMarkup).not.toContain("Resend");
    expect(expiredMarkup).not.toContain("Revoke");
  });
});
