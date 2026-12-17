import "dotenv/config";
import { createPool } from "./db.js";
import { assertPasswordPolicy, hashPassword } from "./password.js";
if (process.getuid?.() !== 0 && process.env.SOHO_ALLOW_SUDO !== "true") throw new Error("Password reset is host-console only; run as root/sudo or set the controlled SOHO_ALLOW_SUDO=true wrapper.");
const email = process.env.SOHO_RESET_EMAIL?.trim().toLowerCase(); const confirmation = process.env.SOHO_RESET_CONFIRM; const password = process.env.SOHO_RESET_PASSWORD;
if (!email || confirmation !== email || !password) throw new Error("Set SOHO_RESET_EMAIL, SOHO_RESET_CONFIRM to the exact email, and SOHO_RESET_PASSWORD.");
assertPasswordPolicy(password);
const pool = createPool(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL, "soho-one-user-reset");
try { const result = await pool.query("SELECT soho_reset_password($1,$2) AS reset", [email, await hashPassword(password)]); if (!result.rows[0]?.reset) throw new Error("No matching account was found."); console.info(`Password reset completed for ${email}; active sessions were revoked. The password is never logged.`); } finally { await pool.end(); }
