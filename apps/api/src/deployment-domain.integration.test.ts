import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { issueDomainVerificationChallenge, verifyAndRecordDomainTxtChallenge } from "./deployment-domain.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const apiDirectory = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pool = testDatabaseUrl ? new Pool({ connectionString: testDatabaseUrl, max: 4 }) : undefined;
let lockClient: PoolClient | undefined;
let apiProcess: ReturnType<typeof spawn> | undefined;
let apiOutput = "";

async function runBootstrap(): Promise<{ code: number | null; output: string }> {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for deployment-domain integration tests.");
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/bootstrap.ts"], {
      cwd: apiDirectory,
      env: {
        ...process.env,
        MIGRATION_DATABASE_URL: testDatabaseUrl,
        SOHO_PUBLIC_HOSTNAME: "primary.example.test",
        BOOTSTRAP_OWNER_EMAIL: "domain-owner@example.test",
        BOOTSTRAP_OWNER_NAME: "Domain Test Owner",
        BOOTSTRAP_OWNER_PASSWORD: "Valid-Test-Password-42!",
        BOOTSTRAP_ORGANISATION_NAME: "Primary Domain Org",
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

async function availablePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const listener = createTcpServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      if (!address || typeof address === "string") { listener.close(); reject(new Error("Could not allocate an API test port.")); return; }
      listener.close(error => error ? reject(error) : resolvePort(address.port));
    });
  });
}

function httpJson(port: number, host: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  return new Promise((resolveResponse, reject) => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port,
      path,
      method: body === undefined ? "GET" : "POST",
      headers: { host, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    }, response => {
      let responseText = "";
      response.setEncoding("utf8").on("data", chunk => { responseText += chunk; });
      response.once("end", () => {
        let data: any = {};
        try { data = responseText ? JSON.parse(responseText) : {}; } catch { data = { raw: responseText }; }
        resolveResponse({ status: response.statusCode ?? 0, data });
      });
    });
    request.once("error", reject);
    request.setTimeout(5000, () => request.destroy(new Error("HTTP test request timed out.")));
    if (body === undefined) request.end(); else request.end(JSON.stringify(body));
  });
}

async function startApi(): Promise<{ child: ReturnType<typeof spawn>; port: number }> {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for deployment-domain integration tests.");
  const port = await availablePort();
  apiOutput = "";
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: apiDirectory,
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_APP_DATABASE_URL ?? testDatabaseUrl,
      SOHO_PUBLIC_HOSTNAME: "primary.example.test",
      NODE_ENV: "production",
      JWT_SECRET: "soho-test-jwt-secret-with-over-32-characters-00000000",
      PORT: String(port),
      APP_ORIGINS: "https://primary.example.test,https://custom.example.test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8").on("data", chunk => { apiOutput += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { apiOutput += chunk; });
  apiProcess = child;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error(`Test API exited before becoming ready: ${apiOutput}`);
    try {
      const response = await httpJson(port, "probe.invalid", "/api/v1/health");
      if (response.status === 200) return { child, port };
    } catch { /* API is still starting. */ }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100));
  }
  child.kill("SIGTERM");
  throw new Error(`Test API did not become ready: ${apiOutput}`);
}

async function stopApi(): Promise<void> {
  if (!apiProcess || apiProcess.exitCode !== null) return;
  const child = apiProcess;
  const exited = new Promise<void>(resolveExit => child.once("exit", () => resolveExit()));
  child.kill("SIGTERM");
  await Promise.race([exited, new Promise(resolveDelay => setTimeout(resolveDelay, 1500))]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
  apiProcess = undefined;
}

describe.skipIf(!testDatabaseUrl)("ID-002 deployment host integration", () => {
  beforeAll(async () => {
    lockClient = await pool!.connect();
    await lockClient.query("SELECT pg_advisory_lock(726002001)");
    await pool!.query("SELECT 1 FROM deployment_domains LIMIT 1");
  });

  beforeEach(async () => {
    await stopApi();
    await pool!.query("TRUNCATE TABLE users, organisations CASCADE");
    await pool!.query("INSERT INTO install_state (id) VALUES (true) ON CONFLICT (id) DO UPDATE SET owner_user_id=NULL, completed_at=NULL, updated_at=now()");
  }, 30000);

  afterAll(async () => {
    await stopApi();
    if (lockClient) {
      await lockClient.query("SELECT pg_advisory_unlock(726002001)");
      lockClient.release();
    }
    await pool?.end();
  }, 30000);

  it("selects the organisation by primary/custom Host header and rejects unknown hosts", async () => {
    const bootstrap = await runBootstrap();
    expect(bootstrap.code, bootstrap.output).toBe(0);

    const primary = await pool!.query<{ organisation_id: string }>("SELECT organisation_id FROM soho_resolve_deployment_domain($1,$2)", ["primary.example.test", "primary.example.test"]);
    expect(primary.rows).toHaveLength(1);
    const primaryOrganisationId = primary.rows[0]!.organisation_id;
    const ownerId = (await pool!.query<{ owner_user_id: string }>("SELECT owner_user_id FROM install_state WHERE id=true")).rows[0]!.owner_user_id;

    const otherOrganisation = await pool!.query<{ id: string }>("INSERT INTO organisations (name,slug) VALUES ('Other Org','other-org') RETURNING id::text");
    const otherOrganisationId = otherOrganisation.rows[0]!.id;
    const otherWorkspace = await pool!.query<{ id: string }>("INSERT INTO workspaces (organisation_id,name,slug) VALUES ($1,'Other Workspace','other-workspace') RETURNING id::text", [otherOrganisationId]);
    await pool!.query("INSERT INTO memberships (user_id,organisation_id,workspace_id,role,branch_ids) VALUES ($1,$2,$3,'admin',ARRAY[]::uuid[])", [ownerId, otherOrganisationId, otherWorkspace.rows[0]!.id]);
    await pool!.query("INSERT INTO deployment_domains (organisation_id,hostname,is_primary,verified_at) VALUES ($1,'custom.example.test',false,now())", [otherOrganisationId]);
    const pendingChallenge = issueDomainVerificationChallenge("pending.example.test");
    await pool!.query("INSERT INTO deployment_domains (organisation_id,hostname,verification_token_digest,is_primary) VALUES ($1,$2,$3,false)", [otherOrganisationId, pendingChallenge.hostname, pendingChallenge.tokenDigest]);

    const { port } = await startApi();
    const credentials = { email: "domain-owner@example.test", password: "Valid-Test-Password-42!" };
    const primaryLogin = await httpJson(port, "primary.example.test", "/api/v1/auth/login", credentials);
    expect(primaryLogin.status).toBe(200);
    expect(primaryLogin.data.memberships).toHaveLength(1);
    expect(primaryLogin.data.memberships[0].organisationId).toBe(primaryOrganisationId);

    const customLogin = await httpJson(port, "custom.example.test", "/api/v1/auth/login", credentials);
    expect(customLogin.status).toBe(200);
    expect(customLogin.data.memberships).toHaveLength(1);
    expect(customLogin.data.memberships[0].organisationId).toBe(otherOrganisationId);

    const unknownHost = await httpJson(port, "unknown.example.test", "/api/v1/auth/login", credentials);
    expect(unknownHost.status).toBe(421);
    expect(unknownHost.data.error.code).toBe("UNKNOWN_HOST");

    const pendingHost = await httpJson(port, "pending.example.test", "/api/v1/auth/login", credentials);
    expect(pendingHost.status).toBe(421);
    expect(pendingHost.data.error.code).toBe("UNKNOWN_HOST");
  }, 30000);

  it("does not resolve an unverified custom alias and stores verification only after TXT proof", async () => {
    const bootstrap = await runBootstrap();
    expect(bootstrap.code, bootstrap.output).toBe(0);
    const primaryOrganisation = (await pool!.query<{ organisation_id: string }>("SELECT organisation_id FROM deployment_domains WHERE hostname='primary.example.test'")).rows[0]!.organisation_id;
    const challenge = issueDomainVerificationChallenge("alias.example.test");
    await pool!.query("INSERT INTO deployment_domains (organisation_id,hostname,verification_token_digest,is_primary) VALUES ($1,$2,$3,false)", [primaryOrganisation, challenge.hostname, challenge.tokenDigest]);

    const pending = await pool!.query("SELECT * FROM soho_resolve_deployment_domain($1,$2)", [challenge.hostname, "primary.example.test"]);
    expect(pending.rows).toHaveLength(0);
    const rejected = await verifyAndRecordDomainTxtChallenge(challenge.hostname, challenge.tokenDigest, async () => [["soho-one-verification=wrong"]], async () => {
      throw new Error("Invalid TXT data must not reach the database update.");
    });
    expect(rejected).toEqual({ txtVerified: false, record: undefined });

    const recorded = await verifyAndRecordDomainTxtChallenge(challenge.hostname, challenge.tokenDigest, async txtName => {
      expect(txtName).toBe(challenge.txtName);
      return [[challenge.txtValue]];
    }, async () => (await pool!.query<{ hostname: string; verified_at: Date }>("UPDATE deployment_domains SET verified_at=now(),verification_token_digest=NULL WHERE hostname=$1 AND verification_token_digest=$2 RETURNING hostname,verified_at", [challenge.hostname, challenge.tokenDigest])).rows[0]);
    expect(recorded.txtVerified).toBe(true);
    expect(recorded.record?.hostname).toBe(challenge.hostname);
    const verified = await pool!.query<{ organisation_id: string; is_primary: boolean; verified_at: Date }>("SELECT * FROM soho_resolve_deployment_domain($1,$2)", [challenge.hostname, "primary.example.test"]);
    expect(verified.rows).toHaveLength(1);
    expect(verified.rows[0]).toMatchObject({ organisation_id: primaryOrganisation, is_primary: false });
    expect(verified.rows[0]!.verified_at).toBeTruthy();
  }, 30000);
});
