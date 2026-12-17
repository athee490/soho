import "dotenv/config";
import { createPool } from "./db.js";
import { hashPassword } from "./password.js";
import { parseResetPasswordInput } from "./reset-password-input.js";

const MAX_INPUT_BYTES = 4096;

async function readResetInput(): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_INPUT_BYTES) throw new Error("The host-console reset input is too large.");
    chunks.push(buffer);
  }
  const fields = Buffer.concat(chunks).toString("utf8").split("\0");
  if (fields.length !== 6 || fields[5] !== "") throw new Error("The host-console reset input is incomplete.");
  return {
    email: fields[0],
    emailConfirmation: fields[1],
    newPassword: fields[2],
    passwordConfirmation: fields[3],
    operator: fields[4],
  };
}

async function main(): Promise<void> {
  if (process.argv[2] !== "--stdin") throw new Error("Use the interactive host-console command: sohoctl user reset-password.");
  const input = parseResetPasswordInput(await readResetInput());
  const adminUrl = process.env.MIGRATION_DATABASE_URL;
  if (!adminUrl) throw new Error("MIGRATION_DATABASE_URL is required for the host-console reset.");

  const pool = createPool(adminUrl, "soho-one-user-reset");
  try {
    const identity = await pool.query<{ role: string; allowed: boolean }>(
      "SELECT current_user AS role, has_function_privilege(current_user, 'public.soho_reset_password(text,text,text)', 'EXECUTE') AS allowed",
    );
    if (identity.rows[0]?.role === "soho_app" || !identity.rows[0]?.allowed) {
      throw new Error("The restricted migration/admin database connection is required; the runtime soho_app role cannot reset passwords.");
    }

    const result = await pool.query<{ reset: boolean }>(
      "SELECT public.soho_reset_password($1,$2,$3) AS reset",
      [input.email, await hashPassword(input.password), input.operator],
    );
    if (!result.rows[0]?.reset) throw new Error("No matching account was found; no password was changed.");
    console.info("Password reset completed. Active sessions were invalidated, and the operator and time were audited.");
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Host-console password reset failed.");
  process.exitCode = 1;
});
