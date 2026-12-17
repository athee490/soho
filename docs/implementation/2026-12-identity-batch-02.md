# Identity batch 02 — tasks ID-001 to ID-010

This batch adds the production foundations for the first ten identity and access tasks.

- **ID-001:** `install_state` is created once, locked with `FOR UPDATE`, and marked with the owner only after the full transaction succeeds. Bootstrap retries after completion are refused.
- **ID-002:** `deployment_domains` and `deployment-domain.ts` provide canonical, verified-host primitives and reject malformed Host values.
- **ID-003:** session records now have an absolute expiry plus a 30-minute idle expiry enforced by the database session lookup function; cookies remain HttpOnly/SameSite and secure in production.
- **ID-004:** bootstrap enforces a strong password policy. Password reset and email delivery remain open work and are not claimed complete.
- **ID-005:** MFA and recovery-code storage remain open work.
- **ID-006:** member administration remains open work; current membership lookup and server permission enforcement are retained.
- **ID-007/008:** invitations now have a digest-only token schema and constant-time token helper; claim/registration transaction endpoints remain open work.
- **ID-009:** QR lifecycle UI remains open work; no third-party QR service is introduced.
- **ID-010:** `evaluatePolicy` adds deny-by-default tenant, branch, owner, and posted-record checks over existing role permissions; full database-backed role tables and all-path adoption remain open work.

The batch is intentionally explicit about partial completion because the source specification defines identity, MFA, invitations, and database-backed RBAC as production acceptance gates.
