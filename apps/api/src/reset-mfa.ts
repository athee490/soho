import "dotenv/config";
import { createPool } from "./db.js";

const [email, operator, reason, confirmation] = process.argv.slice(2);
if (!email || !operator || !reason || confirmation !== "--confirm") {
  console.error("Usage: pnpm user:reset-mfa -- <email> <operator-name> <reason> --confirm");
  process.exit(2);
}
if (!process.env.MIGRATION_DATABASE_URL) {
  console.error("MIGRATION_DATABASE_URL must point to the restricted migration/admin connection; the runtime app credential is not accepted.");
  process.exit(2);
}
if (operator.trim().length < 2 || operator.length > 120 || reason.trim().length < 5 || reason.length > 500) {
  console.error("Provide an operator name (2–120 characters) and incident reason (5–500 characters).");
  process.exit(2);
}
const pool = createPool(process.env.MIGRATION_DATABASE_URL, "soho-one-mfa-reset");
try {
  const identity = await pool.query<{ role: string }>("SELECT current_user AS role");
  if (identity.rows[0]?.role === "soho_app") throw new Error("The restricted soho_app runtime identity cannot perform an administrative MFA reset.");
  const result = await pool.query<{ soho_admin_reset_mfa: boolean }>("SELECT public.soho_admin_reset_mfa($1,$2,$3)", [email.trim().toLowerCase(), operator.trim(), reason.trim()]);
  if (!result.rows[0]?.soho_admin_reset_mfa) throw new Error("No active account matched that email; no MFA state was changed.");
  console.info("MFA reset completed. Active sessions were revoked and the operator, reason and time were recorded.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "MFA reset failed.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
