import "dotenv/config";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPool } from "./db.js";

const pool = createPool(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL, "soho-one-migrations");

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "../migrations");
const client = await pool.connect();
try {
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
  const files = (await readdir(migrationsDir)).filter(file => /^\d+_[a-z0-9_-]+\.sql$/.test(file)).sort();
  for (const filename of files) {
    const sql = await readFile(join(migrationsDir, filename), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const current = await client.query<{ checksum: string }>("SELECT checksum FROM schema_migrations WHERE version=$1", [filename]);
    if (current.rows[0]) {
      if (current.rows[0].checksum !== checksum) throw new Error(`Applied migration ${filename} was modified. Add a new migration instead.`);
      console.info(`[soho-db] already applied ${filename}`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (version,checksum) VALUES ($1,$2)", [filename, checksum]);
      await client.query("COMMIT");
      console.info(`[soho-db] applied ${filename}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  client.release();
  await pool.end();
}
