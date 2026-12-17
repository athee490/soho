# PL-002 — Create reusable design system

**Status:** Complete. **Stage:** 2/8. **Progress:** 19/32 Stage 2 tasks and 19/170 tasks overall. **Next:** `PL-003`, server-only production mode.

## Implementation and acceptance

Added `@soho/ui` as a workspace package. It defines semantic design tokens and shared buttons, icon buttons, text/date/money/select/textarea fields, status pills, data tables, empty/loading/error states, toasts, dialogs, and menus. Fields generate stable IDs, connect labels and validation messages, and expose invalid state. Dialogs trap focus, close on Escape, and restore prior focus. Menus expose expanded state and support arrow, Home/End, and Escape navigation.

The web app imports the shared token stylesheet. The existing component facade re-exports the shared controls. The record-creation flow now uses the shared dialog, fields, and buttons. The workspace switcher uses the shared menu. Mobile navigation exposes expanded/controls attributes, hides the closed drawer from keyboard focus, traps Tab within the open drawer, and restores focus when it closes.

The global styles map legacy Soho variables to semantic tokens and add shared primitive states while retaining the existing visual language. A source audit found no raw HTML `<input>`, `<select>`, `<textarea>`, or `<button>` tags in feature modules; those modules consume the shared app component facade.

The UI package has rendered-markup regression snapshots and ARIA contract tests. A React-rendered visual gallery uses the actual token and app styles. Chromium compares it against the committed [core-primitives pixel baseline](../../packages/ui/visual/core-primitives.png) through `pnpm test:visual`.

## Verification

- `pnpm test` passes: contracts **7/7**, UI **4/4**, web **13/13**, and API **60 passed / 28 skipped**. The skipped API tests require the PostgreSQL integration environment.
- `pnpm typecheck` passes across contracts, UI, web, and API.
- `VITE_AUTH_MODE=server pnpm build` passes for contracts, web, API, and worker.
- `pnpm test:visual` passes twice consecutively with **0 changed pixels**. The fixture disables spinner animation for deterministic screenshots; the threshold is **0.5%**.
- Browser smoke checks confirm the record dialog labels all five controls, moves focus into the dialog, and restores focus to its launcher. Mobile navigation wraps Tab from its last focusable control to the first and closes on Escape with focus returned to its trigger. Chromium renders the real preview at **390 × 844** with the mobile navigation closed by default.
- The forwarded preview remains available at `https://5173-i4icu8b33kwidpbtb5edm-bb4aa33b.sg1.manus.computer/`. It uses synthetic demo data. No production or VPS deployment has occurred.

No database migration was required.
