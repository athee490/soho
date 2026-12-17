import type { NextFunction, Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { z } from "zod";
import { findMembership, pool } from "./db.js";
import { assertScope, type AuthMembership, type RequestedScope } from "./authz.js";
import { verifyTotp } from "./mfa.js";

const COOKIE_NAME = "soho_session";
const JWT_ISSUER = "soho-one";
const JWT_AUDIENCE = "soho-one-web";
const secret = () => {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw Object.assign(new Error("JWT_SECRET must contain at least 32 characters."), { statusCode: 500, code: "MISCONFIGURED_SECRET" });
  return value;
};
const loginSchema = z.object({ email: z.string().email().max(320), password: z.string().min(1).max(256), otp: z.string().regex(/^\d{6}$/).optional() });
const uuidSchema = z.string().uuid();

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; jti: string; email: string; name: string };
      tenant?: { membership: AuthMembership; scope: RequestedScope };
      requestId?: string;
    }
  }
}

function tokenFromRequest(request: Request): string | undefined {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7);
  return request.cookies?.[COOKIE_NAME];
}

export async function authenticate(request: Request, _response: Response, next: NextFunction): Promise<void> {
  try {
    const token = tokenFromRequest(request);
    if (!token) throw Object.assign(new Error("Authentication required."), { statusCode: 401, code: "UNAUTHENTICATED" });
    const payload = jwt.verify(token, secret(), { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, algorithms: ["HS256"] }) as JwtPayload;
    if (typeof payload.sub !== "string" || typeof payload.jti !== "string") throw Object.assign(new Error("Invalid session token."), { statusCode: 401, code: "INVALID_SESSION" });
    const session = await pool.query<{ email: string; name: string; active: boolean }>("SELECT * FROM soho_session_user($1,$2)", [payload.jti, payload.sub]);
    const row = session.rows[0];
    if (!row?.active) throw Object.assign(new Error("Session expired or revoked."), { statusCode: 401, code: "SESSION_REVOKED" });
    request.auth = { userId: payload.sub, jti: payload.jti, email: row.email, name: row.name };
    next();
  } catch (error) { next(error); }
}

export async function requireTenant(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    if (!request.auth) throw Object.assign(new Error("Authentication required."), { statusCode: 401, code: "UNAUTHENTICATED" });
    const organisationId = uuidSchema.parse(request.header("x-organisation-id"));
    const workspaceId = uuidSchema.parse(request.header("x-workspace-id"));
    const rawBranchId = request.header("x-branch-id");
    const branchId = rawBranchId ? uuidSchema.parse(rawBranchId) : undefined;
    const membership = await findMembership(request.auth.userId, organisationId, workspaceId);
    if (!membership) throw Object.assign(new Error("Active organisation membership was not found."), { statusCode: 403, code: "FORBIDDEN_SCOPE" });
    const scope = { organisationId, workspaceId, ...(branchId ? { branchId } : {}) };
    assertScope(membership, scope);
    request.tenant = { membership, scope };
    if (branchId && membership.branchIds.length > 0 && !membership.branchIds.includes(branchId)) {
      response.status(403).json({ error: { code: "FORBIDDEN_BRANCH", message: "Branch access denied.", requestId: request.requestId } });
      return;
    }
    next();
  } catch (error) { next(error); }
}

export async function login(input: unknown): Promise<{ user: { id: string; email: string; name: string }; token: string; expiresAt: Date }> {
  const credentials = loginSchema.parse(input);
  const result = await pool.query<{ id: string; email: string; name: string; password_hash: string; active: boolean; mfa_enabled: boolean; mfa_secret: string | null }>("SELECT * FROM soho_login_user($1)", [credentials.email.toLowerCase()]);
  const user = result.rows[0];
  const passwordOk = user ? await bcrypt.compare(credentials.password, user.password_hash) : await bcrypt.compare(credentials.password, "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid").catch(() => false);
  if (!user?.active || !passwordOk) throw Object.assign(new Error("Email or password is incorrect."), { statusCode: 401, code: "INVALID_CREDENTIALS" });
  if (user.mfa_enabled && (!credentials.otp || !user.mfa_secret || !verifyTotp(user.mfa_secret, credentials.otp))) throw Object.assign(new Error("A valid authenticator code is required."), { statusCode: 401, code: "MFA_REQUIRED" });
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
  const token = jwt.sign({}, secret(), { subject: user.id, jwtid: jti, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, algorithm: "HS256", expiresIn: "12h" });
  await pool.query("SELECT soho_create_session($1,$2,$3)", [user.id, jti, expiresAt]);
  return { user: { id: user.id, email: user.email, name: user.name }, token, expiresAt };
}

export function setSessionCookie(response: Response, token: string, expiresAt: Date): void {
  response.cookie(COOKIE_NAME, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", expires: expiresAt });
}

export async function revokeCurrentSession(request: Request, response: Response): Promise<void> {
  if (request.auth) await pool.query("SELECT soho_revoke_session($1,$2)", [request.auth.jti, request.auth.userId]);
  response.clearCookie(COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" });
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
