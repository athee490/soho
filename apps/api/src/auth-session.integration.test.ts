import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { Pool, type PoolClient } from "pg";
import WebSocket from "ws";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateTotpSecret, totpCode } from "./mfa.js";
import { ROLE_PERMISSIONS, type RoleKey } from "./authz.js";
import { hashPassword } from "./password.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const appDatabaseUrl = process.env.TEST_APP_DATABASE_URL ?? testDatabaseUrl;
const apiDirectory = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pool = testDatabaseUrl ? new Pool({ connectionString: testDatabaseUrl, max: 5 }) : undefined;
const jwtSecret = "soho-test-jwt-secret-with-over-32-characters-00000000";
const primaryHost = "primary.example.test";
const crossOrgHost = "cross-org.example.test";
let lockClient: PoolClient | undefined;
let apiProcess: ReturnType<typeof spawn> | undefined;
let apiOutput = "";
let apiPort = 0;

type CookieJar = Record<string, string>;
type HttpResult = { status: number; data: any; headers: IncomingHttpHeaders; cookies: CookieJar };

function cookieJarFrom(headers: IncomingHttpHeaders): CookieJar {
  const jar: CookieJar = {};
  const setCookies = headers["set-cookie"] ?? [];
  for (const line of Array.isArray(setCookies) ? setCookies : [setCookies]) {
    const pair = line.split(";", 1)[0] ?? "";
    const separator = pair.indexOf("=");
    if (separator >= 0) jar[pair.slice(0, separator)] = pair.slice(separator + 1);
  }
  return jar;
}

function httpJson(path: string, body?: unknown, cookies: CookieJar = {}, includeCsrf = true, extraHeaders: Record<string, string> = {}, method?: string): Promise<HttpResult> {
  return new Promise((resolveResponse, reject) => {
    const cookieHeader = Object.entries(cookies).map(([key, value]) => `${key}=${value}`).join("; ");
    const headers: Record<string, string> = { host: primaryHost, origin: `https://${primaryHost}`, "user-agent": "ID-003 integration browser", accept: "application/json" };
    Object.assign(headers, extraHeaders);
    if (body !== undefined) headers["content-type"] = "application/json";
    if (cookieHeader) headers.cookie = cookieHeader;
    if (includeCsrf && cookies.soho_csrf) headers["x-csrf-token"] = cookies.soho_csrf;
    const request = httpRequest({ hostname: "127.0.0.1", port: apiPort, path, method: method ?? (body === undefined ? "GET" : "POST"), headers }, response => {
      let responseText = "";
      response.setEncoding("utf8").on("data", chunk => { responseText += chunk; });
      response.once("end", () => {
        let data: any = {};
        try { data = responseText ? JSON.parse(responseText) : {}; } catch { data = { raw: responseText }; }
        resolveResponse({ status: response.statusCode ?? 0, data, headers: response.headers, cookies: cookieJarFrom(response.headers) });
      });
    });
    request.once("error", reject);
    request.setTimeout(5000, () => request.destroy(new Error(`HTTP test request timed out: ${path}`)));
    if (body === undefined) request.end(); else request.end(JSON.stringify(body));
  });
}

function mergeCookies(previous: CookieJar, next: CookieJar): CookieJar {
  return { ...previous, ...next };
}

function refreshParts(cookie: string): { sessionId: string; secret: string } {
  const separator = cookie.indexOf(".");
  if (separator < 0) throw new Error("Malformed refresh cookie in integration test.");
  return { sessionId: cookie.slice(0, separator), secret: cookie.slice(separator + 1) };
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function restoreSystemPolicySeeds(): Promise<void> {
  await pool!.query(`
    INSERT INTO roles(role_key,display_name,is_system) VALUES
      ('super_admin','Organisation owner',true),('admin','Administrator',true),('manager','Manager',true),('accountant','Accountant',true),
      ('sales','Sales',true),('employee','Employee',true),('support_agent','Support agent',true),('viewer','Viewer',true)
    ON CONFLICT (role_key) WHERE is_system DO NOTHING;

    INSERT INTO role_permissions(role_id,permission_key)
    SELECT role_row.id, permission_row.permission_key FROM roles role_row CROSS JOIN permissions permission_row
    WHERE role_row.is_system AND role_row.role_key IN ('super_admin','admin') ON CONFLICT DO NOTHING;

    WITH assignments(role_key,permission_list) AS (VALUES
      ('manager','home:read,books:read,crm:read,people:read,inventory:read,desk:read,projects:read,cliq:read,mail:read,reports:read,calendar:read,files:read,settings:read,people:approve,people:update,people:export,people:payroll-read,people:payroll-create,people:team-read,books:team-read,crm:team-read,crm:export,desk:update,projects:update,crm:update,crm:handoff,crm:convert,inventory:update,inventory:create'),
      ('accountant','home:read,books:read,inventory:read,reports:read,files:read,books:create,books:update,books:approve,books:export,books:bank-read'),
      ('sales','home:read,crm:read,books:read,projects:read,cliq:read,mail:read,calendar:read,files:read,crm:create,crm:update,crm:handoff,crm:convert'),
      ('employee','home:read,people:read,projects:read,cliq:read,mail:read,calendar:read,files:read,people:create,people:export,projects:update'),
      ('support_agent','home:read,crm:read,desk:read,cliq:read,mail:read,calendar:read,files:read,desk:create,desk:update'),
      ('viewer','home:read,books:read,crm:read,people:read,inventory:read,desk:read,projects:read,cliq:read,mail:read,reports:read,calendar:read,files:read,settings:read')
    )
    INSERT INTO role_permissions(role_id,permission_key)
    SELECT role_row.id, permission_row FROM assignments
    JOIN roles role_row ON role_row.role_key=assignments.role_key AND role_row.is_system
    CROSS JOIN LATERAL unnest(string_to_array(assignments.permission_list,',')) AS permission_row
    ON CONFLICT DO NOTHING;
  `);
}

async function runBootstrap(): Promise<void> {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for auth-session integration tests.");
  await new Promise<void>((resolveResult, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/bootstrap.ts"], {
      cwd: apiDirectory,
      env: {
        ...process.env,
        MIGRATION_DATABASE_URL: testDatabaseUrl,
        SOHO_PUBLIC_HOSTNAME: primaryHost,
        BOOTSTRAP_OWNER_EMAIL: "session-owner@example.test",
        BOOTSTRAP_OWNER_NAME: "Session Test Owner",
        BOOTSTRAP_OWNER_PASSWORD: "Valid-Test-Password-42!",
        BOOTSTRAP_ORGANISATION_NAME: "Session Test Organisation",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolveResult() : reject(new Error(`Owner bootstrap failed (${code}): ${output}`)));
  });
}

async function availablePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const listener = createTcpServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      if (!address || typeof address === "string") { listener.close(); reject(new Error("Could not allocate the auth test port.")); return; }
      listener.close(error => error ? reject(error) : resolvePort(address.port));
    });
  });
}

async function startApi(): Promise<void> {
  if (!appDatabaseUrl) throw new Error("TEST_APP_DATABASE_URL or TEST_DATABASE_URL is required.");
  apiPort = await availablePort();
  apiOutput = "";
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: apiDirectory,
    env: {
      ...process.env,
      DATABASE_URL: appDatabaseUrl,
      SOHO_PUBLIC_HOSTNAME: primaryHost,
      NODE_ENV: "production",
      JWT_SECRET: jwtSecret,
      SOHO_MFA_ENCRYPTION_KEY: "b".repeat(64),
      PORT: String(apiPort),
      APP_ORIGINS: `https://${primaryHost},https://${crossOrgHost}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8").on("data", chunk => { apiOutput += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { apiOutput += chunk; });
  apiProcess = child;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error(`Test API exited before becoming ready: ${apiOutput}`);
    try {
      const response = await httpJson("/api/v1/health");
      if (response.status === 200) return;
    } catch { /* API is still starting. */ }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100));
  }
  await stopApi();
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

async function login(cookies: CookieJar = {}): Promise<HttpResult> {
  return httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!" }, cookies);
}

function tenantHeaders(session: HttpResult): Record<string, string> {
  const membership = session.data.memberships[0];
  return { "x-organisation-id": membership.organisationId, "x-workspace-id": membership.workspaceId };
}

async function loginWithRequiredMfa(email = "session-owner@example.test", password = "Valid-Test-Password-42!"): Promise<{ session: HttpResult; secret: string }> {
  const initial = await httpJson("/api/v1/auth/login", { email, password });
  expect(initial.status, JSON.stringify(initial.data)).toBe(200);
  const setup = await httpJson("/api/v1/auth/mfa/setup", { currentPassword: password }, initial.cookies);
  expect(setup.status, JSON.stringify(setup.data)).toBe(200);
  const secret = setup.data.data.secret as string;
  const enabled = await httpJson("/api/v1/auth/mfa/enable", { currentPassword: password, secret, code: totpCode(secret) }, initial.cookies);
  expect(enabled.status, JSON.stringify(enabled.data)).toBe(200);
  const session = await httpJson("/api/v1/auth/login", { email, password, otp: totpCode(secret) });
  expect(session.status, JSON.stringify(session.data)).toBe(200);
  return { session, secret };
}

async function insertTestMember(email: string, organisationId: string, workspaceId: string, role: RoleKey, branchIds: string[]): Promise<string> {
  const passwordHash = await hashPassword("Member-Test-Password-42!");
  const inserted = await pool!.query<{ id: string }>("INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) RETURNING id", [email, "ID-006 Test Member", passwordHash]);
  const userId = inserted.rows[0]!.id;
  await pool!.query("INSERT INTO memberships(user_id,organisation_id,workspace_id,role,branch_ids) VALUES($1,$2,$3,$4,$5::uuid[])", [userId, organisationId, workspaceId, role, branchIds]);
  return userId;
}

async function sessionIdFrom(cookies: CookieJar): Promise<string> {
  return refreshParts(cookies.soho_refresh!).sessionId;
}

function openRealtime(accessToken: string): Promise<WebSocket> {
  return new Promise((resolveSocket, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${apiPort}/api/v1/realtime`, { headers: { origin: `https://${primaryHost}`, authorization: `Bearer ${accessToken}` } });
    socket.once("open", () => resolveSocket(socket));
    socket.once("error", reject);
  });
}

function rejectedRealtimeStatus(accessToken: string): Promise<number> {
  return new Promise((resolveStatus, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${apiPort}/api/v1/realtime`, { headers: { origin: `https://${primaryHost}`, authorization: `Bearer ${accessToken}` } });
    const timer = setTimeout(() => { socket.terminate(); reject(new Error("WebSocket handshake did not return an HTTP rejection.")); }, 5000);
    socket.once("unexpected-response", (_request, response) => { clearTimeout(timer); response.resume(); socket.terminate(); resolveStatus(response.statusCode ?? 0); });
    socket.once("open", () => { clearTimeout(timer); socket.close(); reject(new Error("Revoked session unexpectedly opened a WebSocket.")); });
    socket.once("error", error => { if (socket.readyState !== WebSocket.CLOSING && socket.readyState !== WebSocket.CLOSED) { clearTimeout(timer); reject(error); } });
  });
}

function waitForRealtimeClose(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise(resolveClose => socket.once("close", (code, reason) => resolveClose({ code, reason: reason.toString() })));
}

describe.skipIf(!testDatabaseUrl)("ID-003/ID-004 identity and account recovery", () => {
  beforeAll(async () => {
    lockClient = await pool!.connect();
    await lockClient.query("SELECT pg_advisory_lock(726002001)");
    await pool!.query("SELECT 1 FROM auth_session_refresh_tokens LIMIT 1");
  }, 60000);

  beforeEach(async () => {
    await stopApi();
    await pool!.query("TRUNCATE TABLE users, organisations CASCADE");
    await restoreSystemPolicySeeds();
    await pool!.query("INSERT INTO install_state (id) VALUES (true) ON CONFLICT (id) DO UPDATE SET owner_user_id=NULL, completed_at=NULL, updated_at=now()");
    await runBootstrap();
    await startApi();
  }, 60000);

  afterEach(async () => { await stopApi(); }, 30000);

  afterAll(async () => {
    await stopApi();
    if (lockClient) {
      await lockClient.query("SELECT pg_advisory_unlock(726002001)");
      lockClient.release();
    }
    await pool?.end();
  }, 60000);

  it("stores only a refresh hash, rotates short-lived tokens, and revokes on refresh-token replay", async () => {
    const signedIn = await login();
    expect(signedIn.status).toBe(200);
    expect(signedIn.data.memberships[0].branches).toContainEqual(expect.objectContaining({ name: "Head office" }));
    expect(signedIn.data.accessToken).toBeUndefined();
    expect(signedIn.data.refreshToken).toBeUndefined();
    const initialCookies = signedIn.cookies;
    expect(initialCookies.soho_access).toBeTruthy();
    expect(initialCookies.soho_refresh).toBeTruthy();
    expect(initialCookies.soho_csrf).toBeTruthy();
    const accessCookie = signedIn.headers["set-cookie"]?.join("\n") ?? "";
    expect(accessCookie).toContain("soho_access=");
    expect(accessCookie).toContain("HttpOnly");
    expect(accessCookie).toContain("Secure");
    expect(accessCookie).toContain("SameSite=Strict");
    const accessClaims = jwt.decode(initialCookies.soho_access!) as jwt.JwtPayload;
    expect((accessClaims.exp ?? 0) - (accessClaims.iat ?? 0)).toBeLessThanOrEqual(300);
    expect((accessClaims.exp ?? 0) - (accessClaims.iat ?? 0)).toBeGreaterThan(290);

    const firstRefresh = refreshParts(initialCookies.soho_refresh!);
    const initialSession = await pool!.query<{ token_jti: string; expires_at: Date; idle_expires_at: Date; device_label: string }>("SELECT token_jti,expires_at,idle_expires_at,device_label FROM auth_sessions WHERE id=$1", [firstRefresh.sessionId]);
    expect(initialSession.rows[0]!.device_label).toBe("ID-003 integration browser");
    const storedHashes = await pool!.query<{ token_hash: string; consumed_at: Date | null }>("SELECT token_hash,consumed_at FROM auth_session_refresh_tokens WHERE session_id=$1", [firstRefresh.sessionId]);
    expect(storedHashes.rows).toEqual([{ token_hash: digest(firstRefresh.secret), consumed_at: null }]);
    expect(JSON.stringify(storedHashes.rows)).not.toContain(firstRefresh.secret);

    const me = await httpJson("/api/v1/auth/me", undefined, initialCookies);
    expect(me.status).toBe(200);
    expect(me.data.memberships[0].branches).toContainEqual(expect.objectContaining({ name: "Head office" }));

    const refreshed = await httpJson("/api/v1/auth/refresh", {}, initialCookies);
    expect(refreshed.status, JSON.stringify(refreshed.data)).toBe(200);
    const currentCookies = mergeCookies(initialCookies, refreshed.cookies);
    expect(currentCookies.soho_refresh).not.toBe(initialCookies.soho_refresh);
    expect(currentCookies.soho_access).not.toBe(initialCookies.soho_access);
    expect(currentCookies.soho_csrf).not.toBe(initialCookies.soho_csrf);
    const secondRefresh = refreshParts(currentCookies.soho_refresh!);
    expect(secondRefresh.sessionId).toBe(firstRefresh.sessionId);
    expect(initialSession.rows[0]!.expires_at.toISOString()).toBe((await pool!.query<{ expires_at: Date }>("SELECT expires_at FROM auth_sessions WHERE id=$1", [firstRefresh.sessionId])).rows[0]!.expires_at.toISOString());
    const rotatedHashes = await pool!.query<{ token_hash: string; consumed_at: Date | null; replaced_by_hash: string | null }>("SELECT token_hash,consumed_at,replaced_by_hash FROM auth_session_refresh_tokens WHERE session_id=$1 ORDER BY issued_at", [firstRefresh.sessionId]);
    expect(rotatedHashes.rows).toHaveLength(2);
    expect(rotatedHashes.rows[0]!.token_hash).toBe(digest(firstRefresh.secret));
    expect(rotatedHashes.rows[0]!.consumed_at).toBeTruthy();
    expect(rotatedHashes.rows[0]!.replaced_by_hash).toBe(digest(secondRefresh.secret));
    expect(rotatedHashes.rows[1]!.token_hash).toBe(digest(secondRefresh.secret));
    expect(rotatedHashes.rows[1]!.consumed_at).toBeNull();

    const replay = await httpJson("/api/v1/auth/refresh", {}, { ...currentCookies, soho_refresh: initialCookies.soho_refresh! });
    expect(replay.status).toBe(401);
    expect(replay.data.error.code).toBe("REFRESH_TOKEN_REUSED");
    const revokedAccess = await httpJson("/api/v1/auth/me", undefined, currentCookies);
    expect(revokedAccess.status).toBe(401);
  }, 30000);

  it("normalizes owner and member login email and invalidates disabled member accounts", async () => {
    const owner = await httpJson("/api/v1/auth/login", { email: "  SESSION-OWNER@EXAMPLE.TEST  ", password: "Valid-Test-Password-42!" });
    expect(owner.status, JSON.stringify(owner.data)).toBe(200);
    expect(owner.data.user.email).toBe("session-owner@example.test");
    expect((await httpJson("/api/v1/auth/me", undefined, owner.cookies)).status).toBe(200);

    const ownerMembership = owner.data.memberships[0];
    const memberId = await insertTestMember("local-member@example.test", ownerMembership.organisationId, ownerMembership.workspaceId, "employee", []);
    const member = await httpJson("/api/v1/auth/login", { email: " LOCAL-MEMBER@EXAMPLE.TEST ", password: "Member-Test-Password-42!" });
    expect(member.status, JSON.stringify(member.data)).toBe(200);
    expect(member.data.user.email).toBe("local-member@example.test");
    expect((await httpJson("/api/v1/auth/me", undefined, member.cookies)).status).toBe(200);

    const memberLogout = await httpJson("/api/v1/auth/logout", {}, member.cookies);
    expect(memberLogout.status).toBe(200);
    expect((await httpJson("/api/v1/auth/me", undefined, member.cookies)).status).toBe(401);

    const activeMemberSession = await httpJson("/api/v1/auth/login", { email: "local-member@example.test", password: "Member-Test-Password-42!" });
    expect(activeMemberSession.status).toBe(200);
    await pool!.query("UPDATE users SET active=false WHERE id=$1", [memberId]);
    expect((await httpJson("/api/v1/auth/me", undefined, activeMemberSession.cookies)).status).toBe(401);
    const disabledLogin = await httpJson("/api/v1/auth/login", { email: "local-member@example.test", password: "Member-Test-Password-42!" });
    expect(disabledLogin.status).toBe(401);
    expect(disabledLogin.data.error.code).toBe("INVALID_CREDENTIALS");

    const ownerLogout = await httpJson("/api/v1/auth/logout", {}, owner.cookies);
    expect(ownerLogout.status).toBe(200);
    expect((await httpJson("/api/v1/auth/me", undefined, owner.cookies)).status).toBe(401);
    const memberHash = await pool!.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id=$1", [memberId]);
    expect(memberHash.rows[0]?.password_hash.startsWith("$argon2id$")).toBe(true);
  }, 30000);

  it("notifies on a new browser and recognizes the same browser without trusting it to bypass MFA", async () => {
    const first = await login();
    expect(first.status).toBe(200);
    expect(first.data.securityNotice).toMatch(/new browser/i);
    expect(first.cookies.soho_device).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const deviceCookie = first.headers["set-cookie"]?.find(cookie => cookie.startsWith("soho_device="));
    expect(deviceCookie).toContain("HttpOnly");
    expect(deviceCookie).toContain("SameSite=Strict");

    const sessionId = await sessionIdFrom(first.cookies);
    const stored = await pool!.query<{ device_key_hash: string }>("SELECT device_key_hash FROM auth_sessions WHERE id=$1", [sessionId]);
    const userId = (await pool!.query<{ id: string }>("SELECT id FROM users WHERE email='session-owner@example.test'")).rows[0]!.id;
    expect(stored.rows[0]?.device_key_hash).toBe(digest(`${userId}\0${first.cookies.soho_device}`));
    expect(JSON.stringify(stored.rows)).not.toContain(first.cookies.soho_device);

    const sameBrowser = await login(first.cookies);
    expect(sameBrowser.status).toBe(200);
    expect(sameBrowser.data.securityNotice).toBeNull();
    expect(sameBrowser.cookies.soho_device).toBe(first.cookies.soho_device);

    const otherBrowser = await login();
    expect(otherBrowser.status).toBe(200);
    expect(otherBrowser.data.securityNotice).toMatch(/new browser/i);
    expect(otherBrowser.cookies.soho_device).not.toBe(first.cookies.soho_device);
  }, 30000);

  it("enforces CSRF, lists device sessions, revokes an individual session, and supports logout", async () => {
    const first = await login();
    const second = await login();
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstCookies = first.cookies;
    const secondCookies = second.cookies;
    const firstSessionId = await sessionIdFrom(firstCookies);
    const secondSessionId = await sessionIdFrom(secondCookies);

    const sessions = await httpJson("/api/v1/auth/sessions", undefined, firstCookies);
    expect(sessions.status).toBe(200);
    expect(sessions.data.data).toHaveLength(2);
    expect(sessions.data.data.find((session: any) => session.sessionId === firstSessionId)).toMatchObject({ current: true, deviceLabel: "ID-003 integration browser", userAgent: "ID-003 integration browser", ipCoarse: expect.any(String), active: true });
    const securityEvents = await httpJson("/api/v1/auth/security-events", undefined, firstCookies);
    expect(securityEvents.status).toBe(200);
    expect(securityEvents.data.data).toContainEqual(expect.objectContaining({ eventType: "new_device_login", userAgent: "ID-003 integration browser", ipCoarse: expect.any(String) }));
    const coarseExamples = await pool!.query<{ ipv4: string; ipv4Mapped: string; ipv6: string }>("SELECT public.soho_coarsen_ip('192.0.2.44'::inet)::text AS ipv4, public.soho_coarsen_ip('::ffff:192.0.2.44'::inet)::text AS \"ipv4Mapped\", public.soho_coarsen_ip('2001:db8:abcd:1234::44'::inet)::text AS ipv6");
    expect(coarseExamples.rows[0]).toEqual({ ipv4: "192.0.2.0/24", ipv4Mapped: "192.0.2.0/24", ipv6: "2001:db8:abcd::/48" });
    const newDeviceEventId = (await pool!.query<{ id: string }>("INSERT INTO auth_security_events(user_id,event_type,email_digest,source_ip,user_agent,request_id,occurred_at) SELECT id,'login_success',$1,'203.0.113.45'::inet,'retention-test', $2, now()-interval '31 days' FROM users WHERE email='session-owner@example.test' RETURNING id", [digest("retention-test@example.test"), randomUUID()])).rows[0]!.id;
    expect(Number((await pool!.query("SELECT public.soho_redact_security_event_ips() AS changed")).rows[0]?.changed)).toBeGreaterThan(0);
    expect((await pool!.query<{ source_ip: string | null }>("SELECT source_ip::text AS source_ip FROM auth_security_events WHERE id=$1", [newDeviceEventId])).rows[0]?.source_ip).toBeNull();

    const missingCsrf = await httpJson("/api/v1/auth/logout", {}, firstCookies, false);
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.data.error.code).toBe("CSRF_INVALID");
    expect((await httpJson("/api/v1/auth/me", undefined, firstCookies)).status).toBe(200);

    const revokeOne = await httpJson(`/api/v1/auth/sessions/${secondSessionId}/revoke`, {}, firstCookies);
    expect(revokeOne.status).toBe(200);
    expect((await httpJson("/api/v1/auth/me", undefined, secondCookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/me", undefined, firstCookies)).status).toBe(200);

    const logout = await httpJson("/api/v1/auth/logout", {}, firstCookies);
    expect(logout.status).toBe(200);
    expect((await httpJson("/api/v1/auth/me", undefined, firstCookies)).status).toBe(401);
  }, 30000);

  it("stores only API-token digests, allows reads, blocks mutations, and revokes access immediately", async () => {
    const signedIn = await login();
    const created = await httpJson("/api/v1/auth/api-tokens", { name: "Integration reporting", expiresInDays: 30, currentPassword: "Valid-Test-Password-42!" }, signedIn.cookies);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.data).toMatchObject({ name: "Integration reporting", active: true });
    const token = created.data.token as string;
    const match = /^soho_pat_([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(token);
    expect(match).toBeTruthy();
    const tokenId = match![1]!; const tokenSecret = match![2]!;
    const stored = await pool!.query<{ token_hash: string; token_prefix: string }>("SELECT token_hash,token_prefix FROM user_api_tokens WHERE id=$1", [tokenId]);
    expect(stored.rows[0]?.token_hash).toBe(digest(tokenSecret));
    expect(stored.rows[0]?.token_prefix).toBe(created.data.data.tokenPrefix);
    expect(JSON.stringify(stored.rows)).not.toContain(tokenSecret);

    const read = await httpJson("/api/v1/auth/me", undefined, {}, true, { authorization: `Bearer ${token}` });
    expect(read.status).toBe(200);
    expect(read.data.user.email).toBe("session-owner@example.test");
    const mutation = await httpJson("/api/v1/auth/logout", {}, signedIn.cookies, true, { authorization: `Bearer ${token}` }, "POST");
    expect(mutation.status).toBe(403);
    expect(mutation.data.error.code).toBe("API_TOKEN_READ_ONLY");

    const listed = await httpJson("/api/v1/auth/api-tokens", undefined, signedIn.cookies);
    expect(listed.status).toBe(200);
    expect(listed.data.data).toContainEqual(expect.objectContaining({ id: tokenId, name: "Integration reporting", active: true }));
    const revoked = await httpJson(`/api/v1/auth/api-tokens/${tokenId}/revoke`, { currentPassword: "Valid-Test-Password-42!" }, signedIn.cookies);
    expect(revoked.status, JSON.stringify(revoked.data)).toBe(200);
    const afterRevoke = await httpJson("/api/v1/auth/me", undefined, {}, true, { authorization: `Bearer ${token}` });
    expect(afterRevoke.status).toBe(401);
  }, 30000);

  it("closes a live WebSocket on session revocation and rejects a new handshake", async () => {
    const signedIn = await login();
    const accessToken = signedIn.cookies.soho_access!;
    const sessionId = await sessionIdFrom(signedIn.cookies);
    const socket = await openRealtime(accessToken);
    const closed = waitForRealtimeClose(socket);
    const revoked = await httpJson(`/api/v1/auth/sessions/${sessionId}/revoke`, {}, signedIn.cookies);
    expect(revoked.status, JSON.stringify(revoked.data)).toBe(200);
    expect(await closed).toEqual({ code: 4401, reason: "Credential revoked" });
    expect((await httpJson("/api/v1/auth/me", undefined, signedIn.cookies)).status).toBe(401);
    expect(await rejectedRealtimeStatus(accessToken)).toBe(401);
  }, 30000);

  it("stores offline recovery-code hashes and consumes one code once without revealing account existence", async () => {
    const signedIn = await login();
    const issued = await httpJson("/api/v1/auth/recovery-codes", { currentPassword: "Valid-Test-Password-42!" }, signedIn.cookies);
    expect(issued.status, JSON.stringify(issued.data)).toBe(200);
    expect(issued.headers["cache-control"]).toContain("no-store");
    const codes = issued.data.data.codes as string[];
    expect(codes).toHaveLength(10);
    const firstSessionId = await sessionIdFrom(signedIn.cookies);
    const stored = await pool!.query<{ code_hash: string; consumed_at: Date | null }>("SELECT code_hash,consumed_at FROM account_recovery_codes WHERE user_id=(SELECT user_id FROM auth_sessions WHERE id=$1) ORDER BY issued_at,id", [firstSessionId]);
    expect(stored.rows).toHaveLength(10);
    expect(stored.rows.map(row => row.code_hash)).toContain(digest(codes[0]!));
    expect(JSON.stringify(stored.rows)).not.toContain(codes[0]!);

    const secondDevice = await login();
    const newPassword = "New-Password-For-ID004!";
    const recovered = await httpJson("/api/v1/auth/recovery/complete", { email: "session-owner@example.test", recoveryCode: codes[0], newPassword });
    expect(recovered.status).toBe(202);
    expect(recovered.headers["cache-control"]).toContain("no-store");
    expect(recovered.data.message).toContain("If the offline recovery details were valid");
    expect((await httpJson("/api/v1/auth/me", undefined, signedIn.cookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/me", undefined, secondDevice.cookies)).status).toBe(401);
    const consumed = await pool!.query<{ consumed_at: Date | null }>("SELECT consumed_at FROM account_recovery_codes WHERE code_hash=$1", [digest(codes[0]!)]);
    expect(consumed.rows[0]?.consumed_at).toBeTruthy();

    const fakeAccount = await httpJson("/api/v1/auth/recovery/complete", { email: "not-a-user@example.test", recoveryCode: codes[0], newPassword });
    expect(fakeAccount.status).toBe(recovered.status);
    expect(fakeAccount.data).toEqual(recovered.data);
    const replay = await httpJson("/api/v1/auth/recovery/complete", { email: "session-owner@example.test", recoveryCode: codes[0], newPassword: "Replay-Password-For-004!" });
    expect(replay.status).toBe(recovered.status);
    expect(replay.data).toEqual(recovered.data);
    const invalidCode = await httpJson("/api/v1/auth/recovery/complete", { email: "session-owner@example.test", recoveryCode: "A".repeat(43), newPassword: "Invalid-Code-Password-42!" });
    expect(invalidCode.status).toBe(recovered.status);
    expect(invalidCode.data).toEqual(recovered.data);
    expect((await login()).status).toBe(401);
    expect((await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: newPassword })).status).toBe(200);

    await pool!.query("UPDATE users SET active=false WHERE email='session-owner@example.test'");
    const disabledAccount = await httpJson("/api/v1/auth/recovery/complete", { email: "session-owner@example.test", recoveryCode: codes[1], newPassword: "Disabled-Account-Password-42!" });
    expect(disabledAccount.status).toBe(recovered.status);
    expect(disabledAccount.data).toEqual(recovered.data);
  }, 30000);

  it("consumes one password recovery code atomically when two requests race", async () => {
    const signedIn = await login();
    const issued = await httpJson("/api/v1/auth/recovery-codes", { currentPassword: "Valid-Test-Password-42!" }, signedIn.cookies);
    expect(issued.status).toBe(200);
    const recoveryCode = (issued.data.data.codes as string[])[0]!;
    const firstPassword = "Race-Password-First-42!";
    const secondPassword = "Race-Password-Second-42!";
    const [first, second] = await Promise.all([
      httpJson("/api/v1/auth/recovery/complete", { email: "session-owner@example.test", recoveryCode, newPassword: firstPassword }),
      httpJson("/api/v1/auth/recovery/complete", { email: "session-owner@example.test", recoveryCode, newPassword: secondPassword }),
    ]);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(first.data).toEqual(second.data);
    expect((await httpJson("/api/v1/auth/me", undefined, signedIn.cookies)).status).toBe(401);
    const loginResults = await Promise.all([
      httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: firstPassword }),
      httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: secondPassword }),
    ]);
    expect(loginResults.map(result => result.status).sort()).toEqual([200, 401]);
    const consumed = await pool!.query<{ consumed_at: Date | null }>("SELECT consumed_at FROM account_recovery_codes WHERE code_hash=$1", [digest(recoveryCode)]);
    expect(consumed.rows[0]?.consumed_at).toBeTruthy();
  }, 30000);

  it("rehashes a changed password with Argon2id and revokes every existing session", async () => {
    const first = await login();
    const second = await login();
    const newPassword = "Changed-Password-For-ID004!";
    const changed = await httpJson("/api/v1/auth/password/change", { currentPassword: "Valid-Test-Password-42!", newPassword }, first.cookies);
    expect(changed.status, JSON.stringify(changed.data)).toBe(200);
    expect((await httpJson("/api/v1/auth/me", undefined, first.cookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/me", undefined, second.cookies)).status).toBe(401);
    const stored = await pool!.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email='session-owner@example.test'");
    expect(stored.rows[0]?.password_hash.startsWith("$argon2id$")).toBe(true);
    expect((await login()).status).toBe(401);
    expect((await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: newPassword })).status).toBe(200);
  }, 30000);

  it("revokes all devices and rejects idle- or absolute-expired sessions", async () => {
    const first = await login();
    const second = await login();
    const firstCookies = first.cookies;
    const secondCookies = second.cookies;
    const firstSessionId = await sessionIdFrom(firstCookies);

    const revokeAll = await httpJson("/api/v1/auth/sessions/revoke-all", {}, firstCookies);
    expect(revokeAll.status).toBe(200);
    expect(revokeAll.data.revoked).toBe(2);
    expect((await httpJson("/api/v1/auth/me", undefined, firstCookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/me", undefined, secondCookies)).status).toBe(401);

    const idle = await login();
    const idleSessionId = await sessionIdFrom(idle.cookies);
    await pool!.query("UPDATE auth_sessions SET idle_expires_at=now()-interval '1 minute' WHERE id=$1", [idleSessionId]);
    expect((await httpJson("/api/v1/auth/me", undefined, idle.cookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/refresh", {}, idle.cookies)).status).toBe(401);

    const absolute = await login();
    const absoluteSessionId = await sessionIdFrom(absolute.cookies);
    await pool!.query("UPDATE auth_sessions SET expires_at=now()-interval '1 minute',idle_expires_at=now()-interval '1 minute' WHERE id=$1", [absoluteSessionId]);
    expect((await httpJson("/api/v1/auth/me", undefined, absolute.cookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/refresh", {}, absolute.cookies)).status).toBe(401);
    const stale = await pool!.query<{ revoked_at: Date | null }>("SELECT revoked_at FROM auth_sessions WHERE id=$1", [firstSessionId]);
    expect(stale.rows[0]!.revoked_at).toBeTruthy();
  }, 30000);

  it("encrypts TOTP secrets, enforces privileged MFA, accepts single-use recovery and requires reauthentication to disable", async () => {
    const initial = await login();
    expect(initial.status).toBe(200);
    expect(initial.data.mfaEnabled).toBe(false);
    expect(initial.data.mfaRequired).toBe(true);
    const membership = initial.data.memberships[0];
    const blocked = await httpJson("/api/v1/admin/deployment-domains", undefined, initial.cookies, true, { "x-organisation-id": membership.organisationId, "x-workspace-id": membership.workspaceId });
    expect(blocked.status).toBe(403);
    expect(blocked.data.error.code).toBe("MFA_ENROLLMENT_REQUIRED");

    const setup = await httpJson("/api/v1/auth/mfa/setup", { currentPassword: "Valid-Test-Password-42!" }, initial.cookies);
    expect(setup.status, JSON.stringify(setup.data)).toBe(200);
    const secret = setup.data.data.secret as string;
    const enabled = await httpJson("/api/v1/auth/mfa/enable", { currentPassword: "Valid-Test-Password-42!", secret, code: totpCode(secret) }, initial.cookies);
    expect(enabled.status, JSON.stringify(enabled.data)).toBe(200);
    expect(enabled.data.codes).toHaveLength(10);
    const storedSecret = await pool!.query<{ mfa_enabled: boolean; mfa_secret: string | null; mfa_secret_ciphertext: string | null; recovery_code_hashes: string[] }>("SELECT mfa_enabled,mfa_secret,mfa_secret_ciphertext,recovery_code_hashes FROM users WHERE email='session-owner@example.test'");
    expect(storedSecret.rows[0]?.mfa_enabled).toBe(true);
    expect(storedSecret.rows[0]?.mfa_secret).toBeNull();
    expect(storedSecret.rows[0]?.mfa_secret_ciphertext).toMatch(/^v1\./);
    expect(storedSecret.rows[0]?.mfa_secret_ciphertext).not.toContain(secret);
    expect(storedSecret.rows[0]?.recovery_code_hashes).toHaveLength(10);
    expect((await httpJson("/api/v1/auth/me", undefined, initial.cookies)).status).toBe(401);

    const missingFactor = await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!" });
    expect(missingFactor.status).toBe(401);
    expect(missingFactor.data.error.code).toBe("MFA_REQUIRED");
    const totpLogin = await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!", otp: totpCode(secret) });
    expect(totpLogin.status, JSON.stringify(totpLogin.data)).toBe(200);
    expect(totpLogin.data.mfaEnabled).toBe(true);
    const enabledProfile = await httpJson("/api/v1/auth/me", undefined, totpLogin.cookies);
    expect(enabledProfile.data).toMatchObject({ mfaEnabled: true, mfaRequired: true });
    const allowed = await httpJson("/api/v1/admin/deployment-domains", undefined, totpLogin.cookies, true, { "x-organisation-id": membership.organisationId, "x-workspace-id": membership.workspaceId });
    expect(allowed.status, JSON.stringify(allowed.data)).toBe(200);
    const recoveryCode = enabled.data.codes[0] as string;
    const recoveryLogin = await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!", recoveryCode });
    expect(recoveryLogin.status, JSON.stringify(recoveryLogin.data)).toBe(200);
    const replay = await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!", recoveryCode });
    expect(replay.status).toBe(401);
    expect(replay.data.error.code).toBe("MFA_REQUIRED");
    const recoveryHash = digest(recoveryCode);
    const hashesAfterUse = await pool!.query<{ recovery_code_hashes: string[] }>("SELECT recovery_code_hashes FROM users WHERE email='session-owner@example.test'");
    expect(hashesAfterUse.rows[0]?.recovery_code_hashes).not.toContain(recoveryHash);

    const deniedDisable = await httpJson("/api/v1/auth/mfa/disable", { currentPassword: "Wrong-Password-For-Test!", otp: totpCode(secret) }, totpLogin.cookies);
    expect(deniedDisable.status).toBe(401);
    expect(deniedDisable.data.error.code).toBe("REAUTHENTICATION_FAILED");
    const disabled = await httpJson("/api/v1/auth/mfa/disable", { currentPassword: "Valid-Test-Password-42!", recoveryCode: enabled.data.codes[1] }, recoveryLogin.cookies);
    expect(disabled.status, JSON.stringify(disabled.data)).toBe(200);
    const afterDisable = await pool!.query<{ mfa_enabled: boolean; mfa_secret_ciphertext: string | null; recovery_code_hashes: string[] }>("SELECT mfa_enabled,mfa_secret_ciphertext,recovery_code_hashes FROM users WHERE email='session-owner@example.test'");
    expect(afterDisable.rows[0]).toMatchObject({ mfa_enabled: false, mfa_secret_ciphertext: null, recovery_code_hashes: [] });
    const audit = await pool!.query<{ event_type: string }>("SELECT event_type FROM auth_security_events WHERE user_id=(SELECT id FROM users WHERE email='session-owner@example.test') AND event_type IN ('mfa_enabled','mfa_disabled','mfa_recovery_code_used') ORDER BY occurred_at");
    expect(audit.rows.map(row => row.event_type)).toEqual(["mfa_enabled", "mfa_recovery_code_used", "mfa_recovery_code_used", "mfa_disabled"]);
  }, 30000);

  it("upgrades a legacy plaintext TOTP secret only after a correct TOTP login", async () => {
    const secret = generateTotpSecret();
    await pool!.query("UPDATE users SET mfa_enabled=true,mfa_secret=$1,mfa_secret_ciphertext=NULL WHERE email='session-owner@example.test'", [secret]);
    const signedIn = await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!", otp: totpCode(secret) });
    expect(signedIn.status, JSON.stringify(signedIn.data)).toBe(200);
    expect(signedIn.data.mfaEnabled).toBe(true);
    const stored = await pool!.query<{ mfa_secret: string | null; mfa_secret_ciphertext: string | null }>("SELECT mfa_secret,mfa_secret_ciphertext FROM users WHERE email='session-owner@example.test'");
    expect(stored.rows[0]?.mfa_secret).toBeNull();
    expect(stored.rows[0]?.mfa_secret_ciphertext).toMatch(/^v1\./);
    expect(stored.rows[0]?.mfa_secret_ciphertext).not.toContain(secret);
  }, 30000);

  it("supports audited operator-assisted MFA reset for the all-codes-lost runbook", async () => {
    const signedIn = await login();
    const setup = await httpJson("/api/v1/auth/mfa/setup", { currentPassword: "Valid-Test-Password-42!" }, signedIn.cookies);
    const secret = setup.data.data.secret as string;
    const enabled = await httpJson("/api/v1/auth/mfa/enable", { currentPassword: "Valid-Test-Password-42!", secret, code: totpCode(secret) }, signedIn.cookies);
    expect(enabled.status).toBe(200);
    const reset = await pool!.query<{ soho_admin_reset_mfa: boolean }>("SELECT public.soho_admin_reset_mfa($1,$2,$3)", ["session-owner@example.test", "Integration Operator", "Lost authenticator and all recovery codes; verified for test"]);
    expect(reset.rows[0]?.soho_admin_reset_mfa).toBe(true);
    const event = await pool!.query<{ event_type: string; operator_label: string; details: string; occurred_at: Date }>("SELECT event_type,operator_label,details,occurred_at FROM auth_security_events WHERE user_id=(SELECT id FROM users WHERE email='session-owner@example.test') AND event_type='mfa_admin_reset'");
    expect(event.rows[0]).toMatchObject({ event_type: "mfa_admin_reset", operator_label: "Integration Operator", details: "Operator-triggered MFA reset." });
    expect(event.rows[0]?.details).not.toContain("password=");
    const tenantAudit = await pool!.query<{ action: string; summary: string }>("SELECT action,summary FROM audit_events WHERE action='mfa_admin_reset' AND module='identity'");
    expect(tenantAudit.rows[0]).toMatchObject({ action: "mfa_admin_reset", summary: "MFA reset by an operator." });
    expect(event.rows[0]?.occurred_at).toBeTruthy();
  }, 30000);

  it("restricts host-console password reset to the admin database path, audits the operator and revokes sessions", async () => {
    const firstSession = await login();
    const secondSession = await login();
    const sessionIds = [await sessionIdFrom(firstSession.cookies), await sessionIdFrom(secondSession.cookies)];
    const before = await pool!.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email='session-owner@example.test'");
    const publicAttempt = await httpJson("/api/v1/auth/reset-password", { email: "session-owner@example.test", newPassword: "Public-Attempt-Password-42!" });
    expect(publicAttempt.status).toBe(404);
    const afterPublicAttempt = await pool!.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email='session-owner@example.test'");
    expect(afterPublicAttempt.rows[0]?.password_hash).toBe(before.rows[0]?.password_hash);

    const grants = await pool!.query<{ app_execute: boolean; public_execute: boolean }>(`
      SELECT has_function_privilege('soho_app','public.soho_reset_password(text,text,text)','EXECUTE') AS app_execute,
        EXISTS (
          SELECT 1 FROM pg_proc AS procedure
          CROSS JOIN LATERAL aclexplode(coalesce(procedure.proacl,acldefault('f',procedure.proowner))) AS grant_row
          WHERE procedure.oid='public.soho_reset_password(text,text,text)'::regprocedure
            AND grant_row.grantee=0 AND grant_row.privilege_type='EXECUTE'
        ) AS public_execute
    `);
    expect(grants.rows[0]).toEqual({ app_execute: false, public_execute: false });

    const newPassword = "Admin-Reset-Password-42!";
    const newHash = await hashPassword(newPassword);
    const reset = await pool!.query<{ reset: boolean }>("SELECT public.soho_reset_password($1,$2,$3) AS reset", ["session-owner@example.test", newHash, "Integration Host Operator"]);
    expect(reset.rows[0]?.reset).toBe(true);
    expect((await httpJson("/api/v1/auth/me", undefined, firstSession.cookies)).status).toBe(401);
    expect((await httpJson("/api/v1/auth/me", undefined, secondSession.cookies)).status).toBe(401);
    const revoked = await pool!.query<{ revoked_at: Date | null }>("SELECT revoked_at FROM auth_sessions WHERE id=ANY($1::uuid[]) ORDER BY id", [sessionIds]);
    expect(revoked.rows).toHaveLength(2);
    expect(revoked.rows.every(row => row.revoked_at !== null)).toBe(true);
    const stored = await pool!.query<{ password_hash: string; active: boolean }>("SELECT password_hash,active FROM users WHERE email='session-owner@example.test'");
    expect(stored.rows[0]?.password_hash.startsWith("$argon2id$")).toBe(true);
    expect(stored.rows[0]?.active).toBe(true);
    expect((await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "Valid-Test-Password-42!" })).status).toBe(401);
    expect((await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: newPassword })).status).toBe(200);

    const event = await pool!.query<{ event_type: string; operator_label: string; details: string; occurred_at: Date }>("SELECT event_type,operator_label,details,occurred_at FROM auth_security_events WHERE user_id=(SELECT id FROM users WHERE email='session-owner@example.test') AND event_type='password_admin_reset'");
    expect(event.rows[0]).toMatchObject({ event_type: "password_admin_reset", operator_label: "Integration Host Operator", details: "Password reset by host-console operator; account active state was preserved." });
    expect(event.rows[0]?.details).not.toContain(newPassword);
    expect(event.rows[0]?.occurred_at).toBeTruthy();
    const tenantAudit = await pool!.query<{ action: string; summary: string; actor_user_id: string | null }>("SELECT action,summary,actor_user_id FROM audit_events WHERE action='password_admin_reset' AND module='identity' AND entity='security_event'");
    expect(tenantAudit.rows[0]).toMatchObject({ action: "password_admin_reset", summary: "Password reset by a host-console operator.", actor_user_id: null });

    await pool!.query("UPDATE users SET active=false WHERE email='session-owner@example.test'");
    const secondReset = await pool!.query<{ reset: boolean }>("SELECT public.soho_reset_password($1,$2,$3) AS reset", ["session-owner@example.test", await hashPassword("Still-Disabled-Password-42!"), "Integration Host Operator"]);
    expect(secondReset.rows[0]?.reset).toBe(true);
    const disabledUser = await pool!.query<{ active: boolean }>("SELECT active FROM users WHERE email='session-owner@example.test'");
    expect(disabledUser.rows[0]?.active).toBe(false);
  }, 30000);

  it("rate-limits repeated account login verification attempts", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "incorrect-password" })).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  }, 30000);

  it("restricts tenant audit search and export, logs exports, scrubs secrets, and rejects event mutation", async () => {
    const { session: owner } = await loginWithRequiredMfa();
    const headers = tenantHeaders(owner);
    const failed = await httpJson("/api/v1/auth/login", { email: "session-owner@example.test", password: "incorrect-password" });
    expect(failed.status).toBe(401);
    const search = await httpJson("/api/v1/audit?limit=50&q=login_failure", undefined, owner.cookies, true, headers);
    expect(search.status, JSON.stringify(search.data)).toBe(200);
    expect(search.headers["cache-control"]).toBe("no-store, private");
    expect(search.data.data.some((event: any) => event.action === "login_failure")).toBe(true);
    const domain = await httpJson("/api/v1/admin/deployment-domains", { hostname: "audit-id014.example.test" }, owner.cookies, true, headers);
    expect(domain.status, JSON.stringify(domain.data)).toBe(201);
    const domainAudit = await pool!.query<{ action: string; module: string; entity: string; summary: string }>("SELECT action,module,entity,summary FROM audit_events WHERE organisation_id=$1 AND workspace_id=$2 AND entity='deployment_domain' AND summary LIKE '%audit-id014.example.test%' ORDER BY occurred_at DESC LIMIT 1", [owner.data.memberships[0].organisationId, owner.data.memberships[0].workspaceId]);
    expect(domainAudit.rows[0]).toMatchObject({ action: "created", module: "identity", entity: "deployment_domain", summary: "Registered deployment domain audit-id014.example.test" });
    const scopedOut = await httpJson("/api/v1/audit", undefined, owner.cookies, true, { "x-organisation-id": randomUUID(), "x-workspace-id": randomUUID() });
    expect(scopedOut.status).toBe(403);

    const membership = owner.data.memberships[0];
    await insertTestMember("audit-manager@example.test", membership.organisationId, membership.workspaceId, "manager", []);
    const manager = await httpJson("/api/v1/auth/login", { email: "audit-manager@example.test", password: "Member-Test-Password-42!" });
    const managerAudit = await httpJson("/api/v1/audit", undefined, manager.cookies, true, tenantHeaders(manager));
    expect(managerAudit.status).toBe(403);

    const businessExport = await httpJson("/api/v1/exports/log", { module: "books", rowCount: 3 }, owner.cookies, true, headers);
    expect(businessExport.status, JSON.stringify(businessExport.data)).toBe(200);
    const auditExport = await httpJson("/api/v1/audit/export?q=login_failure", undefined, owner.cookies, true, headers);
    expect(auditExport.status).toBe(200);
    expect(auditExport.headers["cache-control"]).toBe("no-store, private");
    expect(auditExport.data.raw).toContain("login_failure");
    const exports = await pool!.query<{ action: string; module: string; entity: string; summary: string }>("SELECT action,module,entity,summary FROM audit_events WHERE organisation_id=$1 AND workspace_id=$2 AND action='exported' ORDER BY occurred_at DESC LIMIT 2", [membership.organisationId, membership.workspaceId]);
    expect(exports.rows.some(event => event.module === "books" && event.entity === "business_records" && event.summary === "Exported 3 books rows")).toBe(true);
    expect(exports.rows.some(event => event.module === "identity" && event.entity === "audit_history")).toBe(true);

    const auditId = randomUUID();
    await pool!.query("INSERT INTO audit_events(id,organisation_id,workspace_id,actor_user_id,action,module,entity,summary,request_id) VALUES($1,$2,$3,$4,'test','identity','sanitizer','password=rawpass api_key=rawkey token=rawtoken',$5)", [auditId, membership.organisationId, membership.workspaceId, owner.data.user.id, "not-an-opaque-request-id"]);
    const sanitized = await pool!.query<{ summary: string; request_id: string | null }>("SELECT summary,request_id FROM audit_events WHERE id=$1", [auditId]);
    expect(sanitized.rows[0]?.summary).not.toMatch(/rawpass|rawkey|rawtoken/);
    expect(sanitized.rows[0]?.summary).toContain("[redacted]");
    expect(sanitized.rows[0]?.request_id).toBeNull();
    const securityEventId = randomUUID();
    await pool!.query("INSERT INTO auth_security_events(id,user_id,event_type,user_agent,operator_label,details,request_id) VALUES($1,$2,'mfa_admin_reset',$3,$4,$5,$6)", [securityEventId, owner.data.user.id, "Browser password=raw-pass api_key=raw-key", "Ops token=raw-token", "secret=raw-secret", randomUUID()]);
    const sanitizedSecurity = await pool!.query<{ user_agent: string; operator_label: string; details: string }>("SELECT user_agent,operator_label,details FROM auth_security_events WHERE id=$1", [securityEventId]);
    expect(JSON.stringify(sanitizedSecurity.rows[0])).not.toMatch(/raw-pass|raw-key|raw-token|raw-secret/);
    expect(JSON.stringify(sanitizedSecurity.rows[0])).toContain("[redacted]");
    await expect(pool!.query("UPDATE auth_security_events SET details='edited' WHERE id=$1", [securityEventId])).rejects.toThrow(/append-only/i);
    await expect(pool!.query("DELETE FROM auth_security_events WHERE id=$1", [securityEventId])).rejects.toThrow(/append-only/i);
    await expect(pool!.query("UPDATE audit_events SET summary='edited' WHERE id=$1", [auditId])).rejects.toThrow(/append-only/i);
    await expect(pool!.query("DELETE FROM audit_events WHERE id=$1", [auditId])).rejects.toThrow(/append-only/i);
  }, 60000);

  it("lists scoped member details and sessions, rotates and revokes one-use invitations, and audits every action", async () => {
    const { session, secret } = await loginWithRequiredMfa();
    const headers = tenantHeaders(session);
    const list = await httpJson("/api/v1/admin/members?q=Session%20Test", undefined, session.cookies, true, headers);
    expect(list.status, JSON.stringify(list.data)).toBe(200);
    const owner = list.data.data.find((member: any) => member.userId === session.data.user.id);
    expect(owner).toMatchObject({ role: "super_admin", active: true });
    expect(owner.lastLogin).toBeTruthy();
    expect(owner.activeSessions).toBeGreaterThanOrEqual(1);

    const detail = await httpJson(`/api/v1/admin/members/${session.data.user.id}`, undefined, session.cookies, true, headers);
    expect(detail.status, JSON.stringify(detail.data)).toBe(200);
    expect(detail.data.data).toMatchObject({ isOwner: true, email: "session-owner@example.test" });
    expect(detail.data.data.sessions.some((item: any) => item.active)).toBe(true);

    const workspace = session.data.memberships[0];
    const branchRows = await pool!.query<{ id: string }>("SELECT id FROM branches WHERE organisation_id=$1 AND workspace_id=$2 AND active", [workspace.organisationId, workspace.workspaceId]);
    const branchIds = branchRows.rows.map(row => row.id);
    const reauth = { currentPassword: "Valid-Test-Password-42!", otp: totpCode(secret) };
    const invite = await httpJson("/api/v1/invitations", { ...reauth, email: "invitee@example.test", role: "employee", branchIds, expiresInHours: 24 }, session.cookies, true, headers);
    expect(invite.status, JSON.stringify(invite.data)).toBe(201);
    expect(invite.data.warning).toContain("no email is sent");
    expect(invite.headers["cache-control"]).toBe("no-store, private");
    const inviteId = invite.data.data.id as string;
    const oldToken = invite.data.data.token as string;
    const tokenBytes = Buffer.from(oldToken, "base64url");
    expect(tokenBytes).toHaveLength(32);
    expect(tokenBytes.toString("base64url")).toBe(oldToken);
    expect(invite.data.data.claimPath).toBe("/invite/claim");
    expect(invite.data.data.shortUrl).toBe(`https://${primaryHost}/invite/claim#token=${oldToken}`);
    const issuedUrl = new URL(invite.data.data.shortUrl);
    expect(issuedUrl.hostname).toBe(primaryHost);
    expect(issuedUrl.hash).toBe(`#token=${oldToken}`);
    let stored = await pool!.query<{ organisation_id: string; workspace_id: string; inviter_user_id: string; email: string; token_digest: string; role: string; branch_ids: string[]; expires_at: Date; uses: number; max_uses: number; revoked_at: Date | null }>("SELECT organisation_id,workspace_id,inviter_user_id,email,token_digest,role,branch_ids,expires_at,uses,max_uses,revoked_at FROM invitations WHERE id=$1", [inviteId]);
    expect(stored.rows[0]).toMatchObject({ token_digest: digest(oldToken), uses: 0, max_uses: 1 });
    expect(stored.rows[0]).toMatchObject({ organisation_id: workspace.organisationId, workspace_id: workspace.workspaceId, inviter_user_id: session.data.user.id, email: "invitee@example.test", role: "employee", branch_ids: branchIds });
    expect(new Date(stored.rows[0]!.expires_at).getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
    expect(stored.rows[0]!.token_digest).not.toContain(oldToken);

    const resent = await httpJson(`/api/v1/admin/invitations/${inviteId}/resend`, { ...reauth, expiresInHours: 48 }, session.cookies, true, headers);
    expect(resent.status, JSON.stringify(resent.data)).toBe(200);
    expect(resent.headers["cache-control"]).toBe("no-store, private");
    const newToken = resent.data.data.token as string;
    expect(newToken).not.toBe(oldToken);
    expect(resent.data.data.shortUrl).toBe(`https://${primaryHost}/invite/claim#token=${newToken}`);
    stored = await pool!.query("SELECT token_digest,uses,max_uses FROM invitations WHERE id=$1", [inviteId]);
    expect(stored.rows[0]!.token_digest).toBe(digest(newToken));
    const staleClaim = await httpJson("/api/v1/invitations/claim", { token: oldToken, email: "invitee@example.test", name: "Invitee", password: "Invitee-Test-Password-42!" }, {}, true, headers);
    expect(staleClaim.status).not.toBe(201);

    const revoke = await httpJson(`/api/v1/invitations/${inviteId}/revoke`, reauth, session.cookies, true, headers);
    expect(revoke.status, JSON.stringify(revoke.data)).toBe(200);
    const revokedClaim = await httpJson("/api/v1/invitations/claim", { token: newToken, email: "invitee@example.test", name: "Invitee", password: "Invitee-Test-Password-42!" });
    expect(revokedClaim.status).toBe(409);
    stored = await pool!.query("SELECT token_digest,uses,max_uses,revoked_at FROM invitations WHERE id=$1", [inviteId]);
    expect(stored.rows[0]!.revoked_at).toBeTruthy();
    const events = await pool!.query<{ action: string }>("SELECT action FROM audit_events WHERE record_id=$1 ORDER BY occurred_at", [inviteId]);
    expect(events.rows.map(row => row.action)).toEqual(["invited", "resent", "revoked"]);
  }, 60000);

  it("atomically claims a scoped invitation once and rejects wrong host, email, role tampering, and replay", async () => {
    const { session, secret } = await loginWithRequiredMfa();
    const headers = tenantHeaders(session);
    const workspace = session.data.memberships[0];
    const branchId = (await pool!.query<{ id: string }>("SELECT id FROM branches WHERE organisation_id=$1 AND workspace_id=$2 AND active LIMIT 1", [workspace.organisationId, workspace.workspaceId])).rows[0]!.id;
    const otherBranch = await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'Out-of-scope claim branch','KA') RETURNING id", [workspace.organisationId, workspace.workspaceId]);
    const email = "atomic-claim@example.test";
    const invitation = await httpJson("/api/v1/invitations", {
      currentPassword: "Valid-Test-Password-42!", otp: totpCode(secret), email, role: "employee", branchIds: [branchId], expiresInHours: 24,
    }, session.cookies, true, headers);
    expect(invitation.status, JSON.stringify(invitation.data)).toBe(201);
    const invitationId = invitation.data.data.id as string;
    const token = invitation.data.data.token as string;
    const registration = { token, email, name: "Atomic Claim Member", password: "Atomic-Claim-Password-42!" };

    const wrongEmail = await httpJson("/api/v1/invitations/claim", { ...registration, email: "not-invited@example.test" });
    expect(wrongEmail.status, JSON.stringify(wrongEmail.data)).toBe(409);
    expect(wrongEmail.headers["cache-control"]).toBe("no-store, private");
    const roleTamper = await httpJson("/api/v1/invitations/claim", { ...registration, role: "admin" });
    expect(roleTamper.status).toBe(400);
    const alteredToken = `${token[0] === "A" ? "B" : "A"}${token.slice(1)}`;
    const alteredClaim = await httpJson("/api/v1/invitations/claim", { ...registration, token: alteredToken });
    expect(alteredClaim.status).toBe(409);
    const otherOrganisation = await pool!.query<{ id: string }>("INSERT INTO organisations(name,slug) VALUES('ID-023 Cross-Org','id023-cross-org-' || replace(gen_random_uuid()::text,'-','')) RETURNING id::text");
    await pool!.query("INSERT INTO deployment_domains(organisation_id,hostname,is_primary,verified_at) VALUES($1,$2,false,now())", [otherOrganisation.rows[0]!.id, crossOrgHost]);
    const crossOrgClaim = await httpJson("/api/v1/invitations/claim", registration, {}, true, { host: crossOrgHost, origin: `https://${crossOrgHost}` });
    expect(crossOrgClaim.status).toBe(409);
    const wrongHost = await httpJson("/api/v1/invitations/claim", registration, {}, true, { host: "unverified.example.test" });
    expect(wrongHost.status).not.toBe(201);
    const untouched = await pool!.query<{ uses: number }>("SELECT uses FROM invitations WHERE id=$1", [invitationId]);
    expect(untouched.rows[0]!.uses).toBe(0);

    const concurrent = await Promise.all([
      httpJson("/api/v1/invitations/claim", registration),
      httpJson("/api/v1/invitations/claim", registration),
    ]);
    expect(concurrent.filter(result => result.status === 201)).toHaveLength(1);
    expect(concurrent.filter(result => result.status === 409)).toHaveLength(1);
    expect(concurrent.find(result => result.status === 201)!.headers["cache-control"]).toBe("no-store, private");
    const replay = await httpJson("/api/v1/invitations/claim", registration);
    expect(replay.status).toBe(409);

    const created = await pool!.query<{ id: string; password_hash: string }>("SELECT id,password_hash FROM users WHERE email=$1", [email]);
    expect(created.rowCount).toBe(1);
    expect(created.rows[0]!.password_hash).not.toBe(registration.password);
    const membership = await pool!.query<{ role: string; branch_ids: string[] }>("SELECT role,branch_ids FROM memberships WHERE user_id=$1 AND organisation_id=$2 AND workspace_id=$3", [created.rows[0]!.id, workspace.organisationId, workspace.workspaceId]);
    expect(membership.rows).toEqual([{ role: "employee", branch_ids: [branchId] }]);
    const stored = await pool!.query<{ uses: number; max_uses: number }>("SELECT uses,max_uses FROM invitations WHERE id=$1", [invitationId]);
    expect(stored.rows[0]).toEqual({ uses: 1, max_uses: 1 });
    const events = await pool!.query<{ action: string }>("SELECT action FROM audit_events WHERE record_id=$1 ORDER BY occurred_at", [invitationId]);
    expect(events.rows.map(row => row.action)).toEqual(["invited", "claimed"]);
    const signedIn = await httpJson("/api/v1/auth/login", { email, password: registration.password });
    expect(signedIn.status, JSON.stringify(signedIn.data)).toBe(200);
    expect(signedIn.data.memberships).toContainEqual(expect.objectContaining({ organisationId: workspace.organisationId, workspaceId: workspace.workspaceId, role: "employee", branchIds: [branchId] }));
    const deniedBranch = await httpJson("/api/v1/modules", undefined, signedIn.cookies, true, { ...tenantHeaders(signedIn), "x-branch-id": otherBranch.rows[0]!.id });
    expect(deniedBranch.status).toBe(403);
    const deniedMemberAdministration = await httpJson("/api/v1/admin/members", undefined, signedIn.cookies, true, tenantHeaders(signedIn));
    expect(deniedMemberAdministration.status).toBe(403);

    const reauth = { currentPassword: "Valid-Test-Password-42!", otp: totpCode(secret) };
    const rollbackEmail = "atomic-rollback@example.test";
    const rollbackInvite = await httpJson("/api/v1/invitations", { ...reauth, email: rollbackEmail, role: "employee", branchIds: [branchId], expiresInHours: 24 }, session.cookies, true, headers);
    expect(rollbackInvite.status, JSON.stringify(rollbackInvite.data)).toBe(201);
    const rollbackId = rollbackInvite.data.data.id as string;
    await pool!.query("CREATE FUNCTION public.soho_id023_fail_invitation_consume() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ID023_TEST_CONSUME_FAILURE'; END; $$");
    await pool!.query("CREATE TRIGGER soho_id023_fail_invitation_consume BEFORE UPDATE ON invitations FOR EACH ROW EXECUTE FUNCTION public.soho_id023_fail_invitation_consume()");
    let failedClaim: HttpResult;
    try {
      failedClaim = await httpJson("/api/v1/invitations/claim", { token: rollbackInvite.data.data.token, email: rollbackEmail, name: "Rollback Member", password: "Rollback-Member-Password-42!" });
    } finally {
      await pool!.query("DROP TRIGGER soho_id023_fail_invitation_consume ON invitations");
      await pool!.query("DROP FUNCTION public.soho_id023_fail_invitation_consume()");
    }
    expect(failedClaim!.status).toBe(409);
    const rolledBackUser = await pool!.query("SELECT id FROM users WHERE email=$1", [rollbackEmail]);
    expect(rolledBackUser.rowCount).toBe(0);
    const rolledBackUses = await pool!.query<{ uses: number }>("SELECT uses FROM invitations WHERE id=$1", [rollbackId]);
    expect(rolledBackUses.rows[0]!.uses).toBe(0);
    const rollbackEvents = await pool!.query<{ action: string }>("SELECT action FROM audit_events WHERE record_id=$1 ORDER BY occurred_at", [rollbackId]);
    expect(rollbackEvents.rows.map(row => row.action)).toEqual(["invited"]);
    const unrestrictedEmail = "unrestricted-claim@example.test";
    const unrestrictedInvite = await httpJson("/api/v1/invitations", { ...reauth, role: "viewer", branchIds: [], expiresInHours: 24 }, session.cookies, true, headers);
    expect(unrestrictedInvite.status, JSON.stringify(unrestrictedInvite.data)).toBe(201);
    expect(unrestrictedInvite.data.data.email).toBeNull();
    const unrestrictedClaim = await httpJson("/api/v1/invitations/claim", { token: unrestrictedInvite.data.data.token, email: unrestrictedEmail, name: "Unrestricted Member", password: "Unrestricted-Member-Password-42!" });
    expect(unrestrictedClaim.status, JSON.stringify(unrestrictedClaim.data)).toBe(201);
    const unrestrictedMembership = await pool!.query<{ role: string; branch_ids: string[] }>("SELECT role,branch_ids FROM memberships WHERE user_id=(SELECT id FROM users WHERE email=$1) AND organisation_id=$2 AND workspace_id=$3", [unrestrictedEmail, workspace.organisationId, workspace.workspaceId]);
    expect(unrestrictedMembership.rows).toEqual([{ role: "viewer", branch_ids: [] }]);
    const expiredInvite = await httpJson("/api/v1/invitations", { ...reauth, email: "expired-claim@example.test", role: "employee", branchIds: [branchId], expiresInHours: 1 }, session.cookies, true, headers);
    expect(expiredInvite.status, JSON.stringify(expiredInvite.data)).toBe(201);
    await pool!.query("UPDATE invitations SET expires_at=now()-interval '1 minute' WHERE id=$1", [expiredInvite.data.data.id]);
    const expiredClaim = await httpJson("/api/v1/invitations/claim", { token: expiredInvite.data.data.token, email: "expired-claim@example.test", name: "Expired Member", password: "Expired-Claim-Password-42!" });
    expect(expiredClaim.status).toBe(409);
    const expiredUseCount = await pool!.query<{ uses: number }>("SELECT uses FROM invitations WHERE id=$1", [expiredInvite.data.data.id]);
    expect(expiredUseCount.rows[0]!.uses).toBe(0);
  }, 90000);

  it("links an existing invited account only with its active session and never replaces its password", async () => {
    const { session, secret } = await loginWithRequiredMfa();
    const headers = tenantHeaders(session);
    const workspace = session.data.memberships[0];
    const email = "existing-invitee@example.test";
    const existingPassword = "Existing-Account-Password-42!";
    const passwordHash = await hashPassword(existingPassword);
    const existingUser = await pool!.query<{ id: string }>("INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) RETURNING id", [email, "Existing Account", passwordHash]);
    const otherWorkspace = await pool!.query<{ id: string }>("INSERT INTO workspaces(organisation_id,name,slug) VALUES($1,$2,$3) RETURNING id", [workspace.organisationId, "Existing account workspace", `existing-account-${existingUser.rows[0]!.id.slice(0, 8)}`]);
    await pool!.query("INSERT INTO memberships(user_id,organisation_id,workspace_id,role,branch_ids) VALUES($1,$2,$3,'employee',ARRAY[]::uuid[])", [existingUser.rows[0]!.id, workspace.organisationId, otherWorkspace.rows[0]!.id]);
    const invitation = await httpJson("/api/v1/invitations", {
      currentPassword: "Valid-Test-Password-42!", otp: totpCode(secret), email, role: "viewer", branchIds: [], expiresInHours: 24,
    }, session.cookies, true, headers);
    expect(invitation.status, JSON.stringify(invitation.data)).toBe(201);
    const token = invitation.data.data.token as string;

    const anonymous = await httpJson("/api/v1/invitations/claim", { token, email, name: "Attacker", password: "Replacement-Password-43!" });
    expect(anonymous.status).toBe(409);
    const unchanged = await pool!.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email=$1", [email]);
    expect(unchanged.rows[0]!.password_hash).toBe(passwordHash);

    const signedIn = await httpJson("/api/v1/auth/login", { email, password: existingPassword });
    expect(signedIn.status, JSON.stringify(signedIn.data)).toBe(200);
    const linked = await httpJson("/api/v1/invitations/claim", { token, email }, signedIn.cookies);
    expect(linked.status, JSON.stringify(linked.data)).toBe(201);
    expect(linked.data.data.role).toBe("viewer");
    const linkedMembership = await pool!.query<{ role: string }>("SELECT role FROM memberships WHERE user_id=$1 AND organisation_id=$2 AND workspace_id=$3", [signedIn.data.user.id, workspace.organisationId, workspace.workspaceId]);
    expect(linkedMembership.rows).toEqual([{ role: "viewer" }]);
    const finalHash = await pool!.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email=$1", [email]);
    expect(finalHash.rows[0]!.password_hash).toBe(passwordHash);
  }, 90000);

  it("enforces owner workspace/branch assignment and prevents branch-limited admins from escalating roles or scope", async () => {
    const { session: ownerSession, secret: ownerSecret } = await loginWithRequiredMfa();
    const ownerHeaders = tenantHeaders(ownerSession);
    const membership = ownerSession.data.memberships[0];
    const firstBranch = (await pool!.query<{ id: string }>("SELECT id FROM branches WHERE organisation_id=$1 AND workspace_id=$2 LIMIT 1", [membership.organisationId, membership.workspaceId])).rows[0]!.id;
    const secondBranch = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'Restricted test branch','KA') RETURNING id", [membership.organisationId, membership.workspaceId])).rows[0]!.id;
    const targetId = await insertTestMember("target-member@example.test", membership.organisationId, membership.workspaceId, "employee", [firstBranch]);

    const ownerUpdate = await httpJson(`/api/v1/admin/members/${targetId}`, { currentPassword: "Valid-Test-Password-42!", otp: totpCode(ownerSecret), role: "manager", branchIds: [] }, ownerSession.cookies, true, ownerHeaders, "PATCH");
    expect(ownerUpdate.status, JSON.stringify(ownerUpdate.data)).toBe(200);
    expect(ownerUpdate.data.data.branchIds).toEqual([]);

    const newWorkspace = (await pool!.query<{ id: string }>("INSERT INTO workspaces(organisation_id,name,slug) VALUES($1,'Secondary test workspace','secondary-test') RETURNING id", [membership.organisationId])).rows[0]!.id;
    const newWorkspaceBranch = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'Secondary branch','TN') RETURNING id", [membership.organisationId, newWorkspace])).rows[0]!.id;
    const assigned = await httpJson(`/api/v1/admin/members/${targetId}/workspaces`, { currentPassword: "Valid-Test-Password-42!", otp: totpCode(ownerSecret), workspaceId: newWorkspace, role: "sales", branchIds: [newWorkspaceBranch] }, ownerSession.cookies, true, ownerHeaders);
    expect(assigned.status, JSON.stringify(assigned.data)).toBe(201);
    const invalidBranch = await httpJson(`/api/v1/admin/members/${targetId}`, { currentPassword: "Valid-Test-Password-42!", otp: totpCode(ownerSecret), role: "manager", branchIds: [newWorkspaceBranch] }, ownerSession.cookies, true, ownerHeaders, "PATCH");
    expect(invalidBranch.status).toBe(403);

    const adminId = await insertTestMember("limited-admin@example.test", membership.organisationId, membership.workspaceId, "admin", [firstBranch]);
    const { session: adminSession, secret: adminSecret } = await loginWithRequiredMfa("limited-admin@example.test", "Member-Test-Password-42!");
    const adminHeaders = tenantHeaders(adminSession);
    expect(adminSession.data.user.id).toBe(adminId);
    const adminList = await httpJson("/api/v1/admin/members", undefined, adminSession.cookies, true, adminHeaders);
    expect(adminList.status, JSON.stringify(adminList.data)).toBe(200);
    const inviteAdmin = await httpJson("/api/v1/invitations", { currentPassword: "Member-Test-Password-42!", otp: totpCode(adminSecret), email: "escalation@example.test", role: "admin", branchIds: [firstBranch] }, adminSession.cookies, true, adminHeaders);
    expect(inviteAdmin.status).toBe(403);
    const promoteAdmin = await httpJson(`/api/v1/admin/members/${targetId}`, { currentPassword: "Member-Test-Password-42!", otp: totpCode(adminSecret), role: "admin", branchIds: [firstBranch] }, adminSession.cookies, true, adminHeaders, "PATCH");
    expect(promoteAdmin.status).toBe(403);
    const widenBranches = await httpJson(`/api/v1/admin/members/${targetId}`, { currentPassword: "Member-Test-Password-42!", otp: totpCode(adminSecret), role: "manager", branchIds: [secondBranch] }, adminSession.cookies, true, adminHeaders, "PATCH");
    expect(widenBranches.status).toBe(403);

    const crossTenant = await httpJson("/api/v1/admin/members", undefined, ownerSession.cookies, true, { "x-organisation-id": "ffffffff-ffff-4fff-8fff-ffffffffffff", "x-workspace-id": membership.workspaceId });
    expect(crossTenant.status).toBe(403);
    const targetMemberships = await pool!.query<{ role: string; branch_ids: string[] }>("SELECT role,branch_ids FROM memberships WHERE user_id=$1 AND workspace_id=$2", [targetId, membership.workspaceId]);
    expect(targetMemberships.rows[0]).toMatchObject({ role: "manager", branch_ids: [] });
    const assignedMembership = await pool!.query("SELECT 1 FROM memberships WHERE user_id=$1 AND workspace_id=$2", [targetId, newWorkspace]);
    expect(assignedMembership.rowCount).toBe(1);
  }, 90000);

  it("matches the seeded role/action/resource matrix and applies effective user grants across API, search, and file routes", async () => {
    const { session: ownerSession } = await loginWithRequiredMfa();
    const ownerId = ownerSession.data.user.id as string;
    const tenant = ownerSession.data.memberships[0];
    const modules = ["home", "books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "reports", "calendar", "files", "settings"];
    const actions = ["read", "create", "update", "delete", "approve", "export"];
    const specialPermissions = ["audit:read", "people:payroll-read", "people:payroll-create", "people:team-read", "people:personal-id-read", "books:bank-read", "books:team-read", "crm:team-read", "crm:secret-read", "crm:handoff", "crm:convert", "settings:manage-members", "settings:manage-domains", "settings:manage-organisation", "settings:manage-permissions"];
    const catalogue = [...modules.flatMap(resource => actions.map(action => `${resource}:${action}`)), ...specialPermissions].sort();
    const roleUsers = new Map<RoleKey, string>([["super_admin", ownerId]]);
    for (const role of Object.keys(ROLE_PERMISSIONS) as RoleKey[]) {
      if (role !== "super_admin") roleUsers.set(role, await insertTestMember(`policy-role-${role}@example.test`, tenant.organisationId, tenant.workspaceId, role, []));
    }
    for (const role of Object.keys(ROLE_PERMISSIONS) as RoleKey[]) {
      const expected = ROLE_PERMISSIONS[role].includes("*") ? catalogue : [...new Set(ROLE_PERMISSIONS[role])].sort();
      const actual = (await pool!.query<{ permissions: string[] }>("SELECT public.soho_effective_permissions($1,$2,$3,NULL) AS permissions", [tenant.organisationId, tenant.workspaceId, roleUsers.get(role)])).rows[0]!.permissions;
      expect(actual, `database role ${role}`).toEqual(expected);
    }
    const memberId = roleUsers.get("employee")!;
    const branchId = (await pool!.query<{ id: string }>("SELECT id FROM branches WHERE organisation_id=$1 AND workspace_id=$2 LIMIT 1", [tenant.organisationId, tenant.workspaceId])).rows[0]!.id;
    await pool!.query("UPDATE memberships SET branch_ids=ARRAY[$1]::uuid[] WHERE user_id=$2 AND organisation_id=$3 AND workspace_id=$4", [branchId, memberId, tenant.organisationId, tenant.workspaceId]);
    await pool!.query("INSERT INTO user_permission_grants(user_id,organisation_id,workspace_id,permission_key,effect,branch_ids,granted_by) VALUES($1,$2,$3,'books:read','allow',ARRAY[]::uuid[],$4),($1,$2,$3,'projects:read','deny',ARRAY[]::uuid[],$4),($1,$2,$3,'files:read','deny',ARRAY[]::uuid[],$4),($1,$2,$3,'books:export','allow',ARRAY[$5]::uuid[],$4)", [memberId, tenant.organisationId, tenant.workspaceId, ownerId, branchId]);

    const effective = async (branch: string | null = null) => (await pool!.query<{ permissions: string[] }>("SELECT public.soho_effective_permissions($1,$2,$3,$4) AS permissions", [tenant.organisationId, tenant.workspaceId, memberId, branch])).rows[0]!.permissions;
    const permissions = await effective();
    expect(permissions).toContain("books:read");
    expect(permissions).not.toContain("projects:read");
    expect(permissions).not.toContain("files:read");
    expect(permissions).not.toContain("books:export");
    expect(await effective(branchId)).toContain("books:export");

    const employeeSession = await httpJson("/api/v1/auth/login", { email: "policy-role-employee@example.test", password: "Member-Test-Password-42!" });
    expect(employeeSession.status, JSON.stringify(employeeSession.data)).toBe(200);
    const headers = tenantHeaders(employeeSession);
    const modulesResponse = await httpJson("/api/v1/modules", undefined, employeeSession.cookies, true, headers);
    expect(modulesResponse.status).toBe(200);
    expect(modulesResponse.data.data).toContain("books");
    expect(modulesResponse.data.data).not.toContain("projects");
    expect(modulesResponse.data.data).not.toContain("files");

    await pool!.query("INSERT INTO business_records(organisation_id,workspace_id,module,entity,record_key,data,created_by,updated_by) VALUES($1,$2,'books','invoice','policy-search-fixture',$3::jsonb,$4,$4)", [tenant.organisationId, tenant.workspaceId, JSON.stringify({ description: "PermissionPolicyNeedle" }), memberId]);
    const search = await httpJson("/api/v1/search?q=PermissionPolicyNeedle", undefined, employeeSession.cookies, true, headers);
    expect(search.status, JSON.stringify(search.data)).toBe(200);
    expect(search.data.data.map((row: { module: string; entity: string }) => `${row.module}:${row.entity}`)).toEqual(["books:invoice"]);

    const file = await httpJson("/api/v1/files/00000000-0000-4000-8000-000000000000/1", undefined, employeeSession.cookies, true, headers);
    expect(file.status).toBe(403);
    expect(file.data.error.code).toBe("FORBIDDEN_PERMISSION");
  }, 90000);

  it("enforces ID-011 self/team record scope, field masks, and search-safe sensitive values", async () => {
    const wildcardSearchable = await pool!.query<{ data: unknown }>("SELECT public.soho_searchable_json($1::jsonb,ARRAY['*']::text[]) AS data", [JSON.stringify({ salary: "WildcardSensitiveNeedle" })]);
    expect(JSON.stringify(wildcardSearchable.rows[0]!.data)).toContain("WildcardSensitiveNeedle");
    const restrictedSearchable = await pool!.query<{ data: unknown }>("SELECT public.soho_searchable_json($1::jsonb,ARRAY[]::text[]) AS data", [JSON.stringify({ salary: "WildcardSensitiveNeedle" })]);
    expect(JSON.stringify(restrictedSearchable.rows[0]!.data)).not.toContain("WildcardSensitiveNeedle");
    const { session: ownerSession } = await loginWithRequiredMfa();
    const tenant = ownerSession.data.memberships[0];
    const ownerId = ownerSession.data.user.id as string;
    const managerId = await insertTestMember("record-scope-manager@example.test", tenant.organisationId, tenant.workspaceId, "manager", []);
    const employeeId = await insertTestMember("record-scope-employee@example.test", tenant.organisationId, tenant.workspaceId, "employee", []);
    const accountantId = await insertTestMember("record-scope-accountant@example.test", tenant.organisationId, tenant.workspaceId, "accountant", []);
    const insertRecord = async (module: string, entity: string, key: string, data: Record<string, unknown>, creatorId: string) => {
      const inserted = await pool!.query<{ id: string }>("INSERT INTO business_records(organisation_id,workspace_id,module,entity,record_key,data,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$7) RETURNING id::text", [tenant.organisationId, tenant.workspaceId, module, entity, key, JSON.stringify(data), creatorId]);
      return inserted.rows[0]!.id;
    };
    const ownEmployeeId = await insertRecord("people", "employee", "id011-own", { userId: employeeId, email: "record-scope-employee@example.test", name: "Own Employee Unique Marker", managerUserId: managerId, salary: "SalaryNeedle-employee", bankAccountNumber: "BankNeedle-employee", panNumber: "PersonalNeedle-employee", customerSecret: "SecretNeedle-employee" }, managerId);
    const teamEmployeeId = await insertRecord("people", "employee", "id011-team", { email: "team-member@example.test", name: "Team Employee Unique Marker", managerUserId: managerId, salary: "SalaryNeedle-team", bankAccountNumber: "BankNeedle-team" }, ownerId);
    await insertRecord("people", "employee", "id011-outsider", { email: "outsider@example.test", name: "Outsider Employee Unique Marker", managerUserId: ownerId, salary: "SalaryNeedle-outsider" }, ownerId);
    await insertRecord("people", "employee", "id011-manager", { userId: managerId, email: "record-scope-manager@example.test", name: "Manager Own Profile" }, ownerId);
    await insertRecord("people", "attendance", "id011-attendance-own", { employeeId: ownEmployeeId, date: "2026-12-16", status: "Present", notes: "Own attendance" }, managerId);
    const ownReviewId = await insertRecord("people", "performanceReview", "id011-own-review", { employeeId: ownEmployeeId, reviewNotes: "Own review scope" }, managerId);
    const teamReviewId = await insertRecord("people", "performanceReview", "id011-team-review", { employeeId: teamEmployeeId, reviewNotes: "Team review scope" }, ownerId);
    await insertRecord("people", "performanceReview", "id011-unlinked-review", { reviewNotes: "Unlinked HR scope" }, ownerId);
    const teamPayrollId = await insertRecord("people", "payrollLite", "id011-payroll-team", { employeeId: teamEmployeeId, period: "2026-12", grossBand: "PayrollSecretNeedle-team", status: "Draft" }, ownerId);
    await insertRecord("crm", "lead", "id011-crm-team", { name: "Team Lead Unique Marker", managerUserId: managerId, ownerId: ownerId, customerSecret: "CrmSecretNeedle" }, ownerId);
    await insertRecord("crm", "lead", "id011-crm-outsider", { name: "Outsider Lead Unique Marker", ownerId, customerSecret: "UnscopedSecretNeedle" }, ownerId);
    const financeId = await insertRecord("books", "party", "id011-bank-party", { type: "Vendor", name: "Bank Scope Vendor", bankAccountNumber: "AccountNumberNeedle" }, ownerId);
    const teamFinanceId = await insertRecord("books", "party", "id011-books-team", { type: "Vendor", name: "Team Finance Marker", managerUserId: managerId, bankDetails: "ManagerBankNeedle" }, ownerId);
    await insertRecord("books", "party", "id011-books-outsider", { type: "Vendor", name: "Outsider Finance Marker" }, ownerId);
    const accountantFinanceId = await insertRecord("books", "party", "id011-accountant-bank-party", { type: "Vendor", name: "Accountant Owned Vendor", ownerId: accountantId, bankAccountNumber: "AccountantBankNeedle" }, accountantId);

    const { session: employeeSession } = await loginWithRequiredMfa("record-scope-employee@example.test", "Member-Test-Password-42!");
    const employeeHeaders = tenantHeaders(employeeSession);
    const employeeRecords = await httpJson("/api/v1/records?module=people&entity=employee", undefined, employeeSession.cookies, true, employeeHeaders);
    expect(employeeRecords.status, JSON.stringify(employeeRecords.data)).toBe(200);
    expect(employeeRecords.data.data.map((record: { id: string }) => record.id)).toEqual([ownEmployeeId]);
    expect(employeeRecords.data.data[0].data).toMatchObject({
      name: "Own Employee Unique Marker",
      salary: "[REDACTED]",
      bankAccountNumber: "[REDACTED]",
      panNumber: "[REDACTED]",
      customerSecret: "[REDACTED]",
    });
    const employeePrivateSearch = await httpJson("/api/v1/search?q=SalaryNeedle-employee", undefined, employeeSession.cookies, true, employeeHeaders);
    expect(employeePrivateSearch.status).toBe(200);
    expect(employeePrivateSearch.data.data).toHaveLength(0);
    const employeeTeamSearch = await httpJson("/api/v1/search?q=Team%20Employee%20Unique%20Marker", undefined, employeeSession.cookies, true, employeeHeaders);
    expect(employeeTeamSearch.status).toBe(200);
    expect(employeeTeamSearch.data.data).toHaveLength(0);
    const employeeReviews = await httpJson("/api/v1/records?module=people&entity=performanceReview", undefined, employeeSession.cookies, true, employeeHeaders);
    expect(employeeReviews.status).toBe(200);
    expect(employeeReviews.data.data.map((record: { id: string }) => record.id)).toEqual([ownReviewId]);
    expect((await httpJson("/api/v1/records?module=people&entity=payrollLite", undefined, employeeSession.cookies, true, employeeHeaders)).status).toBe(403);
    const employeeExport = await httpJson("/api/v1/records/export?module=people&entity=employee", undefined, employeeSession.cookies, true, employeeHeaders);
    expect(employeeExport.status).toBe(200);
    expect(employeeExport.headers["content-type"]).toContain("text/csv");
    expect(employeeExport.data.raw).toContain(ownEmployeeId);
    expect(employeeExport.data.raw).not.toContain(teamEmployeeId);
    expect(employeeExport.data.raw).not.toContain("SalaryNeedle-employee");
    expect(employeeExport.data.raw).toContain("[REDACTED]");

    const { session: managerSession } = await loginWithRequiredMfa("record-scope-manager@example.test", "Member-Test-Password-42!");
    const managerHeaders = tenantHeaders(managerSession);
    const managerEmployees = await httpJson("/api/v1/records?module=people&entity=employee", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerEmployees.status, JSON.stringify(managerEmployees.data)).toBe(200);
    expect(managerEmployees.data.data.map((record: { id: string }) => record.id).sort()).toEqual([ownEmployeeId, teamEmployeeId, (await pool!.query<{ id: string }>("SELECT id::text AS id FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='people' AND entity='employee' AND record_key='id011-manager'", [tenant.organisationId, tenant.workspaceId])).rows[0]!.id].sort());
    const managerTeamPayroll = await httpJson("/api/v1/records?module=people&entity=payrollLite", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerTeamPayroll.status).toBe(200);
    expect(managerTeamPayroll.data.data.map((record: { id: string }) => record.id)).toEqual([teamPayrollId]);
    expect(managerTeamPayroll.data.data[0].data.grossBand).toBe("PayrollSecretNeedle-team");
    const managerReviews = await httpJson("/api/v1/records?module=people&entity=performanceReview", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerReviews.status).toBe(200);
    expect(managerReviews.data.data.map((record: { id: string }) => record.id).sort()).toEqual([ownReviewId, teamReviewId].sort());
    expect(managerEmployees.data.data.find((record: { id: string }) => record.id === ownEmployeeId).data).toMatchObject({
      salary: "SalaryNeedle-employee",
      bankAccountNumber: "[REDACTED]",
      panNumber: "[REDACTED]",
      customerSecret: "[REDACTED]",
    });
    const managerCrm = await httpJson("/api/v1/records?module=crm&entity=lead", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerCrm.status).toBe(200);
    expect(managerCrm.data.data.map((record: { recordKey: string }) => record.recordKey)).toEqual(["id011-crm-team"]);
    expect(managerCrm.data.data[0].data.customerSecret).toBe("[REDACTED]");
    const outsiderLeadId = (await pool!.query<{ id: string }>("SELECT id::text AS id FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND record_key='id011-crm-outsider'", [tenant.organisationId, tenant.workspaceId])).rows[0]!.id;
    const outsiderConversion = await httpJson(`/api/v1/crm/leads/${outsiderLeadId}/convert`, { confirm: true }, managerSession.cookies, true, managerHeaders);
    expect(outsiderConversion.status).toBe(404);
    const managerBooks = await httpJson("/api/v1/records?module=books&entity=party", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerBooks.status).toBe(200);
    expect(managerBooks.data.data.map((record: { id: string }) => record.id)).toEqual([teamFinanceId]);
    expect(managerBooks.data.data[0].data.bankDetails).toBe("[REDACTED]");
    const managerTeamSearch = await httpJson("/api/v1/search?q=Team%20Employee%20Unique%20Marker", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerTeamSearch.status).toBe(200);
    expect(managerTeamSearch.data.data.map((record: { id: string }) => record.id)).toContain(teamEmployeeId);
    const managerExport = await httpJson("/api/v1/records/export?module=people&entity=employee", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerExport.status).toBe(200);
    expect(managerExport.data.raw).toContain(ownEmployeeId);
    expect(managerExport.data.raw).toContain(teamEmployeeId);
    expect(managerExport.data.raw).not.toContain("id011-outsider");
    const managerCrmExport = await httpJson("/api/v1/records/export?module=crm&entity=lead", undefined, managerSession.cookies, true, managerHeaders);
    expect(managerCrmExport.status).toBe(200);
    expect(managerCrmExport.data.raw).toContain("id011-crm-team");
    expect(managerCrmExport.data.raw).not.toContain("id011-crm-outsider");

    const { session: accountantSession } = await loginWithRequiredMfa("record-scope-accountant@example.test", "Member-Test-Password-42!");
    const accountantHeaders = tenantHeaders(accountantSession);
    const accountantPayroll = await httpJson("/api/v1/records?module=people&entity=payrollLite", undefined, accountantSession.cookies, true, accountantHeaders);
    expect(accountantPayroll.status).toBe(403);
    const accountantPrivateSearch = await httpJson("/api/v1/search?q=PayrollSecretNeedle-team", undefined, accountantSession.cookies, true, accountantHeaders);
    expect(accountantPrivateSearch.status).toBe(200);
    expect(accountantPrivateSearch.data.data).toHaveLength(0);
    const accountantBankRecord = await httpJson("/api/v1/records?module=books&entity=party", undefined, accountantSession.cookies, true, accountantHeaders);
    expect(accountantBankRecord.status).toBe(200);
    expect(accountantBankRecord.data.data.map((record: { id: string }) => record.id)).toEqual([accountantFinanceId]);
    expect(accountantBankRecord.data.data.map((record: { id: string }) => record.id)).not.toContain(financeId);
    expect(accountantBankRecord.data.data[0].data.bankAccountNumber).toBe("AccountantBankNeedle");
    const accountantExport = await httpJson("/api/v1/records/export?module=books&entity=party", undefined, accountantSession.cookies, true, accountantHeaders);
    expect(accountantExport.status).toBe(200);
    expect(accountantExport.data.raw).toContain("AccountantBankNeedle");
    expect(accountantExport.data.raw).not.toContain("AccountNumberNeedle");
  }, 90000);

  it("transfers ownership only for the current owner, revokes both sessions, and records the transfer", async () => {
    const { session, secret } = await loginWithRequiredMfa();
    const ownerId = session.data.user.id as string;
    const membership = session.data.memberships[0];
    const targetId = await insertTestMember("new-owner@example.test", membership.organisationId, membership.workspaceId, "employee", []);
    const response = await httpJson(`/api/v1/admin/members/${targetId}/transfer-owner`, { currentPassword: "Valid-Test-Password-42!", otp: totpCode(secret) }, session.cookies, true, tenantHeaders(session));
    expect(response.status, JSON.stringify(response.data)).toBe(200);
    const state = await pool!.query<{ owner_user_id: string }>("SELECT owner_user_id FROM install_state WHERE id=true");
    expect(state.rows[0]!.owner_user_id).toBe(targetId);
    const roles = await pool!.query<{ user_id: string; role: string }>("SELECT user_id,role FROM memberships WHERE organisation_id=$1 AND workspace_id=$2 AND user_id=ANY($3::uuid[])", [membership.organisationId, membership.workspaceId, [ownerId, targetId]]);
    expect(roles.rows).toEqual(expect.arrayContaining([{ user_id: ownerId, role: "admin" }, { user_id: targetId, role: "super_admin" }]));
    const activeSessions = await pool!.query<{ count: string }>("SELECT count(*)::text AS count FROM auth_sessions WHERE user_id=ANY($1::uuid[]) AND revoked_at IS NULL", [[ownerId, targetId]]);
    expect(activeSessions.rows[0]!.count).toBe("0");
    const audit = await pool!.query<{ action: string }>("SELECT action FROM audit_events WHERE entity='organisation' AND record_id=$1", [targetId]);
    expect(audit.rows.map(row => row.action)).toContain("transferred_owner");
  }, 60000);

  it("enforces ID-012 reusable scopes, default-deny branch access, and non-impersonating role preview", async () => {
    const { session: ownerSession, secret: ownerSecret } = await loginWithRequiredMfa();
    const tenant = ownerSession.data.memberships[0];
    const ownerId = ownerSession.data.user.id as string;
    const ownerHeaders = tenantHeaders(ownerSession);
    const branchA = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'ID-012 allowed branch','KA') RETURNING id", [tenant.organisationId, tenant.workspaceId])).rows[0]!.id;
    const branchB = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'ID-012 denied branch','TN') RETURNING id", [tenant.organisationId, tenant.workspaceId])).rows[0]!.id;
    const otherWorkspace = (await pool!.query<{ id: string }>("INSERT INTO workspaces(organisation_id,name,slug) VALUES($1,'ID-012 second workspace',$2) RETURNING id", [tenant.organisationId, `id012-second-${randomUUID()}`])).rows[0]!.id;
    const otherBranch = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'ID-012 second-workspace branch','MH') RETURNING id", [tenant.organisationId, otherWorkspace])).rows[0]!.id;
    const untouchedWorkspace = (await pool!.query<{ id: string }>("INSERT INTO workspaces(organisation_id,name,slug) VALUES($1,'ID-012 untouched workspace',$2) RETURNING id", [tenant.organisationId, `id012-untouched-${randomUUID()}`])).rows[0]!.id;
    const untouchedBranch = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name,state_code) VALUES($1,$2,'ID-012 untouched branch','GJ') RETURNING id", [tenant.organisationId, untouchedWorkspace])).rows[0]!.id;
    const targetId = await insertTestMember("id012-target@example.test", tenant.organisationId, tenant.workspaceId, "accountant", []);
    await pool!.query("INSERT INTO memberships(user_id,organisation_id,workspace_id,role,branch_ids) VALUES($1,$2,$3,'manager',$4::uuid[])", [targetId, tenant.organisationId, untouchedWorkspace, [untouchedBranch]]);

    const created = await httpJson("/api/v1/admin/scope-assignments", {
      currentPassword: "Valid-Test-Password-42!", otp: totpCode(ownerSecret), name: "ID-012 Multi-workspace scope", description: "Two explicit branch assignments",
      assignments: [{ workspaceId: tenant.workspaceId, branchIds: [branchA] }, { workspaceId: otherWorkspace, branchIds: [otherBranch] }],
    }, ownerSession.cookies, true, ownerHeaders);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.data.assignments.map((item: { workspaceId: string }) => item.workspaceId).sort()).toEqual([tenant.workspaceId, otherWorkspace].sort());

    const beforeMe = await httpJson("/api/v1/auth/me", undefined, ownerSession.cookies);
    const beforeSessions = await httpJson("/api/v1/auth/sessions", undefined, ownerSession.cookies);
    const preview = await httpJson("/api/v1/admin/access/preview", { role: "accountant", workspaceId: tenant.workspaceId, branchId: branchA }, ownerSession.cookies, true, ownerHeaders);
    expect(preview.status, JSON.stringify(preview.data)).toBe(200);
    expect(preview.data.data).toMatchObject({ role: "accountant", workspaceId: tenant.workspaceId, branchId: branchA, previewOnly: true, sessionChanged: false });
    expect(preview.data.data.permissions).toContain("books:export");
    const afterMe = await httpJson("/api/v1/auth/me", undefined, ownerSession.cookies);
    const afterSessions = await httpJson("/api/v1/auth/sessions", undefined, ownerSession.cookies);
    expect(afterMe.data.memberships.map((item: { role: string; organisationId: string; workspaceId: string }) => [item.organisationId, item.workspaceId, item.role])).toEqual(beforeMe.data.memberships.map((item: { role: string; organisationId: string; workspaceId: string }) => [item.organisationId, item.workspaceId, item.role]));
    expect(afterSessions.data.data.map((item: { sessionId: string }) => item.sessionId).sort()).toEqual(beforeSessions.data.data.map((item: { sessionId: string }) => item.sessionId).sort());

    const applied = await httpJson(`/api/v1/admin/members/${targetId}/scope-assignments/${created.data.data.id}/apply`, { currentPassword: "Valid-Test-Password-42!", otp: totpCode(ownerSecret), role: "accountant" }, ownerSession.cookies, true, ownerHeaders);
    expect(applied.status, JSON.stringify({ data: applied.data, server: apiOutput })).toBe(200);
    const memberships = await pool!.query<{ workspace_id: string; role: string; branch_ids: string[] }>("SELECT workspace_id,role,branch_ids FROM memberships WHERE user_id=$1 AND organisation_id=$2 ORDER BY workspace_id", [targetId, tenant.organisationId]);
    expect(memberships.rows).toEqual(expect.arrayContaining([
      { workspace_id: tenant.workspaceId, role: "accountant", branch_ids: [branchA] },
      { workspace_id: otherWorkspace, role: "accountant", branch_ids: [otherBranch] },
      { workspace_id: untouchedWorkspace, role: "manager", branch_ids: [untouchedBranch] },
    ]));

    const record = async (branchId: string | null, key: string, name: string) => (await pool!.query<{ id: string }>("INSERT INTO business_records(organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES($1,$2,$3,'books','party',$4,$5::jsonb,$6,$6) RETURNING id::text", [tenant.organisationId, tenant.workspaceId, branchId, key, JSON.stringify({ type: "Vendor", name }), targetId])).rows[0]!.id;
    const allowedRecord = await record(branchA, "id012-allowed", "Allowed branch record");
    const deniedRecord = await record(branchB, "id012-denied", "Denied branch record");
    const branchlessRecord = await record(null, "id012-branchless", "Branchless record");
    const { session: memberSession } = await loginWithRequiredMfa("id012-target@example.test", "Member-Test-Password-42!");
    const memberHeaders = { "x-organisation-id": tenant.organisationId, "x-workspace-id": tenant.workspaceId };
    const outOfScopeBranch = await httpJson("/api/v1/records?module=books", undefined, memberSession.cookies, true, { ...memberHeaders, "x-branch-id": branchB });
    expect(outOfScopeBranch.status).toBe(403);
    expect(outOfScopeBranch.data.error.code).toBe("FORBIDDEN_BRANCH");
    const list = await httpJson("/api/v1/records?module=books&entity=party", undefined, memberSession.cookies, true, memberHeaders);
    expect(list.status, JSON.stringify(list.data)).toBe(200);
    expect(list.data.data.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([allowedRecord, branchlessRecord]));
    expect(list.data.data.map((item: { id: string }) => item.id)).not.toContain(deniedRecord);
    const exportResult = await httpJson("/api/v1/records/export?module=books&entity=party", undefined, memberSession.cookies, true, memberHeaders);
    expect(exportResult.status).toBe(200);
    expect(exportResult.data.raw).toContain(allowedRecord);
    expect(exportResult.data.raw).toContain(branchlessRecord);
    expect(exportResult.data.raw).not.toContain(deniedRecord);
    const updateDenied = await httpJson(`/api/v1/records/${deniedRecord}`, { data: { type: "Vendor", name: "Tampered" }, expectedVersion: 1 }, memberSession.cookies, true, memberHeaders, "PATCH");
    expect(updateDenied.status).toBe(404);
    const createDenied = await httpJson("/api/v1/records", { module: "books", entity: "party", branchId: branchB, data: {} }, memberSession.cookies, true, memberHeaders);
    expect(createDenied.status).toBe(403);
    expect(createDenied.data.error.code).toBe("FORBIDDEN_BRANCH");

    const otherOrganisation = (await pool!.query<{ id: string }>("INSERT INTO organisations(name,slug) VALUES('ID-012 other tenant',$1) RETURNING id", [`id012-other-${randomUUID()}`])).rows[0]!.id;
    const crossTenantWorkspace = (await pool!.query<{ id: string }>("INSERT INTO workspaces(organisation_id,name,slug) VALUES($1,'ID-012 cross-tenant workspace','cross-tenant') RETURNING id", [otherOrganisation])).rows[0]!.id;
    const crossTenantBranch = (await pool!.query<{ id: string }>("INSERT INTO branches(organisation_id,workspace_id,name) VALUES($1,$2,'ID-012 cross-tenant branch') RETURNING id", [otherOrganisation, crossTenantWorkspace])).rows[0]!.id;
    const adminId = await insertTestMember("id012-limited-admin@example.test", tenant.organisationId, tenant.workspaceId, "admin", [branchA]);
    const client = await pool!.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organisation_id',$1,true),set_config('app.workspace_id',$2,true),set_config('app.user_id',$3,true)", [tenant.organisationId, tenant.workspaceId, ownerId]);
      const crossTenant = await client.query<{ id: string | null }>("SELECT public.soho_admin_create_scope_assignment($1,$2,'ID-012 cross-tenant rejection','',$3::jsonb,'id012-cross-tenant') AS id", [tenant.organisationId, ownerId, JSON.stringify([{ workspaceId: crossTenantWorkspace, branchIds: [crossTenantBranch] }])]);
      expect(crossTenant.rows[0]!.id).toBeNull();
      await client.query("SELECT set_config('app.user_id',$1,true)", [adminId]);
      const crossWorkspace = await client.query<{ id: string | null }>("SELECT public.soho_admin_create_scope_assignment($1,$2,'ID-012 admin workspace rejection','',$3::jsonb,'id012-admin-workspace') AS id", [tenant.organisationId, adminId, JSON.stringify([{ workspaceId: otherWorkspace, branchIds: [otherBranch] }])]);
      expect(crossWorkspace.rows[0]!.id).toBeNull();
      const branchEscalation = await client.query<{ id: string | null }>("SELECT public.soho_admin_create_scope_assignment($1,$2,'ID-012 admin branch rejection','',$3::jsonb,'id012-admin-branch') AS id", [tenant.organisationId, adminId, JSON.stringify([{ workspaceId: tenant.workspaceId, branchIds: [branchB] }])]);
      expect(branchEscalation.rows[0]!.id).toBeNull();
      const adminScope = await client.query<{ id: string | null }>("SELECT public.soho_admin_create_scope_assignment($1,$2,'ID-012 admin own scope','',$3::jsonb,'id012-admin-own') AS id", [tenant.organisationId, adminId, JSON.stringify([{ workspaceId: tenant.workspaceId, branchIds: [branchA] }])]);
      expect(adminScope.rows[0]!.id).toBeTruthy();
      const adminPromotion = await client.query<{ allowed: boolean }>("SELECT public.soho_admin_apply_scope_assignment($1,$2,$3,$4,'admin','id012-admin-promotion') AS allowed", [tenant.organisationId, adminId, targetId, adminScope.rows[0]!.id]);
      expect(adminPromotion.rows[0]!.allowed).toBe(false);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }, 90000);
});
