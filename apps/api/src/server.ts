import "dotenv/config";
import crypto from "node:crypto";
import { createServer } from "node:http";
import { resolveTxt } from "node:dns/promises";
import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { z } from "zod";
import { allowsTenantPermission, assertTenantPermission, type ModuleKey } from "./authz.js";
import { ACCESS_COOKIE_NAME, DEVICE_COOKIE_NAME, REFRESH_COOKIE_NAME, authenticate, clearSessionCookies, createApiToken, enforceCsrf, enforceTrustedOrigin, listApiTokens, listSecurityEvents, listSessions, login, refreshSession, requireAuth, requireTenant, revokeAllSessions, revokeApiToken, revokeCurrentSession, revokeSession, setSessionCookies, verifyAccountPassword, verifyAccountPasswordWithRecovery, writeSecurityAudit } from "./auth.js";
import { healthQuery, pool, withTenant } from "./db.js";
import { calculateInvoiceTotals, canTransitionInvoice, formatMinorUnits, parseMoneyToMinor } from "@soho/contracts/business";
import { ensureTransferAvailable, validateCreateRecord, validateStockTransfer } from "./record-rules.js";
import { createFixedWindowLimiter, createProgressiveDelay } from "./rate-limit.js";
import { validateUpdateRecord } from "./update-rules.js";
import { businessRecordVisibilityParameters, businessRecordVisibilityPredicate, maskSensitiveData } from "./record-policy.js";
import { makeCursor, pageSizeSchema, parseCursor } from "./pagination.js";
import { probeCapabilities, systemHealth } from "./health.js";
import { getObject, putObject } from "./storage.js";
import { canonicalHostname, issueDomainVerificationChallenge, resolveDeploymentIdentity, scopeMembershipsToDeployment, verifyAndRecordDomainTxtChallenge } from "./deployment-domain.js";
import { assertPasswordPolicy, hashPassword } from "./password.js";
import { encryptTotpSecret, generateTotpSecret, isMfaRequiredRole, mfaPolicyRoles, verifyTotp } from "./mfa.js";
import { registerMemberAdminRoutes } from "./member-admin.js";
import { attachRealtimeGateway } from "./realtime.js";
import { closeAllRealtimeConnections, closeRealtimeConnectionsForUser } from "./realtime-connections.js";
import { assertLocalAuthProvider } from "./auth-provider.js";

assertLocalAuthProvider();
const app = express();
const port = Number(process.env.PORT ?? 8080);
const primaryHostname = process.env.SOHO_PUBLIC_HOSTNAME ? canonicalHostname(process.env.SOHO_PUBLIC_HOSTNAME) : undefined;
if (process.env.NODE_ENV === "production" && !primaryHostname) throw new Error("SOHO_PUBLIC_HOSTNAME must be configured in production.");
const modules = new Set<ModuleKey>(["home", "books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "reports", "calendar", "files", "settings"]);
const allowedEntities: Record<string, readonly string[]> = { books: ["party", "item", "invoice", "estimate", "bill", "expense", "payment", "journal"], crm: ["lead", "contact", "account", "deal", "activity"], people: ["employee", "department", "attendance", "leaveRequest", "payrollLite"], inventory: ["item", "warehouse", "purchaseOrder", "stockMovement", "stockAdjustment", "stockTransfer"], desk: ["ticket", "comment"], projects: ["project", "milestone", "task", "timeEntry"], cliq: ["channel", "message"], mail: ["mailMessage", "attachment"], files: ["file"] };
const recordSchema = z.object({ module: z.enum(["books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "files"]), entity: z.string().min(1).max(80), recordKey: z.string().max(160).optional(), branchId: z.string().uuid().nullable().optional(), data: z.record(z.unknown()), expectedVersion: z.number().int().positive().optional() });
const searchSchema = z.string().trim().min(2).max(120);
const auditSearchSchema = z.object({ q: z.string().trim().min(1).max(120).optional(), action: z.string().trim().min(1).max(64).optional(), module: z.string().trim().min(1).max(64).optional(), entity: z.string().trim().min(1).max(80).optional() });
const settingsSchema = z.record(z.unknown()).refine(value => Object.keys(value).length <= 100, "Too many settings fields.");

app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
app.use((request, response, next) => { request.requestId = crypto.randomUUID(); response.setHeader("X-Request-Id", request.requestId); next(); });
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'", "data:"], imgSrc: ["'self'", "data:", "blob:"], scriptSrc: ["'self'"], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"] } }, crossOriginEmbedderPolicy: false }));
const allowedOrigins = (process.env.APP_ORIGINS ?? "http://localhost:5173,http://localhost:3000").split(",").map(value => value.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => { if (!origin || allowedOrigins.includes(origin)) callback(null, true); else callback(new Error("Origin not permitted by CORS.")); }, credentials: true, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "X-Organisation-Id", "X-Workspace-Id", "X-Branch-Id", "If-Match", "X-Request-Id"] }));
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT ?? "1mb", strict: true }));
app.use("/api/v1/files/upload", express.raw({ type: "application/octet-stream", limit: process.env.FILE_UPLOAD_LIMIT ?? "25mb" }));
app.use(cookieParser());
app.use(enforceTrustedOrigin);
app.use(enforceCsrf);
app.use((request, _response, next) => {
  if (!primaryHostname || isHealthProbe(request.path)) { next(); return; }
  void resolveDeploymentIdentity(request.headers.host, primaryHostname, async (hostname, primary) => {
    const result = await pool.query<{ organisation_id: string; is_primary: boolean; verified_at: Date | null }>("SELECT * FROM soho_resolve_deployment_domain($1,$2)", [hostname, primary]);
    const row = result.rows[0];
    return row ? { organisationId: row.organisation_id, isPrimary: row.is_primary, verifiedAt: row.verified_at } : undefined;
  }).then(identity => {
    if (!identity) { next(Object.assign(new Error("This host is not registered or its domain verification is incomplete."), { statusCode: 421, code: "UNKNOWN_HOST" })); return; }
    request.deployment = identity;
    next();
  }).catch(error => {
    if (error instanceof Error && (/Host header|deployment hostname/i).test(error.message)) next(Object.assign(error, { statusCode: 400, code: "INVALID_HOST" }));
    else next(error);
  });
});

const healthHandler = (_request: Request, response: Response) => response.json({ status: "ok", service: "soho-one-api", time: new Date().toISOString() });
const readinessHandler = async (_request: Request, response: Response) => { try { const db = await healthQuery(); response.json({ status: "ready", database: "ok", time: db.now }); } catch { response.status(503).json({ status: "not_ready", database: "unavailable" }); } };
app.get(["/health", "/api/health", "/api/v1/health"], healthHandler);
app.get(["/ready", "/api/ready", "/api/v1/ready"], readinessHandler);
app.get(["/health/live", "/api/v1/health/live"], healthHandler);
app.get(["/health/ready", "/api/v1/health/ready"], readinessHandler);
app.get(["/health/capabilities", "/api/v1/health/capabilities"], async (_request, response, next) => { try { response.json({ status: "ok", capabilities: await probeCapabilities() }); } catch (error) { next(error); } });
app.get("/api/v1/admin/system/health", authenticate, requireTenant, async (request, response, next) => { try { const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "settings:read"); response.json({ data: await systemHealth() }); } catch (error) { next(error); } });
registerMemberAdminRoutes(app);

const loginLimiter = createFixedWindowLimiter(Number(process.env.LOGIN_MAX_ATTEMPTS ?? 8), Number(process.env.LOGIN_WINDOW_MS ?? 900_000));
const recoverySourceLimiter = createFixedWindowLimiter(10, 900_000);
const recoveryAccountLimiter = createFixedWindowLimiter(5, 900_000, Date.now, request => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "invalid-email";
  return crypto.createHash("sha256").update(email).digest("hex");
});
const recoveryProgressiveDelay = createProgressiveDelay(100, 1_600, 900_000, request => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "invalid-email";
  return `${request.ip || request.socket.remoteAddress || "unknown"}:${crypto.createHash("sha256").update(email).digest("hex")}`;
});
const invitationClaimLimiter = createFixedWindowLimiter(8, 900_000, Date.now, request => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "invalid-email";
  return `${request.ip || request.socket.remoteAddress || "unknown"}:${crypto.createHash("sha256").update(email).digest("hex")}`;
});
const loginAccountLimiter = createFixedWindowLimiter(Number(process.env.MFA_MAX_ATTEMPTS ?? 5), Number(process.env.MFA_WINDOW_MS ?? 900_000), Date.now, request => crypto.createHash("sha256").update(String(request.body?.email ?? "").trim().toLowerCase()).digest("hex"));
const mfaVerificationLimiter = createFixedWindowLimiter(Number(process.env.MFA_MAX_ATTEMPTS ?? 5), Number(process.env.MFA_WINDOW_MS ?? 900_000), Date.now, request => `${request.auth?.userId ?? "unknown"}:${request.ip || request.socket.remoteAddress || "unknown"}`);
app.post("/api/v1/auth/login", loginLimiter, loginAccountLimiter, async (request, response, next) => { try { const userAgent = request.get("user-agent"); const existingDeviceKey = request.cookies?.[DEVICE_COOKIE_NAME]; const deviceKey = typeof existingDeviceKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(existingDeviceKey) ? existingDeviceKey : crypto.randomBytes(32).toString("base64url"); const result = await login(request.body, request.deployment?.organisationId, userAgent ?? "Browser", { ...(request.ip ? { sourceIp: request.ip } : {}), ...(userAgent ? { userAgent } : {}), ...(request.requestId ? { requestId: request.requestId } : {}), deviceKey }); const memberships = await pool.query(`SELECT organisation_id AS "organisationId", organisation_name AS "organisationName", workspace_id AS "workspaceId", workspace_name AS "workspaceName", role, branch_ids AS "branchIds" FROM soho_list_memberships($1)`, [result.user.id]); const scopedMemberships = scopeMembershipsToDeployment(memberships.rows, request.deployment?.organisationId); const mfaRequired = scopedMemberships.some((membership: { role: string }) => isMfaRequiredRole(membership.role)); response.cookie(DEVICE_COOKIE_NAME, deviceKey, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 90 * 24 * 60 * 60 * 1000 }); setSessionCookies(response, result); response.json({ user: result.user, memberships: scopedMemberships, mfaEnabled: result.mfaEnabled, mfaRequired, mfaRequiredRoles: mfaPolicyRoles(), expiresAt: result.expiresAt.toISOString(), securityNotice: result.newDevice ? "A sign-in from a new browser was detected. Review Devices & sessions if this was not you." : null }); } catch (error) { next(error); } });
app.post("/api/v1/auth/recovery/complete", recoverySourceLimiter, recoveryAccountLimiter, recoveryProgressiveDelay, async (request, response, next) => {
  response.setHeader("Cache-Control", "no-store, private");
  try {
    const input = z.object({ email: z.string().email().max(320), recoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/), newPassword: z.string().min(14).max(256) }).parse(request.body);
    assertPasswordPolicy(input.newPassword);
    const email = input.email.trim().toLowerCase();
    const codeHash = crypto.createHash("sha256").update(input.recoveryCode, "utf8").digest("hex");
    const emailDigest = crypto.createHash("sha256").update(email, "utf8").digest("hex");
    const passwordHash = await hashPassword(input.newPassword);
    const target = await pool.query<{ id: string }>("SELECT id FROM public.soho_login_user($1)", [email]);
    const recovered = await pool.query<{ soho_recover_account: boolean }>("SELECT public.soho_recover_account($1,$2,$3,$4,$5,$6::inet,$7)", [email, codeHash, passwordHash, emailDigest, request.requestId ?? null, request.ip ?? null, request.get("user-agent") ?? null]);
    await writeSecurityAudit(target.rows[0]?.id ?? null, recovered.rows[0]?.soho_recover_account ? "password_recovered" : "password_recovery_failed", request.requestId, request.deployment?.organisationId);
    response.status(202).json({ success: true, message: "If the offline recovery details were valid, the password was changed. You can sign in or contact the server administrator." });
  } catch (error) { next(error); }
});
app.post("/api/v1/auth/password/change", authenticate, mfaVerificationLimiter, async (request, response, next) => {
  try {
    const user = requireAuth(request);
    const input = z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(14).max(256), otp: z.string().regex(/^\d{6}$/).optional() }).parse(request.body);
    assertPasswordPolicy(input.newPassword);
    if (input.currentPassword === input.newPassword) throw Object.assign(new Error("Choose a password different from the current one."), { statusCode: 400, code: "PASSWORD_UNCHANGED" });
    const expectedHash = await verifyAccountPassword(user.userId, user.email, input.currentPassword, input.otp);
    if (!expectedHash) throw Object.assign(new Error("Current password or authenticator code is incorrect."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" });
    const nextHash = await hashPassword(input.newPassword);
    const result = await pool.query<{ soho_change_account_password: boolean }>("SELECT public.soho_change_account_password($1,$2,$3,$4,$5::inet,$6)", [user.userId, expectedHash, nextHash, request.requestId ?? null, request.ip ?? null, request.get("user-agent") ?? null]);
    if (!result.rows[0]?.soho_change_account_password) throw Object.assign(new Error("The password changed concurrently; sign in again and retry."), { statusCode: 409, code: "PASSWORD_CHANGED_CONCURRENTLY" });
    await writeSecurityAudit(user.userId, "password_changed", request.requestId);
    closeRealtimeConnectionsForUser(user.userId);
    clearSessionCookies(response);
    response.json({ success: true, message: "Password changed. All active sessions were revoked; sign in again." });
  } catch (error) { next(error); }
});
app.post("/api/v1/auth/recovery-codes", authenticate, mfaVerificationLimiter, async (request, response, next) => {
  response.setHeader("Cache-Control", "no-store, private");
  try {
    const user = requireAuth(request);
    const input = z.object({ currentPassword: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional() }).parse(request.body);
    const expectedHash = await verifyAccountPassword(user.userId, user.email, input.currentPassword, input.otp);
    if (!expectedHash) throw Object.assign(new Error("Current password or authenticator code is incorrect."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" });
    const codes = Array.from({ length: 10 }, () => crypto.randomBytes(32).toString("base64url"));
    const hashes = codes.map(code => crypto.createHash("sha256").update(code, "utf8").digest("hex"));
    await pool.query("SELECT public.soho_rotate_account_recovery_codes($1,$2::text[],$3,$4::inet,$5)", [user.userId, hashes, request.requestId ?? null, request.ip ?? null, request.get("user-agent") ?? null]);
    await writeSecurityAudit(user.userId, "recovery_codes_rotated", request.requestId);
    response.json({ data: { codes, expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString() }, warning: "Save these offline recovery codes now. They are shown once; no email reset is available in the local-only profile." });
  } catch (error) { next(error); }
});
app.post("/api/v1/auth/refresh", async (request, response, next) => { try { const result = await refreshSession(request.cookies?.[REFRESH_COOKIE_NAME]); setSessionCookies(response, result); response.json({ success: true, expiresAt: result.expiresAt.toISOString() }); } catch (error) { next(error); } });
app.get("/api/v1/auth/me", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const memberships = await pool.query(`SELECT organisation_id AS "organisationId", organisation_name AS "organisationName", workspace_id AS "workspaceId", workspace_name AS "workspaceName", role, branch_ids AS "branchIds" FROM soho_list_memberships($1)`, [user.userId]); const scopedMemberships = scopeMembershipsToDeployment(memberships.rows, request.deployment?.organisationId); response.json({ user: { id: user.userId, email: user.email, name: user.name }, memberships: scopedMemberships, mfaEnabled: user.mfaEnabled, mfaRequired: scopedMemberships.some((membership: { role: string }) => isMfaRequiredRole(membership.role)), mfaRequiredRoles: mfaPolicyRoles() }); } catch (error) { next(error); } });
app.post("/api/v1/auth/logout", authenticate, async (request, response, next) => { try { await revokeCurrentSession(request, response); response.json({ success: true }); } catch (error) { next(error); } });
app.get("/api/v1/auth/sessions", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const sessions = await listSessions(user.userId); response.json({ data: sessions.map(session => ({ ...session, current: session.sessionId === user.sessionId })) }); } catch (error) { next(error); } });
app.post("/api/v1/auth/sessions/revoke-all", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const revoked = await revokeAllSessions(user.userId, request.requestId); clearSessionCookies(response); response.json({ success: true, revoked }); } catch (error) { next(error); } });
app.post("/api/v1/auth/sessions/:sessionId/revoke", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const sessionId = z.string().uuid().parse(request.params.sessionId); await revokeSession(user.userId, sessionId, request.requestId); if (sessionId === user.sessionId) clearSessionCookies(response); response.json({ success: true }); } catch (error) { next(error); } });
app.get("/api/v1/auth/security-events", authenticate, async (request, response, next) => { try { response.setHeader("Cache-Control", "no-store, private"); response.json({ data: await listSecurityEvents(requireAuth(request).userId) }); } catch (error) { next(error); } });
app.get("/api/v1/auth/api-tokens", authenticate, async (request, response, next) => { try { response.setHeader("Cache-Control", "no-store, private"); response.json({ data: await listApiTokens(requireAuth(request).userId) }); } catch (error) { next(error); } });
app.post("/api/v1/auth/api-tokens", authenticate, mfaVerificationLimiter, async (request, response, next) => {
  try {
    const user = requireAuth(request);
    const input = z.object({ currentPassword: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/).optional(), name: z.string().trim().min(2).max(80), expiresInDays: z.number().int().min(1).max(365).default(90) }).refine(value => !(value.otp && value.recoveryCode)).parse(request.body);
    if (!await verifyAccountPasswordWithRecovery(user.userId, user.email, input.currentPassword, input.otp, input.recoveryCode)) throw Object.assign(new Error("Current password and authenticator or unused recovery code are required."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" });
    const id = crypto.randomUUID(); const secretPart = crypto.randomBytes(32).toString("base64url");
    const token = `soho_pat_${id}.${secretPart}`; const tokenHash = crypto.createHash("sha256").update(secretPart).digest("hex");
    const prefix = `soho_pat_${id}.${secretPart.slice(0, 8)}`; const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000);
    const created = await createApiToken(user.userId, id, input.name, tokenHash, prefix, expiresAt, request.requestId);
    if (!created) throw Object.assign(new Error("Token limit reached or account is inactive."), { statusCode: 409, code: "API_TOKEN_LIMIT" });
    response.setHeader("Cache-Control", "no-store, private");
    response.status(201).json({ data: { ...created, active: true }, token, warning: "Copy this read-only API token now. It is shown once and cannot make changes." });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") { next(Object.assign(new Error("An API token with this name already exists."), { statusCode: 409, code: "API_TOKEN_NAME_EXISTS" })); return; }
    next(error);
  }
});
app.post("/api/v1/auth/api-tokens/:tokenId/revoke", authenticate, mfaVerificationLimiter, async (request, response, next) => {
  try {
    const user = requireAuth(request); const tokenId = z.string().uuid().parse(request.params.tokenId);
    const input = z.object({ currentPassword: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/).optional() }).refine(value => !(value.otp && value.recoveryCode)).parse(request.body);
    if (!await verifyAccountPasswordWithRecovery(user.userId, user.email, input.currentPassword, input.otp, input.recoveryCode)) throw Object.assign(new Error("Current password and authenticator or unused recovery code are required."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" });
    if (!await revokeApiToken(user.userId, tokenId, request.requestId)) throw Object.assign(new Error("API token was not found or was already revoked."), { statusCode: 404, code: "API_TOKEN_NOT_FOUND" });
    response.json({ success: true });
  } catch (error) { next(error); }
});
app.post("/api/v1/auth/mfa/setup", authenticate, mfaVerificationLimiter, async (request, response, next) => { try { const user = requireAuth(request); const input = z.object({ currentPassword: z.string().min(1).max(256), currentOtp: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/).optional() }).refine(value => !(value.currentOtp && value.recoveryCode)).parse(request.body); if (!await verifyAccountPasswordWithRecovery(user.userId, user.email, input.currentPassword, input.currentOtp, input.recoveryCode)) throw Object.assign(new Error("Current password and authenticator or unused recovery code are required."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" }); const secret = generateTotpSecret(); response.json({ data: { secret, issuer: "Soho One", account: user.email, otpauth: `otpauth://totp/Soho%20One:${encodeURIComponent(user.email)}?secret=${secret}&issuer=Soho%20One&algorithm=SHA1&digits=6&period=30` }, warning: "Scan or enter this secret only in your authenticator. The secret is encrypted before database storage and is not logged." }); } catch (error) { next(error); } });
app.post("/api/v1/auth/mfa/enable", authenticate, mfaVerificationLimiter, async (request, response, next) => { try { const user = requireAuth(request); const input = z.object({ currentPassword: z.string().min(1).max(256), currentOtp: z.string().regex(/^\d{6}$/).optional(), currentRecoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/).optional(), secret: z.string().min(16).max(64), code: z.string().regex(/^\d{6}$/) }).refine(value => !(value.currentOtp && value.currentRecoveryCode)).parse(request.body); if (!await verifyAccountPasswordWithRecovery(user.userId, user.email, input.currentPassword, input.currentOtp, input.currentRecoveryCode)) throw Object.assign(new Error("Current password and authenticator or unused recovery code are required."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" }); if (!verifyTotp(input.secret, input.code)) throw Object.assign(new Error("The authenticator code is invalid."), { statusCode: 400, code: "INVALID_MFA_CODE" }); const codes = Array.from({ length: 10 }, () => crypto.randomBytes(32).toString("base64url")); const hashes = codes.map(code => crypto.createHash("sha256").update(code, "utf8").digest("hex")); await pool.query("SELECT public.soho_set_mfa($1,$2,true,$3::text[])", [user.userId, encryptTotpSecret(input.secret), hashes]); await pool.query("SELECT public.soho_log_mfa_event($1,'mfa_enabled',$2::inet,$3,$4)", [user.userId, request.ip ?? null, request.get("user-agent") ?? null, request.requestId ?? null]); closeRealtimeConnectionsForUser(user.userId); clearSessionCookies(response); response.json({ success: true, codes, message: "MFA is enabled. Save the ten recovery codes now; active sessions were revoked and you must sign in again." }); } catch (error) { next(error); } });
app.post("/api/v1/auth/mfa/disable", authenticate, mfaVerificationLimiter, async (request, response, next) => { try { const user = requireAuth(request); const input = z.object({ currentPassword: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/).optional() }).refine(value => Boolean(value.otp) !== Boolean(value.recoveryCode)).parse(request.body); if (!user.mfaEnabled) throw Object.assign(new Error("MFA is not enabled for this account."), { statusCode: 409, code: "MFA_NOT_ENABLED" }); if (!await verifyAccountPasswordWithRecovery(user.userId, user.email, input.currentPassword, input.otp, input.recoveryCode)) throw Object.assign(new Error("Current password and authenticator or unused recovery code are required."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" }); await pool.query("SELECT public.soho_set_mfa($1,NULL,false,ARRAY[]::text[])", [user.userId]); await pool.query("SELECT public.soho_log_mfa_event($1,'mfa_disabled',$2::inet,$3,$4)", [user.userId, request.ip ?? null, request.get("user-agent") ?? null, request.requestId ?? null]); closeRealtimeConnectionsForUser(user.userId); clearSessionCookies(response); response.json({ success: true, message: "MFA was disabled and all active sessions were revoked. Sign in again." }); } catch (error) { next(error); } });
app.get("/api/v1/organisations", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const result = await pool.query(`SELECT organisation_id AS "organisationId", organisation_name AS "organisationName", organisation_slug AS slug, workspace_id AS "workspaceId", workspace_name AS "workspaceName", workspace_slug AS "workspaceSlug", role, branch_ids AS "branchIds" FROM soho_list_memberships($1)`, [user.userId]); response.json({ data: scopeMembershipsToDeployment(result.rows, request.deployment?.organisationId) }); } catch (error) { next(error); } });

app.get("/api/v1/admin/deployment-domains", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-domains");
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT hostname,is_primary AS "isPrimary",active,verified_at AS "verifiedAt" FROM deployment_domains WHERE organisation_id=$1 ORDER BY is_primary DESC,hostname`, [tenant.scope.organisationId])).rows);
    response.json({ data: rows });
  } catch (error) { next(error); }
});

app.post("/api/v1/admin/deployment-domains", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-domains");
    const input = z.object({ hostname: z.string().trim().min(1).max(253) }).parse(request.body);
    const challenge = issueDomainVerificationChallenge(input.hostname);
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const created = (await client.query(`INSERT INTO deployment_domains (organisation_id,hostname,verification_token_digest,is_primary) VALUES ($1,$2,$3,false) RETURNING hostname,active,verified_at AS "verifiedAt"`, [tenant.scope.organisationId, challenge.hostname, challenge.tokenDigest])).rows[0];
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "created", "identity", "deployment_domain", null, `Registered deployment domain ${challenge.hostname}`, request.requestId);
      return created;
    });
    response.status(201).json({ data: row, dnsChallenge: { type: "TXT", name: challenge.txtName, value: challenge.txtValue } });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") { next(Object.assign(new Error("That deployment hostname is already registered."), { statusCode: 409, code: "DOMAIN_EXISTS" })); return; }
    next(error);
  }
});

app.post("/api/v1/admin/deployment-domains/:hostname/verify", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "settings:manage-domains");
    const hostname = canonicalHostname(z.string().min(1).max(253).parse(request.params.hostname));
    const existing = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query<{ hostname: string; verified_at: Date | null; verification_token_digest: string | null }>(`SELECT hostname,verified_at,verification_token_digest FROM deployment_domains WHERE organisation_id=$1 AND hostname=$2 AND active=true`, [tenant.scope.organisationId, hostname])).rows[0]);
    if (!existing) throw Object.assign(new Error("Deployment domain not found."), { statusCode: 404, code: "DOMAIN_NOT_FOUND" });
    if (existing.verified_at) { response.json({ data: { hostname, verifiedAt: existing.verified_at } }); return; }
    if (!existing.verification_token_digest) throw Object.assign(new Error("This domain has no active verification challenge."), { statusCode: 409, code: "DOMAIN_CHALLENGE_MISSING" });
    const verification = await verifyAndRecordDomainTxtChallenge(hostname, existing.verification_token_digest, resolveTxt, () => withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const verified = (await client.query<{ hostname: string; verified_at: Date }>(`UPDATE deployment_domains SET verified_at=now(),verification_token_digest=NULL WHERE organisation_id=$1 AND hostname=$2 AND verification_token_digest=$3 RETURNING hostname,verified_at`, [tenant.scope.organisationId, hostname, existing.verification_token_digest])).rows[0];
      if (verified) await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "verified", "identity", "deployment_domain", null, `Verified deployment domain ${hostname}`, request.requestId);
      return verified;
    }));
    if (!verification.txtVerified) throw Object.assign(new Error("The required DNS TXT verification record was not found."), { statusCode: 409, code: "DOMAIN_NOT_VERIFIED" });
    const verified = verification.record;
    if (!verified) throw Object.assign(new Error("The domain challenge changed during verification. Create a new challenge and retry."), { statusCode: 409, code: "DOMAIN_CHALLENGE_CHANGED" });
    response.json({ data: { hostname: verified.hostname, verifiedAt: verified.verified_at } });
  } catch (error) { next(error); }
});

app.post("/api/v1/files/upload", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "files:create");
    const content = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    if (!content.length) throw Object.assign(new Error("Upload body is empty."), { statusCode: 400, code: "EMPTY_UPLOAD" });
    const filename = request.header("x-file-name") ?? "upload"; const mimeType = request.header("content-type") ?? "application/octet-stream";
    const stored = await putObject({ organisationId: tenant.scope.organisationId, content, filename });
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const result = await client.query(`INSERT INTO file_objects (organisation_id,workspace_id,object_key,version,original_name,mime_type,byte_size,sha256,scan_status,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) RETURNING id::text,object_key AS "objectKey",version,original_name AS "originalName",mime_type AS "mimeType",byte_size AS "byteSize",sha256,scan_status AS "scanStatus",created_at AS "createdAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, stored.objectId, stored.version, stored.filename, mimeType, stored.bytes, stored.checksum, tenant.membership.userId]);
      await client.query(`INSERT INTO durable_jobs (kind,payload,idempotency_key,trace_id) VALUES ('file.scan',$1::jsonb,$2,$3) ON CONFLICT (idempotency_key) DO NOTHING`, [JSON.stringify({ organisationId: tenant.scope.organisationId, workspaceId: tenant.scope.workspaceId, objectKey: stored.objectId, version: stored.version }), `file-scan:${tenant.scope.organisationId}:${stored.objectId}:${stored.version}`, request.requestId]);
      return result.rows[0];
    });
    response.status(201).json({ data: row, message: "File is quarantined until the scanner records a clean verdict." });
  } catch (error) { next(error); }
});

app.get("/api/v1/files/:objectKey/:version", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "files:read"); const objectKey = z.string().uuid().parse(request.params.objectKey); const version = z.coerce.number().int().positive().parse(request.params.version);
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT original_name AS "originalName",mime_type AS "mimeType",scan_status AS "scanStatus",byte_size AS "byteSize" FROM file_objects WHERE organisation_id=$1 AND workspace_id=$2 AND object_key=$3 AND version=$4`, [tenant.scope.organisationId, tenant.scope.workspaceId, objectKey, version])).rows[0]);
    if (!row || row.scanStatus !== "clean") throw Object.assign(new Error("File is not available until antivirus scanning succeeds."), { statusCode: 423, code: "FILE_QUARANTINED" });
    const content = await getObject(tenant.scope.organisationId, objectKey, version); response.type(row.mimeType).setHeader("Content-Disposition", `attachment; filename="${String(row.originalName).replace(/["\\\r\n]/g, "_")}"`).send(content);
  } catch (error) { next(error); }
});

app.post("/api/v1/invitations/claim", invitationClaimLimiter, optionalAuthenticate, async (request, response, next) => {
  try {
    response.setHeader("Cache-Control", "no-store, private");
    const input = z.object({
      token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      email: z.string().email().max(320),
      name: z.string().trim().min(1).max(200).optional(),
      password: z.string().min(14).max(256).optional(),
    }).strict().parse(request.body);
    if (!request.deployment) throw Object.assign(new Error("Invitation claims require a validated deployment domain."), { statusCode: 503, code: "INVITATION_DOMAIN_UNAVAILABLE" });
    const email = input.email.trim().toLowerCase();
    if (request.auth) {
      if (request.auth.email.toLowerCase() !== email) throw Object.assign(new Error("Sign in with the account matching the invited email address."), { statusCode: 403, code: "INVITATION_ACCOUNT_MISMATCH" });
      if (input.password) throw Object.assign(new Error("Do not submit a new password when linking an existing account."), { statusCode: 400, code: "PASSWORD_NOT_ACCEPTED_FOR_LINK" });
    } else {
      if (!input.name || !input.password) throw Object.assign(new Error("Enter your name and a new password to register this invitation."), { statusCode: 400, code: "INVITATION_REGISTRATION_REQUIRED" });
      assertPasswordPolicy(input.password);
    }
    const passwordHash = input.password ? await hashPassword(input.password) : null;
    const result = await pool.query("SELECT * FROM public.soho_claim_invitation_atomic($1,$2,$3,$4,$5,$6,$7)", [
      crypto.createHash("sha256").update(input.token, "utf8").digest("hex"),
      email,
      input.name?.trim() ?? request.auth?.name ?? null,
      passwordHash,
      request.deployment.organisationId,
      request.auth?.userId ?? null,
      request.requestId ?? null,
    ]);
    const claimed = result.rows[0];
    if (!claimed) throw Object.assign(new Error("Invitation claim was not completed."), { statusCode: 409, code: "INVITATION_CLAIM_INVALID" });
    response.status(201).json({ data: { userId: claimed.user_id, organisationId: claimed.organisation_id, workspaceId: claimed.workspace_id, role: claimed.role, branchIds: claimed.branch_ids }, message: "Invitation claimed. No verification email is sent in this local-only profile; the link was approved by its issuing administrator and any email restriction was checked. Sign in with your local Soho account." });
  } catch (error) {
    const databaseError = error as Error & { code?: string };
    if (databaseError.code === "P0001" || databaseError.code === "23505") {
      const requiresSignIn = databaseError.message.includes("INVITATION_EXISTING_ACCOUNT_LOGIN_REQUIRED");
      next(Object.assign(new Error(requiresSignIn ? "Sign in with the existing invited account, then open the invitation link again." : "Invitation is invalid, expired, revoked, already used, or does not match this deployment or email policy."), {
        statusCode: 409,
        code: requiresSignIn ? "INVITATION_EXISTING_ACCOUNT_LOGIN_REQUIRED" : "INVITATION_CLAIM_INVALID",
      }));
      return;
    }
    next(error);
  }
});

app.get("/api/v1/notifications", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "home:read"); const limit = pageSizeSchema.parse(request.query.limit); const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text,title,body,link,read_at AS "readAt",source_module AS "sourceModule",source_entity AS "sourceEntity",source_record_id AS "sourceRecordId",created_at AS "createdAt" FROM notifications WHERE organisation_id=$1 AND workspace_id=$2 AND recipient_user_id=$3 ORDER BY created_at DESC LIMIT $4`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, limit])).rows); response.json({ data: rows }); } catch (error) { next(error); }
});

app.post("/api/v1/notifications/:id/read", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const id = z.string().uuid().parse(request.params.id); await withTenant(tenant.membership, tenant.scope, async ({ client }) => client.query("UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND recipient_user_id=$4", [id, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId])); response.json({ success: true }); } catch (error) { next(error); }
});

app.get("/api/v1/directory", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const result = await pool.query("SELECT * FROM soho_list_workspace_users($1,$2)", [tenant.scope.organisationId, tenant.scope.workspaceId]); response.json({ data: result.rows }); } catch (error) { next(error); }
});

app.post("/api/v1/mail/internal", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "mail:create");
    const input = z.object({ recipientUserId: z.string().uuid(), subject: z.string().trim().min(1).max(250), body: z.string().min(1).max(100000), threadId: z.string().uuid().optional() }).parse(request.body);
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const recipient = await client.query("SELECT 1 FROM soho_list_workspace_users($1,$2) WHERE id=$3", [tenant.scope.organisationId, tenant.scope.workspaceId, input.recipientUserId]);
      if (!recipient.rowCount) throw Object.assign(new Error("Recipient is not an active member of this workspace."), { statusCode: 400, code: "INVALID_RECIPIENT" });
      const result = await client.query(`INSERT INTO internal_mail_messages (organisation_id,workspace_id,sender_user_id,recipient_user_id,thread_id,subject,body,folder) VALUES ($1,$2,$3,$4,$5,$6,$7,'Inbox') RETURNING id::text,subject,body,created_at AS "createdAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, input.recipientUserId, input.threadId ?? null, input.subject, input.body]);
      await client.query(`INSERT INTO notifications (organisation_id,workspace_id,recipient_user_id,actor_user_id,source_module,source_entity,source_record_id,title,body,link,idempotency_key) VALUES ($1,$2,$3,$4,'mail','internal',NULL,$5,$6,NULL,$7) ON CONFLICT DO NOTHING`, [tenant.scope.organisationId, tenant.scope.workspaceId, input.recipientUserId, tenant.membership.userId, `New internal message: ${input.subject}`, input.body.slice(0, 500), `mail:${result.rows[0].id}`]);
      return result.rows[0];
    });
    response.status(201).json({ data: row, internalOnly: true });
  } catch (error) { next(error); }
});

app.get("/api/v1/mail/internal", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const folder = z.enum(["Inbox","Sent","Announcements"]).catch("Inbox").parse(request.query.folder); const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text,sender_user_id AS "senderUserId",recipient_user_id AS "recipientUserId",subject,body,folder,read_at AS "readAt",created_at AS "createdAt" FROM internal_mail_messages WHERE organisation_id=$1 AND workspace_id=$2 AND ((folder=$3 AND recipient_user_id=$4) OR (folder='Inbox' AND sender_user_id=$4 AND $3='Sent')) ORDER BY created_at DESC LIMIT 200`, [tenant.scope.organisationId, tenant.scope.workspaceId, folder, tenant.membership.userId])).rows); response.json({ data: rows, internalOnly: true }); } catch (error) { next(error); }
});

app.post("/api/v1/mail/internal/:id/read", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const id = z.string().uuid().parse(request.params.id); await withTenant(tenant.membership, tenant.scope, async ({ client }) => client.query("UPDATE internal_mail_messages SET read_at=coalesce(read_at,now()) WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND recipient_user_id=$4", [id, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId])); response.json({ success: true }); } catch (error) { next(error); }
});

app.post("/api/v1/cliq/channels", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "cliq:create"); const input = z.object({ name: z.string().trim().min(1).max(120), topic: z.string().max(500).default(""), memberUserIds: z.array(z.string().uuid()).max(200).default([]) }).parse(request.body); const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const inserted = await client.query(`INSERT INTO cliq_channels (organisation_id,workspace_id,name,topic,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id::text,name,topic,created_at AS "createdAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, input.name, input.topic, tenant.membership.userId]); const ids = [...new Set([tenant.membership.userId, ...input.memberUserIds])]; await client.query("INSERT INTO cliq_channel_members(channel_id,user_id) SELECT $1,id FROM soho_list_workspace_users($2,$3) WHERE id=ANY($4::uuid[]) ON CONFLICT DO NOTHING", [inserted.rows[0].id, tenant.scope.organisationId, tenant.scope.workspaceId, ids]); return inserted.rows[0]; }); response.status(201).json({ data: row, internalOnly: true }); } catch (error) { next(error); }
});

app.get("/api/v1/cliq/channels", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT c.id::text,c.name,c.topic,c.created_at AS "createdAt" FROM cliq_channels c JOIN cliq_channel_members m ON m.channel_id=c.id WHERE c.organisation_id=$1 AND c.workspace_id=$2 AND m.user_id=$3 AND c.archived_at IS NULL ORDER BY c.name`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId])).rows); response.json({ data: rows, internalOnly: true }); } catch (error) { next(error); }
});

app.post("/api/v1/cliq/channels/:id/messages", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "cliq:create"); const channelId = z.string().uuid().parse(request.params.id); const input = z.object({ text: z.string().trim().min(1).max(10000), threadParentId: z.string().uuid().optional() }).parse(request.body); const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const member = await client.query("SELECT 1 FROM cliq_channel_members WHERE channel_id=$1 AND user_id=$2", [channelId, tenant.membership.userId]); if (!member.rowCount) throw Object.assign(new Error("You are not a member of this channel."), { statusCode: 403, code: "FORBIDDEN_CHANNEL" }); const result = await client.query(`INSERT INTO cliq_messages(channel_id,sender_user_id,thread_parent_id,text) VALUES ($1,$2,$3,$4) RETURNING id::text,channel_id AS "channelId",sender_user_id AS "senderUserId",text,created_at AS "createdAt"`, [channelId, tenant.membership.userId, input.threadParentId ?? null, input.text]); return result.rows[0]; }); response.status(201).json({ data: row, internalOnly: true }); } catch (error) { next(error); }
});

app.get("/api/v1/cliq/channels/:id/messages", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const channelId = z.string().uuid().parse(request.params.id); const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT m.id::text,m.channel_id AS "channelId",m.sender_user_id AS "senderUserId",m.thread_parent_id AS "threadParentId",m.text,m.created_at AS "createdAt" FROM cliq_messages m JOIN cliq_channel_members cm ON cm.channel_id=m.channel_id WHERE m.channel_id=$1 AND cm.user_id=$2 ORDER BY m.created_at ASC LIMIT 500`, [channelId, tenant.membership.userId])).rows); response.json({ data: rows, internalOnly: true }); } catch (error) { next(error); }
});

app.get("/api/v1/records", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const module = String(request.query.module ?? "");
    if (!modules.has(module as ModuleKey)) throw Object.assign(new Error("Unsupported module."), { statusCode: 400, code: "INVALID_MODULE" });
    assertTenantPermission(tenant.membership, tenant.scope, `${module}:read`);
    const entity = request.query.entity ? String(request.query.entity) : undefined;
    if (module === "people" && entity === "payrollLite") assertTenantPermission(tenant.membership, tenant.scope, "people:payroll-read");
    const canReadPayroll = allowsTenantPermission(tenant.membership, tenant.scope, "people:payroll-read");
    const limit = pageSizeSchema.parse(request.query.limit);
    const cursor = parseCursor(request.query.cursor ? String(request.query.cursor) : undefined);
    const scopeParameters = businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email);
    const query = `SELECT id::text, module, entity, record_key AS "recordKey", data, version, branch_id AS "branchId", created_at AS "createdAt", updated_at AS "updatedAt" FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module=$3 AND deleted_at IS NULL AND ($4::text IS NULL OR entity=$4) AND (branch_id IS NULL OR branch_id = ANY($5::uuid[])) AND ($6::timestamptz IS NULL OR (updated_at,id) < ($6::timestamptz,$7::uuid)) AND ${businessRecordVisibilityPredicate(9)} AND ($17::boolean OR entity <> 'payrollLite') ORDER BY updated_at DESC,id DESC LIMIT $8`;
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(query, [tenant.scope.organisationId, tenant.scope.workspaceId, module, entity ?? null, tenant.membership.branchIds, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1, ...scopeParameters, canReadPayroll])).rows);
    const pageRows = rows.slice(0, limit);
    response.json({ data: pageRows.map(row => ({ ...row, data: maskSensitiveData(row.data, tenant.membership.permissions) })), nextCursor: rows.length > limit ? makeCursor(pageRows.at(-1)!.updatedAt, pageRows.at(-1)!.id) : null, limit });
  } catch (error) { next(error); }
});

app.get("/api/v1/records/export", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const module = String(request.query.module ?? "");
    if (!modules.has(module as ModuleKey)) throw Object.assign(new Error("Unsupported module."), { statusCode: 400, code: "INVALID_MODULE" });
    assertTenantPermission(tenant.membership, tenant.scope, `${module}:read`);
    assertTenantPermission(tenant.membership, tenant.scope, `${module}:export`);
    const entity = request.query.entity ? String(request.query.entity) : undefined;
    const canReadPayroll = allowsTenantPermission(tenant.membership, tenant.scope, "people:payroll-read");
    if (module === "people" && entity === "payrollLite" && !canReadPayroll) throw Object.assign(new Error("You do not have permission to export payroll records."), { statusCode: 403, code: "FORBIDDEN_PERMISSION" });
    const limit = z.coerce.number().int().min(1).max(10_000).catch(5_000).parse(request.query.limit);
    const scopeParameters = businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email);
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const selected = (await client.query(`SELECT id::text,module,entity,record_key AS "recordKey",branch_id::text AS "branchId",data,updated_at AS "updatedAt" FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module=$3 AND deleted_at IS NULL AND ($4::text IS NULL OR entity=$4) AND (branch_id IS NULL OR branch_id=ANY($5::uuid[])) AND ${businessRecordVisibilityPredicate(6)} AND ($14::boolean OR entity <> 'payrollLite') ORDER BY updated_at DESC,id DESC LIMIT $15`, [tenant.scope.organisationId, tenant.scope.workspaceId, module, entity ?? null, tenant.membership.branchIds, ...scopeParameters, canReadPayroll, limit + 1])).rows;
      const exported = Math.min(selected.length, limit);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "exported", module, entity ?? "business_records", null, `Exported ${exported} ${module} records`, request.requestId);
      return selected;
    });
    response.setHeader("Cache-Control", "no-store, private");
    if (rows.length > limit) response.setHeader("X-Export-Truncated", "true");
    const csvRows = rows.slice(0, limit).map(row => [row.id, row.module, row.entity, row.recordKey ?? "", row.branchId ?? "", row.updatedAt, maskSensitiveData(row.data, tenant.membership.permissions)]);
    const csv = [["id", "module", "entity", "recordKey", "branchId", "updatedAt", "data"], ...csvRows].map(columns => columns.map(csvCell).join(",")).join("\r\n");
    response.status(200).type("text/csv").setHeader("Content-Disposition", `attachment; filename="${module}-records.csv"`).send(csv);
  } catch (error) { next(error); }
});

app.post("/api/v1/records", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const parsed = recordSchema.parse(request.body);
    if (!allowedEntities[parsed.module]?.includes(parsed.entity)) throw Object.assign(new Error("Unsupported record type for this module."), { statusCode: 400, code: "INVALID_ENTITY" });
    const requiredCreatePermission = parsed.module === "people" && parsed.entity === "employee" ? "people:update" : parsed.module === "people" && parsed.entity === "payrollLite" ? "people:payroll-create" : `${parsed.module}:create`;
    assertTenantPermission(tenant.membership, tenant.scope, requiredCreatePermission);
    if (parsed.branchId && !tenant.membership.branchIds.includes(parsed.branchId)) throw Object.assign(new Error("Branch access denied."), { statusCode: 403, code: "FORBIDDEN_BRANCH" });
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      let createData = parsed.data;
      if (parsed.module === "books" && parsed.entity === "invoice") {
        const invoiceInput = z.object({ customerId: z.string().uuid(), lines: z.array(z.object({ itemId: z.string().uuid(), quantity: z.number().positive(), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]) })).min(1) }).parse(parsed.data);
        const customer = await client.query(`SELECT id::text,data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL`, [invoiceInput.customerId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        if (!customer.rows[0] || (customer.rows[0].data as Record<string, unknown>).type !== "Customer") throw Object.assign(new Error("Invoice customer must be an active Books customer in this workspace."), { statusCode: 400, code: "INVALID_CUSTOMER" });
        const invoiceLines = [];
        for (const line of invoiceInput.lines) {
          const item = await client.query(`SELECT module,data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module IN ('books','inventory') AND entity='item' AND deleted_at IS NULL`, [line.itemId, tenant.scope.organisationId, tenant.scope.workspaceId]);
          if (!item.rows[0]) throw Object.assign(new Error("Invoice line item is not in this workspace catalogue."), { statusCode: 400, code: "INVALID_ITEM" });
          const itemData = item.rows[0].data as Record<string, unknown>;
          invoiceLines.push({ itemId: line.itemId, description: z.string().min(1).max(240).parse(itemData.name), quantity: line.quantity, unitPrice: z.string().or(z.number()).parse(itemData.price).toString(), taxRate: z.coerce.number().min(0).max(100).parse(itemData.taxRate ?? 18), taxType: line.taxType, ...(typeof itemData.hsnSac === "string" && itemData.hsnSac ? { hsnSac: itemData.hsnSac } : {}) });
        }
        createData = { ...parsed.data, customerId: invoiceInput.customerId, customer: String((customer.rows[0].data as Record<string, unknown>).name), lines: invoiceLines };
      }
      if (parsed.module === "inventory" && parsed.entity === "purchaseOrder") {
        const input = z.object({ vendorId: z.string().uuid(), itemId: z.string().uuid(), warehouseId: z.string().uuid(), ordered: z.number().positive().max(1_000_000), expectedOn: z.string().date() }).parse(parsed.data);
        const vendorResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL`, [input.vendorId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        const itemResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='item' AND deleted_at IS NULL`, [input.itemId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        const warehouseResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='warehouse' AND deleted_at IS NULL`, [input.warehouseId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        const vendorData = vendorResult.rows[0]?.data as Record<string, unknown> | undefined; const itemData = itemResult.rows[0]?.data as Record<string, unknown> | undefined; const warehouseData = warehouseResult.rows[0]?.data as Record<string, unknown> | undefined;
        if (!vendorData || vendorData.type !== "Vendor") throw Object.assign(new Error("Select an active Books vendor in this workspace."), { statusCode: 400, code: "INVALID_VENDOR" });
        if (!itemData || itemData.kind !== "Product") throw Object.assign(new Error("Purchase orders require a tracked Inventory product in this workspace."), { statusCode: 400, code: "INVALID_ITEM" });
        if (!warehouseData) throw Object.assign(new Error("Select an active receiving warehouse in this workspace."), { statusCode: 400, code: "INVALID_WAREHOUSE" });
        const subtotal = calculateInvoiceTotals([{ quantity: input.ordered, unitPrice: String(itemData.cost ?? "0.00"), taxRate: z.coerce.number().min(0).max(100).parse(itemData.taxRate ?? 18), taxType: "CGST_SGST" }]);
        createData = { ...parsed.data, vendor: String(vendorData.name), item: String(itemData.name), warehouse: String(warehouseData.name), subtotal: formatMinorUnits(subtotal.subtotalMinor), tax: formatMinorUnits(subtotal.taxMinor), total: formatMinorUnits(subtotal.totalMinor), status: "Ordered", received: 0 };
      }
      if (parsed.module === "books" && parsed.entity === "estimate") {
        const input = z.object({ customerId: z.string().uuid(), validUntil: z.string().date(), date: z.string().date(), lines: z.array(z.object({ itemId: z.string().uuid(), quantity: z.number().positive(), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]) })).min(1) }).parse(parsed.data);
        const customerResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL`, [input.customerId, tenant.scope.organisationId, tenant.scope.workspaceId]); const customer = customerResult.rows[0]?.data as Record<string, unknown> | undefined;
        if (!customer || customer.type !== "Customer") throw Object.assign(new Error("Quote customer must be an active Books customer in this workspace."), { statusCode: 400, code: "INVALID_CUSTOMER" });
        const lines = [];
        for (const line of input.lines) { const result = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module IN ('books','inventory') AND entity='item' AND deleted_at IS NULL`, [line.itemId, tenant.scope.organisationId, tenant.scope.workspaceId]); const item = result.rows[0]?.data as Record<string, unknown> | undefined; if (!item) throw Object.assign(new Error("Quote item is not in this workspace catalogue."), { statusCode: 400, code: "INVALID_ITEM" }); lines.push({ itemId: line.itemId, description: String(item.name), quantity: line.quantity, unitPrice: String(item.price ?? "0.00"), taxRate: Number(item.taxRate ?? 18), taxType: line.taxType, ...(typeof item.hsnSac === "string" ? { hsnSac: item.hsnSac } : {}) }); }
        createData = { ...parsed.data, customerId: input.customerId, customer: String(customer.name), date: input.date, validUntil: input.validUntil, lines };
      }
      if (parsed.module === "books" && parsed.entity === "bill") {
        const input = z.object({ vendorId: z.string().uuid(), number: z.string().trim().min(1).max(100), description: z.string().min(1).max(240), subtotal: z.string().or(z.number()), taxRate: z.coerce.number().min(0).max(100), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]), billDate: z.string().date(), dueDate: z.string().date() }).parse(parsed.data);
        const vendorResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL`, [input.vendorId, tenant.scope.organisationId, tenant.scope.workspaceId]); const vendor = vendorResult.rows[0]?.data as Record<string, unknown> | undefined; if (!vendor || vendor.type !== "Vendor") throw Object.assign(new Error("Bill vendor must be an active Books vendor in this workspace."), { statusCode: 400, code: "INVALID_VENDOR" });
        const totals = calculateInvoiceTotals([{ quantity: 1, unitPrice: String(input.subtotal), taxRate: input.taxRate, taxType: input.taxType }]); createData = { vendorId: input.vendorId, vendor: String(vendor.name), number: input.number, description: input.description, billDate: input.billDate, dueDate: input.dueDate, subtotal: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), total: formatMinorUnits(totals.totalMinor), paid: "0.00", status: "Draft" };
      }
      if (parsed.module === "books" && parsed.entity === "expense") {
        const input = z.object({ description: z.string().min(1).max(240), category: z.string().min(1).max(80), amount: z.string().or(z.number()), taxRate: z.coerce.number().min(0).max(100), taxType: z.enum(["CGST_SGST", "IGST", "EXEMPT", "ZERO_RATED"]), date: z.string().date(), submittedBy: z.string().max(160).optional() }).parse(parsed.data);
        const totals = calculateInvoiceTotals([{ quantity: 1, unitPrice: String(input.amount), taxRate: input.taxRate, taxType: input.taxType }]); createData = { ...input, number: `EXP-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, amount: formatMinorUnits(totals.subtotalMinor), tax: formatMinorUnits(totals.taxMinor), total: formatMinorUnits(totals.totalMinor), status: "Submitted" };
      }
      let validated = validateCreateRecord(parsed.module, parsed.entity, createData);
      if (parsed.module === "people" && ["attendance", "leaveRequest", "payrollLite"].includes(parsed.entity)) {
        const peopleRecord = validated as Record<string, unknown>; const employeeId = z.string().uuid().parse(peopleRecord.employeeId);
        const employeeResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='people' AND entity='employee' AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)}`, [employeeId, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
        const employeeData = employeeResult.rows[0]?.data as Record<string, unknown> | undefined;
        if (!employeeData || employeeData.status === "Inactive") throw Object.assign(new Error("Select an active employee in this workspace."), { statusCode: 400, code: "INVALID_EMPLOYEE" });
        if (parsed.entity === "attendance") {
          const duplicate = await client.query(`SELECT 1 FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='people' AND entity='attendance' AND data->>'employeeId'=$3 AND data->>'date'=$4 AND deleted_at IS NULL LIMIT 1`, [tenant.scope.organisationId, tenant.scope.workspaceId, employeeId, peopleRecord.date]);
          if (duplicate.rowCount) throw Object.assign(new Error("An attendance record already exists for this employee and date."), { statusCode: 409, code: "DUPLICATE_ATTENDANCE" });
        }
        const leaveLabels: Record<string, string> = { casual: "Casual leave", sick: "Sick leave", earned: "Earned leave", other: "Other" };
        validated = { ...peopleRecord, employee: String(employeeData.name), ...(parsed.entity === "leaveRequest" ? { type: leaveLabels[String(peopleRecord.type)] ?? "Other", approver: String(peopleRecord.approver ?? "") } : {}) };
      }
      if (parsed.module === "crm" && ["contact", "activity"].includes(parsed.entity)) {
        const crmRecord = validated as Record<string, unknown>; const recordId = z.string().uuid().parse(parsed.entity === "contact" ? crmRecord.accountId : crmRecord.recordId);
        const link = parsed.entity === "contact"
          ? await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)}`, [recordId, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)])
          : await client.query(`SELECT module,entity,data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)}`, [recordId, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
        const linkedData = link.rows[0]?.data as Record<string, unknown> | undefined;
        const validLink = parsed.entity === "contact" ? linkedData?.type === "Customer" : (link.rows[0]?.module === "books" && linkedData?.type === "Customer") || (link.rows[0]?.module === "crm" && link.rows[0]?.entity === "deal");
        if (!validLink || !linkedData) throw Object.assign(new Error("CRM links must point to an account or deal in this workspace."), { statusCode: 400, code: "INVALID_CRM_LINK" });
        validated = { ...crmRecord, ...(parsed.entity === "contact" ? { account: String(linkedData.name) } : { record: String(linkedData.name ?? linkedData.number ?? "Linked record") }) };
      }
      if (parsed.module === "books" && parsed.entity === "invoice") { const number = `INV-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`; validated = { ...validated, number }; }
      if (parsed.module === "books" && parsed.entity === "estimate") { const number = `EST-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`; validated = { ...validated, number, status: "Draft" }; }
      if (parsed.module === "books" && parsed.entity === "expense" && !validated.number) { const number = `EXP-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`; validated = { ...validated, number }; }
      if (parsed.module === "inventory" && parsed.entity === "purchaseOrder") { const number = `PO-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`; validated = { ...validated, number }; }
      if (parsed.module === "books" && parsed.entity === "payment") {
        const payment = validated as Record<string, unknown>;
        const partyResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL`, [payment.partyId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        const partyData = partyResult.rows[0]?.data as Record<string, unknown> | undefined;
        const expectedPartyType = payment.direction === "received" ? "Customer" : "Vendor";
        if (!partyData || partyData.type !== expectedPartyType || partyData.name !== payment.party) throw Object.assign(new Error("Payment party does not match the selected customer/vendor record."), { statusCode: 400, code: "INVALID_PARTY" });
        if (payment.invoiceId) {
          const invoiceResult = await client.query(`SELECT id::text,data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='invoice' AND deleted_at IS NULL FOR UPDATE`, [payment.invoiceId, tenant.scope.organisationId, tenant.scope.workspaceId]);
          const invoiceRow = invoiceResult.rows[0]; const invoice = invoiceRow?.data as Record<string, unknown> | undefined;
          if (!invoiceRow || !invoice || invoice.customerId !== payment.partyId) throw Object.assign(new Error("The selected invoice does not belong to this customer and workspace."), { statusCode: 400, code: "INVALID_ALLOCATION" });
          if (!["Sent", "Partially paid", "Overdue"].includes(String(invoice.status))) throw Object.assign(new Error("Only a sent, partially paid or overdue invoice can accept a receipt."), { statusCode: 409, code: "INVALID_ALLOCATION_STATE" });
          const amountMinor = parseMoneyToMinor(String(payment.amount)); const totalMinor = parseMoneyToMinor(String(invoice.total)); const priorPaidMinor = parseMoneyToMinor(String(invoice.paid ?? "0.00"));
          if (amountMinor > totalMinor - priorPaidMinor) throw Object.assign(new Error("Receipt exceeds the remaining invoice balance."), { statusCode: 400, code: "OVERPAYMENT" });
          const nextPaidMinor = priorPaidMinor + amountMinor; const nextStatus = nextPaidMinor === totalMinor ? "Paid" : "Partially paid";
          if (!canTransitionInvoice(String(invoice.status) as never, nextStatus as never)) throw Object.assign(new Error("Invalid invoice payment transition."), { statusCode: 409, code: "INVALID_TRANSITION" });
          const nextInvoice = { ...invoice, paid: formatMinorUnits(nextPaidMinor), status: nextStatus };
          await client.query(`UPDATE business_records SET data=$1::jsonb,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6`, [JSON.stringify(nextInvoice), tenant.membership.userId, payment.invoiceId, tenant.scope.organisationId, tenant.scope.workspaceId, invoiceRow.version]);
          await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "payment_allocated", "books", "invoice", String(payment.invoiceId), `Allocated ${String(payment.amount)} to invoice ${String(invoice.number ?? payment.invoiceId)}`, request.requestId);
        }
      }
      if (parsed.module === "inventory" && parsed.entity === "stockMovement") {
        const movement = validated as Record<string, unknown>;
        const itemResult = await client.query(`SELECT data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='item' AND deleted_at IS NULL FOR UPDATE`, [movement.itemId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        const warehouseResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='warehouse' AND deleted_at IS NULL`, [movement.warehouseId, tenant.scope.organisationId, tenant.scope.workspaceId]);
        const itemRow = itemResult.rows[0]; const itemData = itemRow?.data as Record<string, unknown> | undefined;
        const warehouseData = warehouseResult.rows[0]?.data as Record<string, unknown> | undefined;
        if (!itemData || itemData.kind !== "Product") throw Object.assign(new Error("Stock movements require a tracked Inventory product from this workspace."), { statusCode: 400, code: "INVALID_STOCK_ITEM" });
        if (!warehouseData) throw Object.assign(new Error("Stock movement warehouse is not available in this workspace."), { statusCode: 400, code: "INVALID_WAREHOUSE" });
        const oldStock = z.coerce.number().finite().nonnegative().parse(itemData.stock ?? 0); const signedQuantity = z.coerce.number().finite().parse(movement.quantity); const newStock = oldStock + signedQuantity;
        if (newStock < 0) throw Object.assign(new Error("This issue would create negative on-hand stock."), { statusCode: 409, code: "NEGATIVE_STOCK" });
        await client.query(`UPDATE business_records SET data=$1::jsonb,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6`, [JSON.stringify({ ...itemData, stock: newStock }), tenant.membership.userId, movement.itemId, tenant.scope.organisationId, tenant.scope.workspaceId, itemRow.version]);
        validated = { ...movement, item: String(itemData.name), warehouse: String(warehouseData.name), occurredAt: new Date().toISOString() };
        await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "stock_movement", "inventory", "item", String(movement.itemId), `Stock ${String(movement.type)} ${signedQuantity} at ${String(warehouseData.name)}`, request.requestId);
      }
      if (parsed.module === "inventory" && parsed.entity === "warehouse") {
        const duplicate = await client.query(`SELECT 1 FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='inventory' AND entity='warehouse' AND deleted_at IS NULL AND lower(data->>'code')=lower($3) LIMIT 1`, [tenant.scope.organisationId, tenant.scope.workspaceId, validated.code]);
        if (duplicate.rows.length) throw Object.assign(new Error("That warehouse code is already used in this workspace."), { statusCode: 409, code: "DUPLICATE_WAREHOUSE_CODE" });
      }
      const generatedKey = parsed.module === "books" && ["invoice", "estimate", "expense", "bill"].includes(parsed.entity) ? String(validated.number) : parsed.module === "inventory" && parsed.entity === "purchaseOrder" ? String(validated.number) : null;
      const inserted = await client.query(`INSERT INTO business_records (organisation_id, workspace_id, branch_id, module, entity, record_key, data, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$8) RETURNING id::text, module, entity, record_key AS "recordKey", data, version, created_at AS "createdAt", updated_at AS "updatedAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, parsed.branchId ?? tenant.scope.branchId ?? null, parsed.module, parsed.entity, parsed.recordKey ?? generatedKey, JSON.stringify(validated), tenant.membership.userId]);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "created", parsed.module, parsed.entity, inserted.rows[0]!.id, `Created ${parsed.entity}` , request.requestId);
      return inserted.rows[0];
    });
    response.status(201).json({ data: { ...result, data: maskSensitiveData(result.data, tenant.membership.permissions) } });
  } catch (error) { next(error); }
});

app.post("/api/v1/inventory/transfers", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "inventory:create");
    const input = validateStockTransfer(request.body);
    const movements = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const itemResult = await client.query(`SELECT data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='item' AND deleted_at IS NULL FOR UPDATE`, [input.itemId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const sourceResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='warehouse' AND deleted_at IS NULL`, [input.fromWarehouseId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const destinationResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='warehouse' AND deleted_at IS NULL`, [input.toWarehouseId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const itemRow = itemResult.rows[0]; const item = itemRow?.data as Record<string, unknown> | undefined; const source = sourceResult.rows[0]?.data as Record<string, unknown> | undefined; const destination = destinationResult.rows[0]?.data as Record<string, unknown> | undefined;
      if (!item || item.kind !== "Product" || !source || !destination) throw Object.assign(new Error("Transfer item and both warehouses must be active in this workspace."), { statusCode: 400, code: "INVALID_TRANSFER_TARGET" });
      const deltas = ensureTransferAvailable(Number(item.stock ?? 0), input.quantity);
      const reference = input.reference || `TRF-${crypto.randomUUID().slice(0, 10).toUpperCase()}`; const occurredAt = new Date().toISOString();
      const insertMovement = async (warehouseId: string, warehouseName: string, type: "transfer_out" | "transfer_in", quantity: number) => {
        const data = { itemId: input.itemId, warehouseId, item: String(item.name), warehouse: warehouseName, type, quantity, reference, reason: input.reason, occurredAt };
        const result = await client.query(`INSERT INTO business_records (organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES ($1,$2,$3,'inventory','stockMovement',$4,$5::jsonb,$6,$6) RETURNING id::text,module,entity,record_key AS "recordKey",data,version,created_at AS "createdAt",updated_at AS "updatedAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.scope.branchId ?? null, `${reference}-${type}`, JSON.stringify(data), tenant.membership.userId]); return result.rows[0];
      };
      const pair = [await insertMovement(input.fromWarehouseId, String(source.name), "transfer_out", deltas.sourceDelta), await insertMovement(input.toWarehouseId, String(destination.name), "transfer_in", deltas.destinationDelta)];
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "stock_transfer", "inventory", "item", input.itemId, `Transferred ${input.quantity} units from ${String(source.name)} to ${String(destination.name)}`, request.requestId);
      return pair;
    });
    response.status(201).json({ data: movements });
  } catch (error) { next(error); }
});

app.post("/api/v1/inventory/purchase-orders/:id/receive", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "inventory:create");
    const orderId = z.string().uuid().parse(request.params.id); const input = z.object({ quantity: z.number().positive().max(1_000_000), reference: z.string().trim().max(120).optional() }).parse(request.body);
    const movement = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const orderResult = await client.query(`SELECT id::text,data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='purchaseOrder' AND deleted_at IS NULL FOR UPDATE`, [orderId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const orderRow = orderResult.rows[0]; const order = orderRow?.data as Record<string, unknown> | undefined;
      if (!orderRow || !order) throw Object.assign(new Error("Purchase order not found."), { statusCode: 404, code: "NOT_FOUND" });
      const remaining = Number(order.ordered) - Number(order.received ?? 0);
      if (!Number.isFinite(remaining) || input.quantity > remaining || order.status === "Received") throw Object.assign(new Error("Receipt quantity exceeds the remaining purchase-order quantity."), { statusCode: 409, code: "RECEIPT_OVERFLOW" });
      const itemId = z.string().uuid().parse(order.itemId); const warehouseId = z.string().uuid().parse(order.warehouseId);
      const itemResult = await client.query(`SELECT data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='item' AND deleted_at IS NULL FOR UPDATE`, [itemId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const warehouseResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='inventory' AND entity='warehouse' AND deleted_at IS NULL`, [warehouseId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const itemRow = itemResult.rows[0]; const item = itemRow?.data as Record<string, unknown> | undefined; const warehouse = warehouseResult.rows[0]?.data as Record<string, unknown> | undefined;
      if (!item || item.kind !== "Product" || !warehouse) throw Object.assign(new Error("Purchase order item or receiving warehouse is not active in this workspace."), { statusCode: 409, code: "INVALID_RECEIPT_TARGET" });
      const currentStock = z.coerce.number().nonnegative().finite().parse(item.stock ?? 0); const received = Number(order.received ?? 0) + input.quantity; const nextOrder = { ...order, received, status: received >= Number(order.ordered) ? "Received" : "Part received" };
      await client.query(`UPDATE business_records SET data=$1::jsonb,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6`, [JSON.stringify({ ...item, stock: currentStock + input.quantity }), tenant.membership.userId, itemId, tenant.scope.organisationId, tenant.scope.workspaceId, itemRow.version]);
      await client.query(`UPDATE business_records SET data=$1::jsonb,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6`, [JSON.stringify(nextOrder), tenant.membership.userId, orderId, tenant.scope.organisationId, tenant.scope.workspaceId, orderRow.version]);
      const reference = input.reference || `GRN-${crypto.randomUUID().slice(0, 10).toUpperCase()}`; const data = { itemId, warehouseId, item: String(item.name), warehouse: String(warehouse.name), type: "receipt", quantity: input.quantity, reference, reason: `Purchase receipt for ${String(order.number ?? orderId)}`, purchaseOrderId: orderId, occurredAt: new Date().toISOString() };
      const inserted = await client.query(`INSERT INTO business_records (organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES ($1,$2,$3,'inventory','stockMovement',$4,$5::jsonb,$6,$6) RETURNING id::text,module,entity,record_key AS "recordKey",data,version,created_at AS "createdAt",updated_at AS "updatedAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.scope.branchId ?? null, reference, JSON.stringify(data), tenant.membership.userId]);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "received", "inventory", "purchaseOrder", orderId, `Received ${input.quantity} units from ${String(order.number ?? orderId)}`, request.requestId);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "stock_receipt", "inventory", "item", itemId, `Received ${input.quantity} units at ${String(warehouse.name)}`, request.requestId);
      return inserted.rows[0];
    });
    response.status(201).json({ data: movement });
  } catch (error) { next(error); }
});

app.patch("/api/v1/records/:id", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const id = z.string().uuid().parse(request.params.id);
    const body = z.object({ data: z.record(z.unknown()), expectedVersion: z.number().int().positive() }).parse(request.body);
    const old = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const found = await client.query(`SELECT id::text, module, entity, data, version, branch_id::text AS "branchId" FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)} FOR UPDATE`, [id, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
      return found.rows[0];
    });
    if (!old) throw Object.assign(new Error("Record not found."), { statusCode: 404, code: "NOT_FOUND" });
    if (old.branchId && !tenant.membership.branchIds.includes(old.branchId)) throw Object.assign(new Error("Branch access denied."), { statusCode: 403, code: "FORBIDDEN_BRANCH" });
    if (Number(old.version) !== body.expectedVersion) throw Object.assign(new Error("Record has changed; reload before retrying."), { statusCode: 409, code: "VERSION_CONFLICT" });
    const validation = validateUpdateRecord(old.module, old.entity, old.data as Record<string, unknown>, body.data);
    assertTenantPermission(tenant.membership, tenant.scope, validation.requiredPermission);
    const merged = validation.data;
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const updated = await client.query(`UPDATE business_records SET data=$1::jsonb, version=version+1, updated_by=$2, updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6 AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($7::uuid[])) AND ${businessRecordVisibilityPredicate(8)} RETURNING id::text, module, entity, record_key AS "recordKey", data, version, created_at AS "createdAt", updated_at AS "updatedAt"`, [JSON.stringify(merged), tenant.membership.userId, id, tenant.scope.organisationId, tenant.scope.workspaceId, body.expectedVersion, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
      if (!updated.rows[0]) throw Object.assign(new Error("Record has changed; reload before retrying."), { statusCode: 409, code: "VERSION_CONFLICT" });
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "updated", old.module, old.entity, id, `Updated ${old.entity}`, request.requestId);
      return updated.rows[0];
    });
    response.json({ data: { ...result, data: maskSensitiveData(result.data, tenant.membership.permissions) } });
  } catch (error) { next(error); }
});

app.delete("/api/v1/records/:id", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const id = z.string().uuid().parse(request.params.id);
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const result = await client.query(`SELECT module, entity, data, version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)}`, [id, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]); return result.rows[0]; });
    if (!row) throw Object.assign(new Error("Record not found."), { statusCode: 404, code: "NOT_FOUND" });
    assertTenantPermission(tenant.membership, tenant.scope, `${row.module}:delete`);
    if (row.module === "books" && row.entity === "journal" && (row.data as Record<string, unknown>).status === "Posted") throw Object.assign(new Error("Posted journals cannot be deleted."), { statusCode: 409, code: "IMMUTABLE_RECORD" });
    await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const deleted = await client.query(`UPDATE business_records SET deleted_at=now(), updated_at=now(), updated_by=$1, version=version+1 WHERE id=$2 AND organisation_id=$3 AND workspace_id=$4 AND version=$5 AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($6::uuid[])) AND ${businessRecordVisibilityPredicate(7)}`, [tenant.membership.userId, id, tenant.scope.organisationId, tenant.scope.workspaceId, row.version, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]); if (!deleted.rowCount) throw Object.assign(new Error("Record not found."), { statusCode: 404, code: "NOT_FOUND" }); await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "deleted", row.module, row.entity, id, `Soft-deleted ${row.entity}`, request.requestId); });
    response.status(204).end();
  } catch (error) { next(error); }
});

app.post("/api/v1/crm/leads/:id/convert", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "crm:convert");
    assertTenantPermission(tenant.membership, tenant.scope, "crm:update");
    const leadId = z.string().uuid().parse(request.params.id);
    z.object({ confirm: z.literal(true) }).parse(request.body);
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const selected = await client.query(`SELECT id::text,data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='crm' AND entity='lead' AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)} FOR UPDATE`, [leadId, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
      const row = selected.rows[0];
      if (!row) throw Object.assign(new Error("Lead not found."), { statusCode: 404, code: "NOT_FOUND" });
      const lead = row.data as Record<string, unknown>;
      if (lead.status === "Converted" && typeof lead.customerId === "string") return { customerId: lead.customerId, reused: true };
      if (lead.status !== "Qualified") throw Object.assign(new Error("Only a Qualified lead can be converted."), { statusCode: 409, code: "INVALID_CONVERSION_STATE" });
      const accountName = z.string().min(1).max(200).parse(lead.company);
      let customerId: string | undefined;
      const existing = await client.query(`SELECT id::text FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='books' AND entity='party' AND data->>'sourceLeadId'=$3 AND deleted_at IS NULL LIMIT 1`, [tenant.scope.organisationId, tenant.scope.workspaceId, leadId]);
      if (existing.rows[0]) customerId = String(existing.rows[0].id);
      else {
        const party = { type: "Customer", name: accountName, contactName: String(lead.name ?? ""), email: String(lead.email ?? ""), phone: String(lead.phone ?? ""), gstin: String(lead.gstin ?? ""), city: String(lead.city ?? ""), balance: "0.00", paymentTerms: "Net 30", sourceLeadId: leadId };
        const inserted = await client.query(`INSERT INTO business_records (organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES ($1,$2,$3,'books','party',$4,$5::jsonb,$6,$6) RETURNING id::text`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.scope.branchId ?? null, `LEAD-${leadId.slice(0,8)}`, JSON.stringify(party), tenant.membership.userId]);
        customerId = inserted.rows[0]!.id;
        await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "created", "books", "party", customerId!, `Created customer from qualified lead ${String(lead.name ?? leadId)}`, request.requestId);
      }
      const converted = { ...lead, status: "Converted", customerId };
      await client.query(`UPDATE business_records SET data=$1::jsonb,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6`, [JSON.stringify(converted), tenant.membership.userId, leadId, tenant.scope.organisationId, tenant.scope.workspaceId, row.version]);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "converted", "crm", "lead", leadId, `Converted qualified lead ${String(lead.name ?? leadId)} to customer`, request.requestId);
      return { customerId, reused: false };
    }, "SERIALIZABLE");
    response.status(result.reused ? 200 : 201).json({ data: result, message: result.reused ? "Lead conversion already completed." : "Qualified lead converted to a Books customer." });
  } catch (error) { next(error); }
});

app.post("/api/v1/crm/deals/:id/handoff", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "crm:handoff");
    assertTenantPermission(tenant.membership, tenant.scope, "crm:update");
    const dealId = z.string().uuid().parse(request.params.id);
    z.object({ confirm: z.literal(true), createDraftInvoice: z.literal(true) }).parse(request.body);
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const selected = await client.query(`SELECT id::text, data, version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='crm' AND entity='deal' AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)} FOR UPDATE`, [dealId, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
      const dealRow = selected.rows[0];
      if (!dealRow) throw Object.assign(new Error("Deal not found."), { statusCode: 404, code: "NOT_FOUND" });
      const deal = dealRow.data as Record<string, unknown>;
      if (deal.stage !== "Won") throw Object.assign(new Error("Only a Won deal can be handed off."), { statusCode: 409, code: "INVALID_HANDOFF_STATE" });
      const existingInvoice = await client.query(`SELECT id::text, data FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='books' AND entity='invoice' AND data->>'sourceDealId'=$3 AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)} LIMIT 1`, [tenant.scope.organisationId, tenant.scope.workspaceId, dealId, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
      if (existingInvoice.rows[0]) return { customerId: String((existingInvoice.rows[0].data as Record<string, unknown>).customerId), invoice: { ...existingInvoice.rows[0], data: maskSensitiveData(existingInvoice.rows[0].data, tenant.membership.permissions) }, reused: true };
      const accountName = z.string().min(1).max(200).parse(deal.account);
      const foundCustomer = await client.query(`SELECT id::text, data FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='books' AND entity='party' AND lower(data->>'name')=lower($3) AND data->>'type'='Customer' AND deleted_at IS NULL AND (branch_id IS NULL OR branch_id=ANY($4::uuid[])) AND ${businessRecordVisibilityPredicate(5)} LIMIT 1 FOR UPDATE`, [tenant.scope.organisationId, tenant.scope.workspaceId, accountName, tenant.membership.branchIds, ...businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email)]);
      let customerId = foundCustomer.rows[0]?.id as string | undefined;
      if (!customerId) {
        const partyData = { type: "Customer", name: accountName, email: "", phone: "", gstin: "", city: "", balance: "0.00", paymentTerms: "Net 30", sourceDealId: dealId };
        const insertedParty = await client.query(`INSERT INTO business_records (organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES ($1,$2,$3,'books','party',$4,$5::jsonb,$6,$6) RETURNING id::text`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.scope.branchId ?? null, `CRM-${dealId.slice(0,8)}`, JSON.stringify(partyData), tenant.membership.userId]);
        customerId = insertedParty.rows[0]!.id;
        await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "created", "books", "party", customerId!, `Created customer from CRM deal ${String(deal.name ?? dealId)}`, request.requestId);
      } else customerId = String(customerId);
      const amount = z.coerce.number().positive().finite().parse(deal.value);
      const settingsResult = await client.query(`SELECT settings FROM organisation_settings WHERE organisation_id=$1 AND workspace_id=$2`, [tenant.scope.organisationId, tenant.scope.workspaceId]);
      const settings = (settingsResult.rows[0]?.settings ?? {}) as Record<string, unknown>;
      const taxRate = z.coerce.number().min(0).max(100).catch(18).parse(settings.defaultGstRate ?? 18);
      const date = new Date(); const due = new Date(date); due.setUTCDate(due.getUTCDate() + 30);
      const invoiceNumber = `DRAFT-${date.getUTCFullYear()}-${dealId.slice(0,8).toUpperCase()}`;
      const invoiceData = validateCreateRecord("books", "invoice", { number: invoiceNumber, customerId, customer: accountName, sourceDealId: dealId, issuedOn: date.toISOString().slice(0,10), dueOn: due.toISOString().slice(0,10), lines: [{ description: String(deal.name ?? "Services"), quantity: 1, unitPrice: amount.toFixed(2), taxRate, taxType: String(settings.taxMode ?? "CGST_SGST") === "IGST" ? "IGST" : "CGST_SGST" }] });
      const insertedInvoice = await client.query(`INSERT INTO business_records (organisation_id,workspace_id,branch_id,module,entity,record_key,data,created_by,updated_by) VALUES ($1,$2,$3,'books','invoice',$4,$5::jsonb,$6,$6) RETURNING id::text, data, version, created_at AS "createdAt", updated_at AS "updatedAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.scope.branchId ?? null, invoiceNumber, JSON.stringify(invoiceData), tenant.membership.userId]);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "created", "books", "invoice", insertedInvoice.rows[0]!.id, `Created draft invoice for won CRM deal ${String(deal.name ?? dealId)}`, request.requestId);
      return { customerId, invoice: { ...insertedInvoice.rows[0], data: maskSensitiveData(insertedInvoice.rows[0]!.data, tenant.membership.permissions) }, reused: false };
    }, "SERIALIZABLE");
    response.status(result.reused ? 200 : 201).json({ data: result, message: result.reused ? "Handoff already completed; existing invoice returned." : "Customer and draft invoice created." });
  } catch (error) { next(error); }
});

app.get("/api/v1/search", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const q = searchSchema.parse(request.query.q);
    const allowed = [...modules].filter(module => allowsTenantPermission(tenant.membership, tenant.scope, `${module}:read`));
    const cursor = parseCursor(request.query.cursor ? String(request.query.cursor) : undefined);
    const limit = pageSizeSchema.parse(request.query.limit);
    const canReadPayroll = allowsTenantPermission(tenant.membership, tenant.scope, "people:payroll-read");
    const scopeParameters = businessRecordVisibilityParameters(tenant.membership, requireAuth(request).email);
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text, module, entity, record_key AS "recordKey", data, updated_at AS "updatedAt" FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module=ANY($3::text[]) AND deleted_at IS NULL AND public.soho_searchable_json(data,$18::text[])::text ILIKE $4 AND (branch_id IS NULL OR branch_id = ANY($5::uuid[])) AND ($6::timestamptz IS NULL OR (updated_at,id) < ($6::timestamptz,$7::uuid)) AND ${businessRecordVisibilityPredicate(9)} AND ($17::boolean OR entity <> 'payrollLite') ORDER BY updated_at DESC,id DESC LIMIT $8`, [tenant.scope.organisationId, tenant.scope.workspaceId, allowed, `%${escapeLike(q)}%`, tenant.membership.branchIds, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1, ...scopeParameters, canReadPayroll, tenant.membership.permissions])).rows);
    const pageRows = rows.slice(0, limit);
    response.json({ data: pageRows.map(row => ({ ...row, data: maskSensitiveData(row.data, tenant.membership.permissions) })), nextCursor: rows.length > limit ? makeCursor(pageRows.at(-1)!.updatedAt, pageRows.at(-1)!.id) : null, limit });
  } catch (error) { next(error); }
});

app.get("/api/v1/audit", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "audit:read");
    response.setHeader("Cache-Control", "no-store, private");
    const input = auditSearchSchema.parse({ q: request.query.q, action: request.query.action, module: request.query.module, entity: request.query.entity });
    const limit = pageSizeSchema.parse(request.query.limit);
    const cursor = parseCursor(request.query.cursor ? String(request.query.cursor) : undefined);
    const q = input.q ?? null;
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text, actor_user_id::text AS "actorUserId", action, module, entity, record_id::text AS "recordId", summary, occurred_at AS "occurredAt" FROM audit_events WHERE organisation_id=$1 AND workspace_id=$2 AND ($3::text IS NULL OR to_tsvector('simple',coalesce(action,'') || ' ' || coalesce(module,'') || ' ' || coalesce(entity,'') || ' ' || coalesce(summary,'')) @@ plainto_tsquery('simple',$3) OR concat_ws(' ',action,module,entity,summary,actor_user_id::text) ILIKE $4 ESCAPE '\\') AND ($5::text IS NULL OR action=$5) AND ($6::text IS NULL OR module=$6) AND ($7::text IS NULL OR entity=$7) AND ($8::timestamptz IS NULL OR (occurred_at,id) < ($8::timestamptz,$9::uuid)) ORDER BY occurred_at DESC,id DESC LIMIT $10`, [tenant.scope.organisationId, tenant.scope.workspaceId, q, q ? `%${escapeLike(q)}%` : null, input.action ?? null, input.module ?? null, input.entity ?? null, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1])).rows);
    const pageRows = rows.slice(0, limit);
    response.json({ data: pageRows, nextCursor: rows.length > limit ? makeCursor(pageRows.at(-1)!.occurredAt, pageRows.at(-1)!.id) : null, limit });
  } catch (error) { next(error); }
});

app.get("/api/v1/audit/export", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertTenantPermission(tenant.membership, tenant.scope, "audit:read");
    const input = auditSearchSchema.parse({ q: request.query.q, action: request.query.action, module: request.query.module, entity: request.query.entity });
    const q = input.q ?? null;
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const rows = (await client.query(`SELECT id::text, actor_user_id::text AS "actorUserId", action, module, entity, record_id::text AS "recordId", summary, occurred_at AS "occurredAt" FROM audit_events WHERE organisation_id=$1 AND workspace_id=$2 AND ($3::text IS NULL OR to_tsvector('simple',coalesce(action,'') || ' ' || coalesce(module,'') || ' ' || coalesce(entity,'') || ' ' || coalesce(summary,'')) @@ plainto_tsquery('simple',$3) OR concat_ws(' ',action,module,entity,summary,actor_user_id::text) ILIKE $4 ESCAPE '\\') AND ($5::text IS NULL OR action=$5) AND ($6::text IS NULL OR module=$6) AND ($7::text IS NULL OR entity=$7) ORDER BY occurred_at DESC,id DESC LIMIT 10000`, [tenant.scope.organisationId, tenant.scope.workspaceId, q, q ? `%${escapeLike(q)}%` : null, input.action ?? null, input.module ?? null, input.entity ?? null])).rows;
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "exported", "identity", "audit_history", null, `Exported ${rows.length} audit history entries`, request.requestId);
      return rows;
    });
    const csv = [["id", "actorUserId", "action", "module", "entity", "recordId", "summary", "occurredAt"], ...result.map(row => [row.id, row.actorUserId, row.action, row.module, row.entity, row.recordId, row.summary, row.occurredAt])].map(columns => columns.map(csvCell).join(",")).join("\r\n");
    response.setHeader("Cache-Control", "no-store, private");
    response.status(200).type("text/csv").setHeader("Content-Disposition", 'attachment; filename="audit-history.csv"').send(csv);
  } catch (error) { next(error); }
});

app.post("/api/v1/exports/log", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const input = z.object({ module: z.enum(["books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "reports", "calendar", "files"]), rowCount: z.number().int().min(1).max(10000) }).strict().parse(request.body);
    assertTenantPermission(tenant.membership, tenant.scope, `${input.module}:read`);
    assertTenantPermission(tenant.membership, tenant.scope, `${input.module}:export`);
    await withTenant(tenant.membership, tenant.scope, async ({ client }) => writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "exported", input.module, "business_records", null, `Exported ${input.rowCount} ${input.module} rows`, request.requestId));
    response.setHeader("Cache-Control", "no-store, private");
    response.json({ success: true });
  } catch (error) { next(error); }
});

app.get("/api/v1/settings", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "settings:read");
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => client.query(`SELECT settings, version, updated_at AS "updatedAt" FROM organisation_settings WHERE organisation_id=$1 AND workspace_id=$2`, [tenant.scope.organisationId, tenant.scope.workspaceId]));
    response.json({ data: result.rows[0]?.settings ?? { currency: "INR", timeZone: "Asia/Kolkata", gstEnabled: true, defaultGstRate: 18, taxMode: "CGST_SGST", financialYearStartMonth: 4 }, version: Number(result.rows[0]?.version ?? 1) });
  } catch (error) { next(error); }
});
app.patch("/api/v1/settings", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertTenantPermission(tenant.membership, tenant.scope, "settings:update");
    const settings = settingsSchema.parse(request.body.settings); const expectedVersion = z.number().int().positive().parse(request.body.expectedVersion);
    const allowedKeys = new Set(["legalName", "registeredAddress", "currency", "timeZone", "gstEnabled", "gstin", "placeOfSupply", "defaultGstRate", "taxMode", "financialYearStartMonth", "invoicePrefix", "dateFormat"]);
    if (Object.keys(settings).some(key => !allowedKeys.has(key))) throw Object.assign(new Error("Unsupported setting key."), { statusCode: 400, code: "INVALID_SETTING" });
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const current = await client.query("SELECT settings, version FROM organisation_settings WHERE organisation_id=$1 AND workspace_id=$2 FOR UPDATE", [tenant.scope.organisationId, tenant.scope.workspaceId]);
      const previous = current.rows[0]; const currentVersion = Number(previous?.version ?? 1);
      if (currentVersion !== expectedVersion) throw Object.assign(new Error("Settings have changed; reload before retrying."), { statusCode: 409, code: "VERSION_CONFLICT" });
      const merged = { ...(previous?.settings ?? {}), ...settings };
      const upsert = await client.query(`INSERT INTO organisation_settings (organisation_id,workspace_id,settings,version,updated_by) VALUES ($1,$2,$3::jsonb,1,$4) ON CONFLICT (organisation_id,workspace_id) DO UPDATE SET settings=EXCLUDED.settings,version=organisation_settings.version+1,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING settings,version`, [tenant.scope.organisationId, tenant.scope.workspaceId, JSON.stringify(merged), tenant.membership.userId]);
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "updated", "settings", "organisation_settings", null, "Updated organisation settings", request.requestId);
      return upsert.rows[0];
    });
    response.json({ data: result.settings, version: result.version });
  } catch (error) { next(error); }
});

app.get("/api/v1/modules", authenticate, requireTenant, (request, response) => { const tenant = request.tenant!; response.json({ data: [...modules].filter(module => allowsTenantPermission(tenant.membership, tenant.scope, `${module}:read`)) }); });

app.use((request, response) => response.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found.", requestId: request.requestId } }));
app.use((error: unknown, request: Request, response: Response, _next: NextFunction) => {
  const err = error as Error & { statusCode?: number; code?: string; issues?: unknown };
  const statusCode = error instanceof z.ZodError ? 400 : err.statusCode ?? 500;
  if (statusCode >= 500) console.error("[soho-api] request failed", { requestId: request.requestId, error: err.message });
  response.status(statusCode).json({ error: { code: error instanceof z.ZodError ? "VALIDATION_ERROR" : err.code ?? "INTERNAL_ERROR", message: statusCode >= 500 ? "An unexpected server error occurred." : err.message, requestId: request.requestId, ...(error instanceof z.ZodError ? { details: error.issues } : {}) } });
});

async function writeAudit(client: import("pg").PoolClient, organisationId: string, workspaceId: string, actorId: string, action: string, module: string, entity: string, recordId: string | null, summary: string, requestId?: string): Promise<void> {
  await client.query("INSERT INTO audit_events (organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [organisationId, workspaceId, actorId, action, module, entity, recordId, summary.slice(0, 300), requestId ?? null]);
}
function escapeLike(value: string) { return value.replace(/[\\%_]/g, character => `\\${character}`); }
function csvCell(value: unknown): string {
  let text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function isHealthProbe(path: string): boolean { return new Set(["/health", "/api/health", "/api/v1/health", "/ready", "/api/ready", "/api/v1/ready", "/health/live", "/api/v1/health/live", "/health/ready", "/api/v1/health/ready", "/health/capabilities", "/api/v1/health/capabilities"]).has(path); }

async function reauthenticateMemberAction(request: Request, currentPassword: string, otp?: string): Promise<void> { const user = requireAuth(request); if (!await verifyAccountPassword(user.userId, user.email, currentPassword, otp)) throw Object.assign(new Error("Current password and authenticator code are required for this security-sensitive action."), { statusCode: 401, code: "REAUTHENTICATION_FAILED" }); }
function assertAssignableBranches(tenant: NonNullable<Request["tenant"]>, branchIds: string[]): void { const allowed = tenant.membership.branchIds; if (branchIds.some(id => !allowed.includes(id))) throw Object.assign(new Error("Assigned branches must remain within your branch scope."), { statusCode: 403, code: "FORBIDDEN_BRANCH" }); }
function optionalAuthenticate(request: Request, response: Response, next: NextFunction): void {
  const hasAccessCredential = request.headers.authorization?.startsWith("Bearer ") || Boolean(request.cookies?.[ACCESS_COOKIE_NAME]);
  if (hasAccessCredential) { void authenticate(request, response, next); return; }
  next();
}
async function validateCreate(module: string, entity: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
  return validateCreateRecord(module, entity, data);
}

async function redactExpiredSecurityEventIps(): Promise<void> {
  try { await pool.query("SELECT public.soho_redact_security_event_ips()"); }
  catch (error) { console.error("[soho-api] security IP retention cleanup failed", error instanceof Error ? error.message : "unknown error"); }
}
void redactExpiredSecurityEventIps();
const securityIpCleanupTimer = setInterval(() => void redactExpiredSecurityEventIps(), 6 * 60 * 60 * 1000);
securityIpCleanupTimer.unref();

const httpServer = createServer(app);
attachRealtimeGateway(httpServer);
const shutdown = async (signal: string) => {
  console.info(`[soho-api] ${signal} received; shutting down`);
  clearInterval(securityIpCleanupTimer);
  closeAllRealtimeConnections();
  await new Promise<void>(resolveClose => httpServer.close(() => resolveClose()));
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown("SIGINT")); process.once("SIGTERM", () => void shutdown("SIGTERM"));
httpServer.listen(port, "0.0.0.0", () => console.info(`[soho-api] listening on configured port ${port}`));
