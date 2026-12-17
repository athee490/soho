import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { z } from "zod";
import { findMembership, loadEffectivePermissions, pool } from "./db.js";
import { assertScope, type AuthMembership, type RequestedScope } from "./authz.js";
import { decryptTotpSecret, encryptTotpSecret, isMfaRequiredRole, verifyTotp } from "./mfa.js";
import { DUMMY_ARGON2ID_HASH, hashPassword, needsPasswordHashUpgrade, verifyPassword } from "./password.js";
import { closeRealtimeConnectionsForApiToken, closeRealtimeConnectionsForSession } from "./realtime-connections.js";

export const ACCESS_COOKIE_NAME = "soho_access";
export const REFRESH_COOKIE_NAME = "soho_refresh";
export const DEVICE_COOKIE_NAME = "soho_device";
export const CSRF_COOKIE_NAME = "soho_csrf";
const LEGACY_COOKIE_NAME = "soho_session";
const JWT_ISSUER = "soho-one";
const JWT_AUDIENCE = "soho-one-web";
const ACCESS_TOKEN_SECONDS = 5 * 60;
const ABSOLUTE_SESSION_MS = 12 * 60 * 60 * 1000;
const secret = () => {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw Object.assign(new Error("JWT_SECRET must contain at least 32 characters."), { statusCode: 500, code: "MISCONFIGURED_SECRET" });
  return value;
};
const loginSchema = z.object({ email: z.string().trim().email().max(320), password: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/).optional() }).refine(input => !(input.otp && input.recoveryCode), "Use either an authenticator code or an offline recovery code.");
const uuidSchema = z.string().uuid();

type SessionTokens = {
  user: { id: string; email: string; name: string };
  mfaEnabled: boolean;
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  sessionId: string;
  newDevice: boolean;
  expiresAt: Date;
  accessExpiresAt: Date;
};

type ResolvedCredential = { userId: string; email: string; name: string; mfaEnabled: boolean; sessionId?: string; apiTokenId?: string };
const apiTokenPattern = /^soho_pat_([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;

export async function writeSecurityAudit(userId: string | null, action: string, requestId?: string, organisationId?: string): Promise<void> {
  await pool.query("SELECT public.soho_write_security_audit($1,$2,$3,$4)", [userId, organisationId ?? null, action, requestId ?? null]);
}

async function logLoginAttempt(email: string, userId: string | null, organisationId: string | undefined, eventType: "login_success" | "login_failure", context?: { sourceIp?: string; userAgent?: string; requestId?: string }): Promise<void> {
  await pool.query("SELECT public.soho_log_login_attempt($1,$2,$3,$4,$5::inet,$6,$7)", [userId, organisationId ?? null, eventType, digestRefreshSecret(email.trim().toLowerCase()), context?.sourceIp ?? null, context?.userAgent ?? null, context?.requestId ?? null]);
}

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; jti: string; sessionId: string | null; email: string; name: string; mfaEnabled: boolean; authMethod: "session" | "api_token"; apiTokenId?: string };
      tenant?: { membership: AuthMembership; scope: RequestedScope };
      deployment?: { hostname: string; organisationId: string; isPrimary: boolean };
      requestId?: string;
    }
  }
}

function tokenFromRequest(request: Request): string | undefined {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7);
  return request.cookies?.[ACCESS_COOKIE_NAME];
}

function digestRefreshSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function refreshParts(value: string | undefined): { sessionId: string; refreshSecret: string } | undefined {
  if (!value) return undefined;
  const separator = value.indexOf(".");
  if (separator < 1 || value.indexOf(".", separator + 1) !== -1) return undefined;
  const sessionId = value.slice(0, separator);
  const refreshSecret = value.slice(separator + 1);
  if (!uuidSchema.safeParse(sessionId).success || !/^[A-Za-z0-9_-]{40,60}$/.test(refreshSecret)) return undefined;
  return { sessionId, refreshSecret };
}

function createAccessToken(userId: string, sessionId: string, accessJti: string): string {
  return jwt.sign({ sid: sessionId }, secret(), {
    subject: userId,
    jwtid: accessJti,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    algorithm: "HS256",
    expiresIn: ACCESS_TOKEN_SECONDS,
  });
}

function cleanDeviceLabel(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200) || "Browser";
}

export async function authenticate(request: Request, _response: Response, next: NextFunction): Promise<void> {
  try {
    const token = tokenFromRequest(request);
    if (!token) throw Object.assign(new Error("Authentication required."), { statusCode: 401, code: "UNAUTHENTICATED" });
    if (token.startsWith("soho_pat_")) {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) throw Object.assign(new Error("Personal API tokens are read-only; sign in with a session for changes."), { statusCode: 403, code: "API_TOKEN_READ_ONLY" });
      const identity = await resolveRealtimeCredential(token);
      if (!identity?.apiTokenId) throw Object.assign(new Error("API token is invalid, expired, or revoked."), { statusCode: 401, code: "INVALID_API_TOKEN" });
      request.auth = { userId: identity.userId, jti: "", sessionId: null, email: identity.email, name: identity.name, mfaEnabled: identity.mfaEnabled, authMethod: "api_token", apiTokenId: identity.apiTokenId };
      next(); return;
    }
    const payload = jwt.verify(token, secret(), { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, algorithms: ["HS256"] }) as JwtPayload;
    if (typeof payload.sub !== "string" || typeof payload.jti !== "string" || typeof payload.sid !== "string" || !uuidSchema.safeParse(payload.sid).success) {
      throw Object.assign(new Error("Invalid session token."), { statusCode: 401, code: "INVALID_SESSION" });
    }
    const session = await pool.query<{ email: string; name: string; active: boolean; mfa_enabled: boolean }>("SELECT * FROM soho_session_user($1,$2)", [payload.jti, payload.sub]);
    const row = session.rows[0];
    if (!row?.active) throw Object.assign(new Error("Session expired or revoked."), { statusCode: 401, code: "SESSION_REVOKED" });
    request.auth = { userId: payload.sub, jti: payload.jti, sessionId: payload.sid, email: row.email, name: row.name, mfaEnabled: row.mfa_enabled, authMethod: "session" };
    next();
  } catch (error) { next(error); }
}

export async function resolveRealtimeCredential(token: string): Promise<(ResolvedCredential & { sessionId?: string; apiTokenId?: string }) | undefined> {
  const apiToken = apiTokenPattern.exec(token);
  const tokenId = apiToken?.[1]; const tokenSecret = apiToken?.[2];
  if (tokenId && tokenSecret && uuidSchema.safeParse(tokenId).success) {
    const result = await pool.query<{ user_id: string; email: string; name: string; mfa_enabled: boolean }>("SELECT * FROM public.soho_auth_api_token($1,$2)", [tokenId, digestRefreshSecret(tokenSecret)]);
    const row = result.rows[0];
    return row ? { userId: row.user_id, email: row.email, name: row.name, mfaEnabled: row.mfa_enabled, apiTokenId: tokenId } : undefined;
  }
  try {
    const payload = jwt.verify(token, secret(), { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, algorithms: ["HS256"] }) as JwtPayload;
    if (typeof payload.sub !== "string" || typeof payload.jti !== "string" || typeof payload.sid !== "string" || !uuidSchema.safeParse(payload.sid).success) return undefined;
    const result = await pool.query<{ email: string; name: string; active: boolean; mfa_enabled: boolean }>("SELECT * FROM public.soho_session_user($1,$2)", [payload.jti, payload.sub]);
    const row = result.rows[0];
    return row?.active ? { userId: payload.sub, email: row.email, name: row.name, mfaEnabled: row.mfa_enabled, sessionId: payload.sid } : undefined;
  } catch { return undefined; }
}

export async function requireTenant(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    if (!request.auth) throw Object.assign(new Error("Authentication required."), { statusCode: 401, code: "UNAUTHENTICATED" });
    const organisationId = uuidSchema.parse(request.header("x-organisation-id"));
    const workspaceId = uuidSchema.parse(request.header("x-workspace-id"));
    if (request.deployment && request.deployment.organisationId !== organisationId) throw Object.assign(new Error("This organisation is not available on the current deployment host."), { statusCode: 403, code: "HOST_SCOPE_MISMATCH" });
    const rawBranchId = request.header("x-branch-id");
    const branchId = rawBranchId ? uuidSchema.parse(rawBranchId) : undefined;
    let membership = await findMembership(request.auth.userId, organisationId, workspaceId);
    if (!membership) throw Object.assign(new Error("Active organisation membership was not found."), { statusCode: 403, code: "FORBIDDEN_SCOPE" });
    if (isMfaRequiredRole(membership.role) && !request.auth.mfaEnabled) throw Object.assign(new Error("Set up an authenticator and save your offline MFA recovery codes before accessing this privileged workspace."), { statusCode: 403, code: "MFA_ENROLLMENT_REQUIRED" });
    const scope = { organisationId, workspaceId, ...(branchId ? { branchId } : {}) };
    if (branchId && !membership.branchIds.includes(branchId)) {
      response.status(403).json({ error: { code: "FORBIDDEN_BRANCH", message: "Branch access denied.", requestId: request.requestId } });
      return;
    }
    assertScope(membership, scope);
    membership = { ...membership, permissions: await loadEffectivePermissions(request.auth.userId, organisationId, workspaceId, branchId) };
    request.tenant = { membership, scope };
    next();
  } catch (error) { next(error); }
}

export async function login(input: unknown, deploymentOrganisationId?: string, deviceLabel = "Browser", context?: { sourceIp?: string; userAgent?: string; requestId?: string; deviceKey?: string }): Promise<SessionTokens> {
  const credentials = loginSchema.parse(input);
  const result = await pool.query<{ id: string; email: string; name: string; password_hash: string; active: boolean; mfa_enabled: boolean; mfa_secret: string | null; mfa_secret_ciphertext: string | null }>("SELECT * FROM soho_login_user($1)", [credentials.email.trim().toLowerCase()]);
  const user = result.rows[0];
  const passwordOk = await verifyPassword(credentials.password, user?.password_hash ?? DUMMY_ARGON2ID_HASH);
  if (!user?.active || !passwordOk) {
    await logLoginAttempt(credentials.email, user?.id ?? null, deploymentOrganisationId, "login_failure", context);
    throw Object.assign(new Error("Email or password is incorrect."), { statusCode: 401, code: "INVALID_CREDENTIALS" });
  }
  if (user.mfa_enabled) {
    const encryptedSecret = user.mfa_secret_ciphertext ? decryptTotpSecret(user.mfa_secret_ciphertext) : user.mfa_secret;
    let mfaVerified = Boolean(credentials.otp && encryptedSecret && verifyTotp(encryptedSecret, credentials.otp));
    if (!mfaVerified && credentials.recoveryCode) {
      const codeHash = createHash("sha256").update(credentials.recoveryCode, "utf8").digest("hex");
      const consumed = await pool.query<{ soho_consume_mfa_recovery_code: boolean }>("SELECT public.soho_consume_mfa_recovery_code($1,$2)", [user.id, codeHash]);
      mfaVerified = Boolean(consumed.rows[0]?.soho_consume_mfa_recovery_code);
      if (mfaVerified) await pool.query("SELECT public.soho_log_mfa_event($1,'mfa_recovery_code_used',$2::inet,$3,$4)", [user.id, context?.sourceIp ?? null, context?.userAgent ?? null, context?.requestId ?? null]);
    }
    if (!mfaVerified) {
      await logLoginAttempt(credentials.email, user.id, deploymentOrganisationId, "login_failure", context);
      throw Object.assign(new Error("A valid authenticator or unused offline recovery code is required."), { statusCode: 401, code: "MFA_REQUIRED" });
    }
    if (user.mfa_secret && !user.mfa_secret_ciphertext && encryptedSecret) await pool.query("SELECT public.soho_upgrade_legacy_mfa_secret($1,$2,$3)", [user.id, user.mfa_secret, encryptTotpSecret(user.mfa_secret)]);
  }
  if (deploymentOrganisationId) {
    const membership = await pool.query("SELECT 1 FROM soho_list_memberships($1) WHERE organisation_id=$2", [user.id, deploymentOrganisationId]);
    if (!membership.rowCount) {
      await logLoginAttempt(credentials.email, user.id, deploymentOrganisationId, "login_failure", context);
      throw Object.assign(new Error("Email or password is incorrect."), { statusCode: 401, code: "INVALID_CREDENTIALS" });
    }
  }
  if (needsPasswordHashUpgrade(user.password_hash)) {
    const upgradedHash = await hashPassword(credentials.password);
    await pool.query("SELECT soho_upgrade_password_hash($1,$2,$3)", [user.id, user.password_hash, upgradedHash]);
  }

  const accessJti = randomUUID();
  const refreshSecret = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ABSOLUTE_SESSION_MS);
  const deviceKeyHash = context?.deviceKey ? createHash("sha256").update(`${user.id}\0${context.deviceKey}`).digest("hex") : null;
  const session = await pool.query<{ session_id: string }>("SELECT soho_create_session($1,$2,$3,$4,$5,$6,$7::inet,$8,$9) AS session_id", [user.id, accessJti, expiresAt, digestRefreshSecret(refreshSecret), cleanDeviceLabel(deviceLabel), context?.userAgent ?? deviceLabel, context?.sourceIp ?? null, context?.requestId ?? null, deviceKeyHash]);
  const sessionId = session.rows[0]?.session_id;
  if (!sessionId) throw new Error("The database did not create an authentication session.");
  await logLoginAttempt(credentials.email, user.id, deploymentOrganisationId, "login_success", context);
  const isNewDevice = context?.requestId
    ? Boolean((await pool.query<{ is_new_device: boolean }>("SELECT public.soho_login_is_new_device($1,$2) AS is_new_device", [user.id, context.requestId])).rows[0]?.is_new_device)
    : false;
  if (isNewDevice) await writeSecurityAudit(user.id, "new_device_login", context?.requestId, deploymentOrganisationId);
  const accessExpiresAt = new Date(Date.now() + ACCESS_TOKEN_SECONDS * 1000);
  return {
    user: { id: user.id, email: user.email, name: user.name },
    mfaEnabled: user.mfa_enabled,
    accessToken: createAccessToken(user.id, sessionId, accessJti),
    refreshToken: `${sessionId}.${refreshSecret}`,
    csrfToken: randomBytes(32).toString("base64url"),
    sessionId,
    newDevice: isNewDevice,
    expiresAt,
    accessExpiresAt,
  };
}

export async function verifyAccountPassword(userId: string, email: string, password: string, otp?: string): Promise<string | undefined> {
  return verifyAccountPasswordWithRecovery(userId, email, password, otp);
}

export async function verifyAccountPasswordWithRecovery(userId: string, email: string, password: string, otp?: string, recoveryCode?: string): Promise<string | undefined> {
  const result = await pool.query<{ id: string; password_hash: string; active: boolean; mfa_enabled: boolean; mfa_secret: string | null; mfa_secret_ciphertext: string | null }>(
    "SELECT id,password_hash,active,mfa_enabled,mfa_secret,mfa_secret_ciphertext FROM soho_login_user($1)", [email.trim().toLowerCase()],
  );
  const user = result.rows[0];
  if (!user || user.id !== userId || !user.active || !await verifyPassword(password, user.password_hash)) return undefined;
  const secret = user.mfa_secret_ciphertext ? decryptTotpSecret(user.mfa_secret_ciphertext) : user.mfa_secret;
  let factorVerified = Boolean(otp && secret && verifyTotp(secret, otp));
  if (user.mfa_enabled && !factorVerified && recoveryCode) {
    const codeHash = createHash("sha256").update(recoveryCode, "utf8").digest("hex");
    const consumed = await pool.query<{ soho_consume_mfa_recovery_code: boolean }>("SELECT public.soho_consume_mfa_recovery_code($1,$2)", [user.id, codeHash]);
    factorVerified = Boolean(consumed.rows[0]?.soho_consume_mfa_recovery_code);
    if (factorVerified) await pool.query("SELECT public.soho_log_mfa_event($1,'mfa_recovery_code_used',NULL,NULL,NULL)", [user.id]);
  }
  if (user.mfa_enabled && !factorVerified) return undefined;
  if (user.mfa_enabled && user.mfa_secret && !user.mfa_secret_ciphertext && secret) await pool.query("SELECT public.soho_upgrade_legacy_mfa_secret($1,$2,$3)", [user.id, user.mfa_secret, encryptTotpSecret(user.mfa_secret)]);
  return user.password_hash;
}

export async function refreshSession(refreshToken: string | undefined): Promise<SessionTokens> {
  const parts = refreshParts(refreshToken);
  if (!parts) throw Object.assign(new Error("The refresh session is invalid or expired."), { statusCode: 401, code: "INVALID_REFRESH_TOKEN" });
  const nextRefreshSecret = randomBytes(32).toString("base64url");
  const nextAccessJti = randomUUID();
  const result = await pool.query<{ status: string; user_id: string | null; email: string | null; name: string | null; expires_at: Date | null }>(
    "SELECT * FROM soho_refresh_session($1,$2,$3,$4)",
    [parts.sessionId, digestRefreshSecret(parts.refreshSecret), digestRefreshSecret(nextRefreshSecret), nextAccessJti],
  );
  const row = result.rows[0];
  if (row?.status === "reused") throw Object.assign(new Error("A previously used refresh token was replayed. This session has been revoked."), { statusCode: 401, code: "REFRESH_TOKEN_REUSED" });
  if (row?.status !== "rotated" || !row.user_id || !row.email || !row.name || !row.expires_at) {
    throw Object.assign(new Error("The refresh session is invalid or expired."), { statusCode: 401, code: "SESSION_EXPIRED" });
  }
  const expiresAt = new Date(row.expires_at);
  const security = await pool.query<{ mfa_enabled: boolean }>("SELECT mfa_enabled FROM soho_login_user($1)", [row.email]);
  const accessExpiresAt = new Date(Date.now() + ACCESS_TOKEN_SECONDS * 1000);
  return {
    user: { id: row.user_id, email: row.email, name: row.name },
    mfaEnabled: Boolean(security.rows[0]?.mfa_enabled),
    accessToken: createAccessToken(row.user_id, parts.sessionId, nextAccessJti),
    refreshToken: `${parts.sessionId}.${nextRefreshSecret}`,
    csrfToken: randomBytes(32).toString("base64url"),
    sessionId: parts.sessionId,
    newDevice: false,
    expiresAt,
    accessExpiresAt,
  };
}

function cookieOptions(path: string, httpOnly: boolean, expires: Date) {
  return { httpOnly, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path, expires };
}

export function setSessionCookies(response: Response, session: SessionTokens): void {
  response.cookie(ACCESS_COOKIE_NAME, session.accessToken, cookieOptions("/", true, session.accessExpiresAt));
  response.cookie(REFRESH_COOKIE_NAME, session.refreshToken, cookieOptions("/api/v1/auth", true, session.expiresAt));
  response.cookie(CSRF_COOKIE_NAME, session.csrfToken, cookieOptions("/", false, session.expiresAt));
  response.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" });
}

export function clearSessionCookies(response: Response): void {
  response.clearCookie(ACCESS_COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" });
  response.clearCookie(REFRESH_COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/api/v1/auth" });
  response.clearCookie(CSRF_COOKIE_NAME, { httpOnly: false, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" });
  response.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" });
}

export async function revokeCurrentSession(request: Request, response: Response): Promise<void> {
  if (request.auth?.sessionId) {
    await pool.query("SELECT soho_revoke_session($1,$2)", [request.auth.sessionId, request.auth.userId]);
    await writeSecurityAudit(request.auth.userId, "session_revoked", request.requestId);
    closeRealtimeConnectionsForSession(request.auth.sessionId);
  }
  clearSessionCookies(response);
}

export async function revokeAllSessions(userId: string, requestId?: string): Promise<number> {
  const active = await pool.query<{ session_id: string }>("SELECT session_id FROM public.soho_list_sessions($1) WHERE active", [userId]);
  const result = await pool.query<{ soho_revoke_all_sessions: number }>("SELECT soho_revoke_all_sessions($1)", [userId]);
  for (const row of active.rows) closeRealtimeConnectionsForSession(row.session_id);
  const revoked = Number(result.rows[0]?.soho_revoke_all_sessions ?? 0);
  if (revoked > 0) await writeSecurityAudit(userId, "sessions_revoked", requestId);
  return revoked;
}

export async function listSessions(userId: string): Promise<Array<{ sessionId: string; deviceLabel: string; userAgent: string | null; ipCoarse: string | null; createdAt: Date; lastSeenAt: Date; expiresAt: Date; idleExpiresAt: Date; revokedAt: Date | null; active: boolean }>> {
  const result = await pool.query<{ session_id: string; device_label: string; user_agent: string | null; ip_coarse: string | null; created_at: Date; last_seen_at: Date; expires_at: Date; idle_expires_at: Date; revoked_at: Date | null; active: boolean }>("SELECT * FROM soho_list_sessions($1)", [userId]);
  return result.rows.map(row => ({ sessionId: row.session_id, deviceLabel: row.device_label, userAgent: row.user_agent, ipCoarse: row.ip_coarse, createdAt: row.created_at, lastSeenAt: row.last_seen_at, expiresAt: row.expires_at, idleExpiresAt: row.idle_expires_at, revokedAt: row.revoked_at, active: row.active }));
}

export async function revokeSession(userId: string, sessionId: string, requestId?: string): Promise<void> {
  const active = await pool.query("SELECT 1 FROM public.soho_list_sessions($1) WHERE session_id=$2 AND active", [userId, sessionId]);
  await pool.query("SELECT soho_revoke_session($1,$2)", [sessionId, userId]);
  if (active.rowCount) await writeSecurityAudit(userId, "session_revoked", requestId);
  closeRealtimeConnectionsForSession(sessionId);
}

export async function listSecurityEvents(userId: string) {
  const result = await pool.query<{ event_id: string; event_type: string; occurred_at: Date; user_agent: string | null; ip_coarse: string | null }>("SELECT * FROM public.soho_list_security_events($1)", [userId]);
  return result.rows.map(row => ({ id: row.event_id, eventType: row.event_type, occurredAt: row.occurred_at, userAgent: row.user_agent, ipCoarse: row.ip_coarse }));
}

export async function listApiTokens(userId: string) {
  const result = await pool.query<{ id: string; name: string; token_prefix: string; created_at: Date; expires_at: Date; last_used_at: Date | null; active: boolean }>("SELECT * FROM public.soho_list_api_tokens($1)", [userId]);
  return result.rows.map(row => ({ id: row.id, name: row.name, tokenPrefix: row.token_prefix, createdAt: row.created_at, expiresAt: row.expires_at, lastUsedAt: row.last_used_at, active: row.active }));
}

export async function createApiToken(userId: string, tokenId: string, name: string, tokenHash: string, tokenPrefix: string, expiresAt: Date, requestId?: string) {
  const result = await pool.query<{ id: string; name: string; token_prefix: string; created_at: Date; expires_at: Date }>("SELECT * FROM public.soho_create_api_token($1,$2,$3,$4,$5,$6)", [tokenId, userId, name, tokenHash, tokenPrefix, expiresAt]);
  const row = result.rows[0];
  if (row) await writeSecurityAudit(userId, "api_token_created", requestId);
  return row ? { id: row.id, name: row.name, tokenPrefix: row.token_prefix, createdAt: row.created_at, expiresAt: row.expires_at, lastUsedAt: null } : undefined;
}

export async function revokeApiToken(userId: string, tokenId: string, requestId?: string): Promise<boolean> {
  const result = await pool.query<{ soho_revoke_api_token: boolean }>("SELECT public.soho_revoke_api_token($1,$2)", [userId, tokenId]);
  closeRealtimeConnectionsForApiToken(tokenId);
  const revoked = Boolean(result.rows[0]?.soho_revoke_api_token);
  if (revoked) await writeSecurityAudit(userId, "api_token_revoked", requestId);
  return revoked;
}

function sameSecret(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function enforceCsrf(request: Request, _response: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) { next(); return; }
  const hasCookieSession = Boolean(request.cookies?.[ACCESS_COOKIE_NAME] || request.cookies?.[REFRESH_COOKIE_NAME]);
  if (!hasCookieSession) { next(); return; }
  if (!sameSecret(request.cookies?.[CSRF_COOKIE_NAME], request.header("x-csrf-token"))) {
    next(Object.assign(new Error("A valid CSRF token is required for cookie-authenticated requests."), { statusCode: 403, code: "CSRF_INVALID" }));
    return;
  }
  next();
}

export function enforceTrustedOrigin(request: Request, _response: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) { next(); return; }
  const origin = request.header("origin");
  if (!origin) { next(); return; }
  const allowed = new Set((process.env.APP_ORIGINS ?? "http://localhost:5173,http://localhost:3000").split(",").map(value => value.trim()).filter(Boolean));
  if (!allowed.has(origin)) { next(Object.assign(new Error("Request origin is not allowed."), { statusCode: 403, code: "UNTRUSTED_ORIGIN" })); return; }
  next();
}

export function requireAuth(request: Request): NonNullable<Request["auth"]> {
  if (!request.auth) throw Object.assign(new Error("Authentication required."), { statusCode: 401, code: "UNAUTHENTICATED" });
  return request.auth;
}
