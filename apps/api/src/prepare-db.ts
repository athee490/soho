import "dotenv/config";
import { createPool } from "./db.js";

const adminUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const appPassword = process.env.SOHO_APP_DB_PASSWORD;
if (!adminUrl) throw new Error("MIGRATION_DATABASE_URL is required for database preparation.");
if (!appPassword || appPassword.length < 24) throw new Error("SOHO_APP_DB_PASSWORD must contain at least 24 characters.");
const pool = createPool(adminUrl, "soho-one-role-setup");
try {
  const exists = await pool.query<{ exists: boolean }>("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'soho_app') AS exists");
  if (exists.rows[0]?.exists) await pool.query(`ALTER ROLE soho_app WITH LOGIN PASSWORD ${quoteLiteral(appPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  else await pool.query(`CREATE ROLE soho_app WITH LOGIN PASSWORD ${quoteLiteral(appPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  const database = await pool.query<{ name: string }>("SELECT current_database() AS name");
  await pool.query(`GRANT CONNECT ON DATABASE ${quoteIdentifier(database.rows[0]!.name)} TO soho_app`);
  await pool.query("GRANT USAGE ON SCHEMA public TO soho_app");
  console.info("Database runtime role soho_app is ready; it is not a superuser and cannot bypass row-level security.");
} finally { await pool.end(); }

function quoteLiteral(value: string) { return `'${value.replaceAll("'", "''")}'`; }
function quoteIdentifier(value: string) { return `"${value.replaceAll('"', '""')}"`; }
