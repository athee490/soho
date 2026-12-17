import os from "node:os";
import { access, mkdir, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { pool } from "./db.js";

export type Capability = { status: "ok" | "warning" | "unavailable"; detail: string };
const storageRoot = process.env.SOHO_STORAGE_ROOT ?? "/var/lib/soho/files";

export async function probeCapabilities(): Promise<Record<string, Capability>> {
  const capabilities: Record<string, Capability> = {};
  try { await access(storageRoot, constants.R_OK | constants.W_OK); capabilities.filesystem = { status: "ok", detail: "Local filesystem is readable and writable." }; }
  catch { capabilities.filesystem = { status: "warning", detail: "Local file storage is not readable/writable; uploads remain unavailable." }; }
  capabilities.worker = { status: process.env.SOHO_WORKER_HEARTBEAT ? "ok" : "warning", detail: process.env.SOHO_WORKER_HEARTBEAT ? "Worker heartbeat is configured." : "No worker heartbeat has been recorded." };
  capabilities.scanner = { status: process.env.SOHO_SCANNER_PROVIDER === "clamav" ? "ok" : "warning", detail: process.env.SOHO_SCANNER_PROVIDER === "clamav" ? "ClamAV is selected for fail-closed scanning." : "ClamAV is not configured." };
  capabilities.backups = { status: process.env.SOHO_BACKUP_ROOT ? "ok" : "warning", detail: process.env.SOHO_BACKUP_ROOT ? "Local backup root is configured." : "Local backup root is not configured." };
  capabilities.tls = { status: process.env.SOHO_TLS_PROVIDER === "caddy" ? "ok" : "warning", detail: process.env.SOHO_TLS_PROVIDER === "caddy" ? "Caddy TLS profile is selected." : "TLS is deployment-managed and not verified by the API." };
  return capabilities;
}

export async function systemHealth(): Promise<Record<string, unknown>> {
  let database: Capability = { status: "ok", detail: "Database is reachable." };
  try { await pool.query("SELECT 1"); } catch { database = { status: "unavailable", detail: "PostgreSQL is unavailable." }; }
  const disk = await stat(storageRoot).catch(() => undefined);
  return { status: database.status === "ok" ? "ok" : "degraded", version: process.env.SOHO_VERSION ?? "development", node: process.version, uptimeSeconds: Math.round(process.uptime()), host: { platform: process.platform, arch: process.arch, cpus: os.cpus().length, memoryFreeBytes: os.freemem(), memoryTotalBytes: os.totalmem(), loadAverage: os.loadavg() }, storage: { rootConfigured: Boolean(disk), root: storageRoot }, database, capabilities: await probeCapabilities(), generatedAt: new Date().toISOString() };
}

export async function ensureStorageRoot(): Promise<void> { await mkdir(storageRoot, { recursive: true, mode: 0o750 }); }
