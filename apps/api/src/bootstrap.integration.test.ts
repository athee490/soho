import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const apiDirectory = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pool = testDatabaseUrl ? new Pool({ connectionString: testDatabaseUrl, max: 4 }) : undefined;
let lockClient: PoolClient | undefined;

/**
 * These tests require an isolated PostgreSQL database with the production
 * migrations already applied. Never point TEST_DATABASE_URL at a real install.
 */
async function runBootstrap(email: string, organisationName: string): Promise<{ code: number | null; output: string }> {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for bootstrap integration tests.");
  return new Promise((resolveResult, reject) => {
    const child = spawn("pnpm", ["exec", "tsx", "src/bootstrap.ts"], {
      cwd: apiDirectory,
      env: {
        ...process.env,
        MIGRATION_DATABASE_URL: testDatabaseUrl,
        BOOTSTRAP_OWNER_EMAIL: email,
        BOOTSTRAP_OWNER_NAME: "Soho Test Owner",
        BOOTSTRAP_OWNER_PASSWORD: "Valid-Test-Password-42!",
        BOOTSTRAP_ORGANISATION_NAME: organisationName,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.once("error", reject);
    child.once("close", code => resolveResult({ code, output }));
  });
}

describe.skipIf(!testDatabaseUrl)("ID-001 owner bootstrap integration", () => {
  beforeAll(async () => {
    lockClient = await pool!.connect();
    await lockClient.query("SELECT pg_advisory_lock(726002001)");
    await pool!.query("SELECT 1 FROM install_state WHERE id=true");
  });

  beforeEach(async () => {
    // Each case starts from the migrated schema but no application data.
    await pool!.query("TRUNCATE TABLE users, organisations CASCADE");
    await pool!.query("INSERT INTO install_state (id) VALUES (true) ON CONFLICT (id) DO UPDATE SET owner_user_id=NULL, completed_at=NULL, updated_at=now()");
  });

  afterAll(async () => {
    if (lockClient) {
      await lockClient.query("SELECT pg_advisory_unlock(726002001)");
      lockClient.release();
    }
    await pool?.end();
  });

  it("allows exactly one owner when two setup attempts race", async () => {
    const attempts = await Promise.all([
      runBootstrap("owner-one@example.test", "Concurrent Test Org"),
      runBootstrap("owner-two@example.test", "Concurrent Test Org"),
    ]);

    expect(attempts.filter(result => result.code === 0)).toHaveLength(1);
    expect(attempts.filter(result => result.code !== 0)).toHaveLength(1);

    const result = await pool!.query<{
      users: string;
      organisations: string;
      workspaces: string;
      branches: string;
      memberships: string;
      owner_user_id: string | null;
      completed_at: Date | null;
    }>(`
      SELECT
        (SELECT count(*)::text FROM users) AS users,
        (SELECT count(*)::text FROM organisations) AS organisations,
        (SELECT count(*)::text FROM workspaces) AS workspaces,
        (SELECT count(*)::text FROM branches) AS branches,
        (SELECT count(*)::text FROM memberships) AS memberships,
        owner_user_id::text,
        completed_at
      FROM install_state WHERE id=true
    `);
    expect(result.rows[0]).toMatchObject({ users: "1", organisations: "1", workspaces: "1", branches: "1", memberships: "1" });
    expect(result.rows[0]?.owner_user_id).toBeTruthy();
    expect(result.rows[0]?.completed_at).toBeTruthy();
  });

  it("rolls back a failed setup completely and permits a safe retry", async () => {
    await pool!.query("INSERT INTO organisations (name, slug) VALUES ('Existing row', 'soho-retry-org')");

    const failed = await runBootstrap("retry-owner@example.test", "Soho Retry Org");
    expect(failed.code).not.toBe(0);
    expect((await pool!.query("SELECT count(*)::int AS count FROM users")).rows[0]?.count).toBe(0);
    expect((await pool!.query("SELECT owner_user_id, completed_at FROM install_state WHERE id=true")).rows[0]).toMatchObject({ owner_user_id: null, completed_at: null });

    await pool!.query("DELETE FROM organisations WHERE slug='soho-retry-org'");
    const retried = await runBootstrap("retry-owner@example.test", "Soho Retry Org");
    expect(retried.code).toBe(0);
    expect((await pool!.query("SELECT count(*)::int AS count FROM users")).rows[0]?.count).toBe(1);
  });
});
