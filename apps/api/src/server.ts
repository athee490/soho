import "dotenv/config";
import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { z } from "zod";
import { assertPermission, ROLE_PERMISSIONS, type ModuleKey } from "./authz.js";
import { authenticate, enforceTrustedOrigin, login, requireAuth, requireTenant, revokeCurrentSession, setSessionCookie } from "./auth.js";
import { healthQuery, pool, withTenant } from "./db.js";
import { calculateInvoiceTotals, canTransitionInvoice, formatMinorUnits, parseMoneyToMinor } from "@soho/contracts/business";
import { ensureTransferAvailable, validateCreateRecord, validateStockTransfer } from "./record-rules.js";
import { createFixedWindowLimiter } from "./rate-limit.js";
import { validateUpdateRecord } from "./update-rules.js";
import { makeCursor, pageSizeSchema, parseCursor } from "./pagination.js";
import { probeCapabilities, systemHealth } from "./health.js";
import { digestInvitationToken, issueInvitationToken } from "./invitations.js";
import { getObject, putObject } from "./storage.js";

const app = express();
const port = Number(process.env.PORT ?? 8080);
const modules = new Set<ModuleKey>(["home", "books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "reports", "calendar", "files", "settings"]);
const allowedEntities: Record<string, readonly string[]> = { books: ["party", "item", "invoice", "estimate", "bill", "expense", "payment", "journal"], crm: ["lead", "contact", "account", "deal", "activity"], people: ["employee", "department", "attendance", "leaveRequest", "payrollLite"], inventory: ["item", "warehouse", "purchaseOrder", "stockMovement", "stockAdjustment", "stockTransfer"], desk: ["ticket", "comment"], projects: ["project", "milestone", "task", "timeEntry"], cliq: ["channel", "message"], mail: ["mailMessage", "attachment"], files: ["file"] };
const recordSchema = z.object({ module: z.enum(["books", "crm", "people", "inventory", "desk", "projects", "cliq", "mail", "files"]), entity: z.string().min(1).max(80), recordKey: z.string().max(160).optional(), branchId: z.string().uuid().nullable().optional(), data: z.record(z.unknown()), expectedVersion: z.number().int().positive().optional() });
const searchSchema = z.string().trim().min(2).max(120);
const settingsSchema = z.record(z.unknown()).refine(value => Object.keys(value).length <= 100, "Too many settings fields.");

app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
app.use((request, response, next) => { request.requestId = request.header("x-request-id")?.slice(0, 100) || crypto.randomUUID(); response.setHeader("X-Request-Id", request.requestId); next(); });
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"], fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"], imgSrc: ["'self'", "data:", "blob:"], scriptSrc: ["'self'"], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"] } }, crossOriginEmbedderPolicy: false }));
const allowedOrigins = (process.env.APP_ORIGINS ?? "http://localhost:5173,http://localhost:3000").split(",").map(value => value.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => { if (!origin || allowedOrigins.includes(origin)) callback(null, true); else callback(new Error("Origin not permitted by CORS.")); }, credentials: true, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "X-Organisation-Id", "X-Workspace-Id", "X-Branch-Id", "If-Match", "X-Request-Id"] }));
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT ?? "1mb", strict: true }));
app.use("/api/v1/files/upload", express.raw({ type: "application/octet-stream", limit: process.env.FILE_UPLOAD_LIMIT ?? "25mb" }));
app.use(cookieParser());
app.use(enforceTrustedOrigin);

const healthHandler = (_request: Request, response: Response) => response.json({ status: "ok", service: "soho-one-api", time: new Date().toISOString() });
const readinessHandler = async (_request: Request, response: Response) => { try { const db = await healthQuery(); response.json({ status: "ready", database: "ok", time: db.now }); } catch { response.status(503).json({ status: "not_ready", database: "unavailable" }); } };
app.get(["/health", "/api/health", "/api/v1/health"], healthHandler);
app.get(["/ready", "/api/ready", "/api/v1/ready"], readinessHandler);
app.get(["/health/live", "/api/v1/health/live"], healthHandler);
app.get(["/health/ready", "/api/v1/health/ready"], readinessHandler);
app.get(["/health/capabilities", "/api/v1/health/capabilities"], async (_request, response, next) => { try { response.json({ status: "ok", capabilities: await probeCapabilities() }); } catch (error) { next(error); } });
app.get("/api/v1/admin/system/health", authenticate, requireTenant, async (request, response, next) => { try { assertPermission(ROLE_PERMISSIONS[request.tenant!.membership.role], "settings:read"); response.json({ data: await systemHealth() }); } catch (error) { next(error); } });

const loginLimiter = createFixedWindowLimiter(Number(process.env.LOGIN_MAX_ATTEMPTS ?? 8), Number(process.env.LOGIN_WINDOW_MS ?? 900_000));
app.post("/api/v1/auth/login", loginLimiter, async (request, response, next) => { try { const result = await login(request.body); setSessionCookie(response, result.token, result.expiresAt); const memberships = await pool.query(`SELECT organisation_id AS "organisationId", organisation_name AS "organisationName", workspace_id AS "workspaceId", workspace_name AS "workspaceName", role, branch_ids AS "branchIds" FROM soho_list_memberships($1)`, [result.user.id]); response.json({ user: result.user, memberships: memberships.rows, expiresAt: result.expiresAt.toISOString() }); } catch (error) { next(error); } });
app.get("/api/v1/auth/me", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const memberships = await pool.query(`SELECT organisation_id AS "organisationId", organisation_name AS "organisationName", workspace_id AS "workspaceId", workspace_name AS "workspaceName", role, branch_ids AS "branchIds" FROM soho_list_memberships($1)`, [user.userId]); response.json({ user: { id: user.userId, email: user.email, name: user.name }, memberships: memberships.rows }); } catch (error) { next(error); } });
app.post("/api/v1/auth/logout", authenticate, async (request, response, next) => { try { await revokeCurrentSession(request, response); response.json({ success: true }); } catch (error) { next(error); } });
app.post("/api/v1/auth/mfa/setup", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const secret = (await import("./mfa.js")).generateTotpSecret(); response.json({ data: { secret, issuer: "Soho One", account: user.email, otpauth: `otpauth://totp/Soho%20One:${encodeURIComponent(user.email)}?secret=${secret}&issuer=Soho%20One&algorithm=SHA1&digits=6&period=30` }, warning: "Store the secret only in the authenticator and confirm enrollment once. Never log or upload it." }); } catch (error) { next(error); } });
app.post("/api/v1/auth/mfa/enable", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const input = z.object({ secret: z.string().min(16).max(64), code: z.string().regex(/^\d{6}$/), recoveryCodes: z.array(z.string().min(12).max(64)).length(8) }).parse(request.body); const { verifyTotp } = await import("./mfa.js"); if (!verifyTotp(input.secret, input.code)) throw Object.assign(new Error("The authenticator code is invalid."), { statusCode: 400, code: "INVALID_MFA_CODE" }); const hashes = input.recoveryCodes.map(code => crypto.createHash("sha256").update(code).digest("hex")); await pool.query("SELECT soho_set_mfa($1,$2,true,$3::text[])", [user.userId, input.secret, hashes]); response.json({ success: true, message: "MFA is enabled for this account. Keep recovery codes offline." }); } catch (error) { next(error); } });
app.get("/api/v1/organisations", authenticate, async (request, response, next) => { try { const user = requireAuth(request); const result = await pool.query(`SELECT organisation_id AS "organisationId", organisation_name AS "organisationName", organisation_slug AS slug, workspace_id AS "workspaceId", workspace_name AS "workspaceName", workspace_slug AS "workspaceSlug", role, branch_ids AS "branchIds" FROM soho_list_memberships($1)`, [user.userId]); response.json({ data: result.rows }); } catch (error) { next(error); } });

app.post("/api/v1/files/upload", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "files:create");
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
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "files:read"); const objectKey = z.string().uuid().parse(request.params.objectKey); const version = z.coerce.number().int().positive().parse(request.params.version);
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT original_name AS "originalName",mime_type AS "mimeType",scan_status AS "scanStatus",byte_size AS "byteSize" FROM file_objects WHERE organisation_id=$1 AND workspace_id=$2 AND object_key=$3 AND version=$4`, [tenant.scope.organisationId, tenant.scope.workspaceId, objectKey, version])).rows[0]);
    if (!row || row.scanStatus !== "clean") throw Object.assign(new Error("File is not available until antivirus scanning succeeds."), { statusCode: 423, code: "FILE_QUARANTINED" });
    const content = await getObject(tenant.scope.organisationId, objectKey, version); response.type(row.mimeType).setHeader("Content-Disposition", `attachment; filename="${String(row.originalName).replace(/["\\\r\n]/g, "_")}"`).send(content);
  } catch (error) { next(error); }
});

app.post("/api/v1/invitations/claim", async (request, response, next) => {
  try {
    const input = z.object({ token: z.string().min(40).max(100), email: z.string().email().max(320), name: z.string().trim().min(1).max(200), password: z.string().min(14).max(256) }).parse(request.body);
    if (!/[A-Z]/.test(input.password) || !/[a-z]/.test(input.password) || !/\d/.test(input.password) || !/[^A-Za-z0-9]/.test(input.password)) throw Object.assign(new Error("Password must include upper/lowercase letters, a digit and a symbol."), { statusCode: 400, code: "WEAK_PASSWORD" });
    const bcrypt = await import("bcryptjs");
    const result = await pool.query("SELECT * FROM soho_claim_invitation($1,$2,$3,$4)", [digestInvitationToken(input.token), input.email.toLowerCase(), input.name, await bcrypt.hash(input.password, 12)]);
    response.status(201).json({ data: { userId: result.rows[0]?.user_id, organisationId: result.rows[0]?.organisation_id, workspaceId: result.rows[0]?.workspace_id, role: result.rows[0]?.role }, message: "Invitation claimed. You can now sign in with local authentication." });
  } catch (error) { next(error); }
});

app.post("/api/v1/invitations", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "settings:update");
    const input = z.object({ email: z.string().email().max(320).optional(), role: z.enum(["admin","manager","accountant","sales","employee","support_agent","viewer"]), branchIds: z.array(z.string().uuid()).max(50).default([]), expiresInHours: z.number().int().min(1).max(720).default(72), maxUses: z.literal(1).default(1) }).parse(request.body);
    if (input.branchIds.some(id => tenant.membership.branchIds.length > 0 && !tenant.membership.branchIds.includes(id))) throw Object.assign(new Error("Invitation branch scope exceeds the inviter's branch scope."), { statusCode: 403, code: "FORBIDDEN_BRANCH" });
    const issued = issueInvitationToken();
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`INSERT INTO invitations (organisation_id,workspace_id,inviter_user_id,email,token_digest,role,branch_ids,expires_at,max_uses) VALUES ($1,$2,$3,$4,$5,$6,$7::uuid[],$8,1) RETURNING id::text,expires_at AS "expiresAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, input.email?.toLowerCase() ?? null, issued.digest, input.role, input.branchIds, new Date(Date.now() + input.expiresInHours * 3600_000)])).rows[0]);
    response.status(201).json({ data: { ...row, token: issued.token, claimPath: "/invite/claim" }, warning: "The token is shown once. Store it in the local QR invitation or secure handoff." });
  } catch (error) { next(error); }
});

app.post("/api/v1/invitations/:id/revoke", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "settings:update"); const id = z.string().uuid().parse(request.params.id); const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => client.query("UPDATE invitations SET revoked_at=now() WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND revoked_at IS NULL RETURNING id::text", [id, tenant.scope.organisationId, tenant.scope.workspaceId])); if (!result.rowCount) throw Object.assign(new Error("Invitation not found or already revoked."), { statusCode: 404, code: "NOT_FOUND" }); response.json({ success: true }); } catch (error) { next(error); }
});

app.get("/api/v1/notifications", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "home:read"); const limit = pageSizeSchema.parse(request.query.limit); const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text,title,body,link,read_at AS "readAt",source_module AS "sourceModule",source_entity AS "sourceEntity",source_record_id AS "sourceRecordId",created_at AS "createdAt" FROM notifications WHERE organisation_id=$1 AND workspace_id=$2 AND recipient_user_id=$3 ORDER BY created_at DESC LIMIT $4`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, limit])).rows); response.json({ data: rows }); } catch (error) { next(error); }
});

app.post("/api/v1/notifications/:id/read", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const id = z.string().uuid().parse(request.params.id); await withTenant(tenant.membership, tenant.scope, async ({ client }) => client.query("UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND recipient_user_id=$4", [id, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId])); response.json({ success: true }); } catch (error) { next(error); }
});

app.get("/api/v1/directory", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const result = await pool.query("SELECT * FROM soho_list_workspace_users($1,$2)", [tenant.scope.organisationId, tenant.scope.workspaceId]); response.json({ data: result.rows }); } catch (error) { next(error); }
});

app.post("/api/v1/mail/internal", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "mail:create");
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
  try { const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "cliq:create"); const input = z.object({ name: z.string().trim().min(1).max(120), topic: z.string().max(500).default(""), memberUserIds: z.array(z.string().uuid()).max(200).default([]) }).parse(request.body); const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const inserted = await client.query(`INSERT INTO cliq_channels (organisation_id,workspace_id,name,topic,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id::text,name,topic,created_at AS "createdAt"`, [tenant.scope.organisationId, tenant.scope.workspaceId, input.name, input.topic, tenant.membership.userId]); const ids = [...new Set([tenant.membership.userId, ...input.memberUserIds])]; await client.query("INSERT INTO cliq_channel_members(channel_id,user_id) SELECT $1,id FROM soho_list_workspace_users($2,$3) WHERE id=ANY($4::uuid[]) ON CONFLICT DO NOTHING", [inserted.rows[0].id, tenant.scope.organisationId, tenant.scope.workspaceId, ids]); return inserted.rows[0]; }); response.status(201).json({ data: row, internalOnly: true }); } catch (error) { next(error); }
});

app.get("/api/v1/cliq/channels", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT c.id::text,c.name,c.topic,c.created_at AS "createdAt" FROM cliq_channels c JOIN cliq_channel_members m ON m.channel_id=c.id WHERE c.organisation_id=$1 AND c.workspace_id=$2 AND m.user_id=$3 AND c.archived_at IS NULL ORDER BY c.name`, [tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId])).rows); response.json({ data: rows, internalOnly: true }); } catch (error) { next(error); }
});

app.post("/api/v1/cliq/channels/:id/messages", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "cliq:create"); const channelId = z.string().uuid().parse(request.params.id); const input = z.object({ text: z.string().trim().min(1).max(10000), threadParentId: z.string().uuid().optional() }).parse(request.body); const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const member = await client.query("SELECT 1 FROM cliq_channel_members WHERE channel_id=$1 AND user_id=$2", [channelId, tenant.membership.userId]); if (!member.rowCount) throw Object.assign(new Error("You are not a member of this channel."), { statusCode: 403, code: "FORBIDDEN_CHANNEL" }); const result = await client.query(`INSERT INTO cliq_messages(channel_id,sender_user_id,thread_parent_id,text) VALUES ($1,$2,$3,$4) RETURNING id::text,channel_id AS "channelId",sender_user_id AS "senderUserId",text,created_at AS "createdAt"`, [channelId, tenant.membership.userId, input.threadParentId ?? null, input.text]); return result.rows[0]; }); response.status(201).json({ data: row, internalOnly: true }); } catch (error) { next(error); }
});

app.get("/api/v1/cliq/channels/:id/messages", authenticate, requireTenant, async (request, response, next) => {
  try { const tenant = request.tenant!; const channelId = z.string().uuid().parse(request.params.id); const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT m.id::text,m.channel_id AS "channelId",m.sender_user_id AS "senderUserId",m.thread_parent_id AS "threadParentId",m.text,m.created_at AS "createdAt" FROM cliq_messages m JOIN cliq_channel_members cm ON cm.channel_id=m.channel_id WHERE m.channel_id=$1 AND cm.user_id=$2 ORDER BY m.created_at ASC LIMIT 500`, [channelId, tenant.membership.userId])).rows); response.json({ data: rows, internalOnly: true }); } catch (error) { next(error); }
});

app.get("/api/v1/records", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const module = String(request.query.module ?? "");
    if (!modules.has(module as ModuleKey)) throw Object.assign(new Error("Unsupported module."), { statusCode: 400, code: "INVALID_MODULE" });
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], `${module}:read`);
    const entity = request.query.entity ? String(request.query.entity) : undefined;
    if (module === "people" && entity === "payrollLite") assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "people:payroll-read");
    const canReadPayroll = ROLE_PERMISSIONS[tenant.membership.role].includes("*") || ROLE_PERMISSIONS[tenant.membership.role].includes("people:payroll-read");
    const limit = pageSizeSchema.parse(request.query.limit);
    const cursor = parseCursor(request.query.cursor ? String(request.query.cursor) : undefined);
    const query = `SELECT id::text, module, entity, record_key AS "recordKey", data, version, branch_id AS "branchId", created_at AS "createdAt", updated_at AS "updatedAt" FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module=$3 AND deleted_at IS NULL AND ($4::text IS NULL OR entity=$4) AND (cardinality($5::uuid[]) = 0 OR branch_id IS NULL OR branch_id = ANY($5::uuid[])) AND ($6::timestamptz IS NULL OR (updated_at,id) < ($6::timestamptz,$7::uuid)) ORDER BY updated_at DESC,id DESC LIMIT $8`;
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(query, [tenant.scope.organisationId, tenant.scope.workspaceId, module, entity ?? null, tenant.membership.branchIds, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1])).rows);
    const pageRows = rows.slice(0, limit);
    response.json({ data: pageRows.filter(row => canReadPayroll || row.entity !== "payrollLite").map(row => redactRecord(row, tenant.membership.role)), nextCursor: rows.length > limit ? makeCursor(pageRows.at(-1)!.updatedAt, pageRows.at(-1)!.id) : null, limit });
  } catch (error) { next(error); }
});

app.post("/api/v1/records", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const parsed = recordSchema.parse(request.body);
    if (!allowedEntities[parsed.module]?.includes(parsed.entity)) throw Object.assign(new Error("Unsupported record type for this module."), { statusCode: 400, code: "INVALID_ENTITY" });
    const requiredCreatePermission = parsed.module === "people" && parsed.entity === "employee" ? "people:update" : parsed.module === "people" && parsed.entity === "payrollLite" ? "people:payroll-create" : `${parsed.module}:create`;
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], requiredCreatePermission);
    if (parsed.branchId && tenant.membership.branchIds.length && !tenant.membership.branchIds.includes(parsed.branchId)) throw Object.assign(new Error("Branch access denied."), { statusCode: 403, code: "FORBIDDEN_BRANCH" });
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
        const employeeResult = await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='people' AND entity='employee' AND deleted_at IS NULL`, [employeeId, tenant.scope.organisationId, tenant.scope.workspaceId]);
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
          ? await client.query(`SELECT data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='books' AND entity='party' AND deleted_at IS NULL`, [recordId, tenant.scope.organisationId, tenant.scope.workspaceId])
          : await client.query(`SELECT module,entity,data FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND deleted_at IS NULL`, [recordId, tenant.scope.organisationId, tenant.scope.workspaceId]);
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
    response.status(201).json({ data: result });
  } catch (error) { next(error); }
});

app.post("/api/v1/inventory/transfers", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "inventory:create");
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
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "inventory:create");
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
      const found = await client.query(`SELECT id::text, module, entity, data, version, branch_id::text AS "branchId" FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND deleted_at IS NULL FOR UPDATE`, [id, tenant.scope.organisationId, tenant.scope.workspaceId]);
      return found.rows[0];
    });
    if (!old) throw Object.assign(new Error("Record not found."), { statusCode: 404, code: "NOT_FOUND" });
    if (old.branchId && tenant.membership.branchIds.length && !tenant.membership.branchIds.includes(old.branchId)) throw Object.assign(new Error("Branch access denied."), { statusCode: 403, code: "FORBIDDEN_BRANCH" });
    if (Number(old.version) !== body.expectedVersion) throw Object.assign(new Error("Record has changed; reload before retrying."), { statusCode: 409, code: "VERSION_CONFLICT" });
    const validation = validateUpdateRecord(old.module, old.entity, old.data as Record<string, unknown>, body.data);
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], validation.requiredPermission);
    const merged = validation.data;
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const updated = await client.query(`UPDATE business_records SET data=$1::jsonb, version=version+1, updated_by=$2, updated_at=now() WHERE id=$3 AND organisation_id=$4 AND workspace_id=$5 AND version=$6 AND deleted_at IS NULL RETURNING id::text, module, entity, record_key AS "recordKey", data, version, created_at AS "createdAt", updated_at AS "updatedAt"`, [JSON.stringify(merged), tenant.membership.userId, id, tenant.scope.organisationId, tenant.scope.workspaceId, body.expectedVersion]);
      if (!updated.rows[0]) throw Object.assign(new Error("Record has changed; reload before retrying."), { statusCode: 409, code: "VERSION_CONFLICT" });
      await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "updated", old.module, old.entity, id, `Updated ${old.entity}`, request.requestId);
      return updated.rows[0];
    });
    response.json({ data: result });
  } catch (error) { next(error); }
});

app.delete("/api/v1/records/:id", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const id = z.string().uuid().parse(request.params.id);
    const row = await withTenant(tenant.membership, tenant.scope, async ({ client }) => { const result = await client.query(`SELECT module, entity, data, version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND deleted_at IS NULL`, [id, tenant.scope.organisationId, tenant.scope.workspaceId]); return result.rows[0]; });
    if (!row) throw Object.assign(new Error("Record not found."), { statusCode: 404, code: "NOT_FOUND" });
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], `${row.module}:delete`);
    if (row.module === "books" && row.entity === "journal" && (row.data as Record<string, unknown>).status === "Posted") throw Object.assign(new Error("Posted journals cannot be deleted."), { statusCode: 409, code: "IMMUTABLE_RECORD" });
    await withTenant(tenant.membership, tenant.scope, async ({ client }) => { await client.query(`UPDATE business_records SET deleted_at=now(), updated_at=now(), updated_by=$1, version=version+1 WHERE id=$2 AND organisation_id=$3 AND workspace_id=$4 AND version=$5 AND deleted_at IS NULL`, [tenant.membership.userId, id, tenant.scope.organisationId, tenant.scope.workspaceId, row.version]); await writeAudit(client, tenant.scope.organisationId, tenant.scope.workspaceId, tenant.membership.userId, "deleted", row.module, row.entity, id, `Soft-deleted ${row.entity}`, request.requestId); });
    response.status(204).end();
  } catch (error) { next(error); }
});

app.post("/api/v1/crm/leads/:id/convert", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "crm:convert");
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "crm:update");
    const leadId = z.string().uuid().parse(request.params.id);
    z.object({ confirm: z.literal(true) }).parse(request.body);
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const selected = await client.query(`SELECT id::text,data,version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='crm' AND entity='lead' AND deleted_at IS NULL FOR UPDATE`, [leadId, tenant.scope.organisationId, tenant.scope.workspaceId]);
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
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "crm:handoff");
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "crm:update");
    const dealId = z.string().uuid().parse(request.params.id);
    z.object({ confirm: z.literal(true), createDraftInvoice: z.literal(true) }).parse(request.body);
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => {
      const selected = await client.query(`SELECT id::text, data, version FROM business_records WHERE id=$1 AND organisation_id=$2 AND workspace_id=$3 AND module='crm' AND entity='deal' AND deleted_at IS NULL FOR UPDATE`, [dealId, tenant.scope.organisationId, tenant.scope.workspaceId]);
      const dealRow = selected.rows[0];
      if (!dealRow) throw Object.assign(new Error("Deal not found."), { statusCode: 404, code: "NOT_FOUND" });
      const deal = dealRow.data as Record<string, unknown>;
      if (deal.stage !== "Won") throw Object.assign(new Error("Only a Won deal can be handed off."), { statusCode: 409, code: "INVALID_HANDOFF_STATE" });
      const existingInvoice = await client.query(`SELECT id::text, data FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='books' AND entity='invoice' AND data->>'sourceDealId'=$3 AND deleted_at IS NULL LIMIT 1`, [tenant.scope.organisationId, tenant.scope.workspaceId, dealId]);
      if (existingInvoice.rows[0]) return { customerId: String((existingInvoice.rows[0].data as Record<string, unknown>).customerId), invoice: existingInvoice.rows[0], reused: true };
      const accountName = z.string().min(1).max(200).parse(deal.account);
      const foundCustomer = await client.query(`SELECT id::text, data FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module='books' AND entity='party' AND lower(data->>'name')=lower($3) AND data->>'type'='Customer' AND deleted_at IS NULL LIMIT 1 FOR UPDATE`, [tenant.scope.organisationId, tenant.scope.workspaceId, accountName]);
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
      return { customerId, invoice: insertedInvoice.rows[0], reused: false };
    }, "SERIALIZABLE");
    response.status(result.reused ? 200 : 201).json({ data: result, message: result.reused ? "Handoff already completed; existing invoice returned." : "Customer and draft invoice created." });
  } catch (error) { next(error); }
});

app.get("/api/v1/search", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    const q = searchSchema.parse(request.query.q);
    const allowed = [...modules].filter(module => ROLE_PERMISSIONS[tenant.membership.role].includes("*") || ROLE_PERMISSIONS[tenant.membership.role].includes(`${module}:read`));
    const cursor = parseCursor(request.query.cursor ? String(request.query.cursor) : undefined);
    const limit = pageSizeSchema.parse(request.query.limit);
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text, module, entity, record_key AS "recordKey", data, updated_at AS "updatedAt" FROM business_records WHERE organisation_id=$1 AND workspace_id=$2 AND module=ANY($3::text[]) AND deleted_at IS NULL AND data::text ILIKE $4 AND (cardinality($5::uuid[]) = 0 OR branch_id IS NULL OR branch_id = ANY($5::uuid[])) AND ($6::timestamptz IS NULL OR (updated_at,id) < ($6::timestamptz,$7::uuid)) ORDER BY updated_at DESC,id DESC LIMIT $8`, [tenant.scope.organisationId, tenant.scope.workspaceId, allowed, `%${escapeLike(q)}%`, tenant.membership.branchIds, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1])).rows);
    const canReadPayroll = ROLE_PERMISSIONS[tenant.membership.role].includes("*") || ROLE_PERMISSIONS[tenant.membership.role].includes("people:payroll-read");
    const pageRows = rows.slice(0, limit);
    response.json({ data: pageRows.filter(row => canReadPayroll || !(row.module === "people" && row.entity === "payrollLite")).map(row => redactRecord(row, tenant.membership.role)), nextCursor: rows.length > limit ? makeCursor(pageRows.at(-1)!.updatedAt, pageRows.at(-1)!.id) : null, limit });
  } catch (error) { next(error); }
});

app.get("/api/v1/audit", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!;
    assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "settings:read");
    const limit = pageSizeSchema.parse(request.query.limit);
    const cursor = parseCursor(request.query.cursor ? String(request.query.cursor) : undefined);
    const rows = await withTenant(tenant.membership, tenant.scope, async ({ client }) => (await client.query(`SELECT id::text, actor_user_id::text AS "actorUserId", action, module, entity, record_id::text AS "recordId", summary, request_id AS "requestId", occurred_at AS "occurredAt" FROM audit_events WHERE organisation_id=$1 AND workspace_id=$2 AND ($3::timestamptz IS NULL OR (occurred_at,id) < ($3::timestamptz,$4::uuid)) ORDER BY occurred_at DESC,id DESC LIMIT $5`, [tenant.scope.organisationId, tenant.scope.workspaceId, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1])).rows);
    const pageRows = rows.slice(0, limit);
    response.json({ data: pageRows, nextCursor: rows.length > limit ? makeCursor(pageRows.at(-1)!.occurredAt, pageRows.at(-1)!.id) : null, limit });
  } catch (error) { next(error); }
});

app.get("/api/v1/settings", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "settings:read");
    const result = await withTenant(tenant.membership, tenant.scope, async ({ client }) => client.query(`SELECT settings, version, updated_at AS "updatedAt" FROM organisation_settings WHERE organisation_id=$1 AND workspace_id=$2`, [tenant.scope.organisationId, tenant.scope.workspaceId]));
    response.json({ data: result.rows[0]?.settings ?? { currency: "INR", timeZone: "Asia/Kolkata", gstEnabled: true, defaultGstRate: 18, taxMode: "CGST_SGST", financialYearStartMonth: 4 }, version: Number(result.rows[0]?.version ?? 1) });
  } catch (error) { next(error); }
});
app.patch("/api/v1/settings", authenticate, requireTenant, async (request, response, next) => {
  try {
    const tenant = request.tenant!; assertPermission(ROLE_PERMISSIONS[tenant.membership.role], "settings:update");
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

app.get("/api/v1/modules", authenticate, requireTenant, (request, response) => { const role = request.tenant!.membership.role; response.json({ data: [...modules].filter(module => ROLE_PERMISSIONS[role].includes("*") || ROLE_PERMISSIONS[role].includes(`${module}:read`)) }); });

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
function redactRecord<T extends { module?: string; entity?: string; data?: Record<string, unknown> }>(record: T, role: string): T {
  if ((role === "super_admin" || role === "admin" || role === "manager") || !record.data) return record;
  if (record.module === "people") { const { salaryBand: _salaryBand, salary: _salary, compensation: _compensation, ...data } = record.data; return { ...record, data } as T; }
  return record;
}
async function validateCreate(module: string, entity: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
  return validateCreateRecord(module, entity, data);
}

const shutdown = async (signal: string) => { console.info(`[soho-api] ${signal} received; shutting down`); await pool.end(); process.exit(0); };
process.once("SIGINT", () => void shutdown("SIGINT")); process.once("SIGTERM", () => void shutdown("SIGTERM"));
app.listen(port, "0.0.0.0", () => console.info(`[soho-api] listening on configured port ${port}`));
