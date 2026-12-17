import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountSecurityModal } from "./account-security";

describe("account security center", () => {
  it("renders device, security-alert, and read-only token controls in an accessible dialog", () => {
    const markup = renderToStaticMarkup(<AccountSecurityModal onClose={vi.fn()} onPasswordChanged={vi.fn()} mfaEnabled={false} mfaRequired={false} />);
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain("Devices &amp; sessions");
    expect(markup).toContain("Revoke all");
    expect(markup).toContain("Recent security activity");
    expect(markup).toContain("Personal API tokens (read-only)");
    expect(markup).toContain("The full token is shown once.");
    expect(markup).toContain("Create read-only token");
    expect(markup).toContain("New-device sign-ins are recorded");
  });
});
