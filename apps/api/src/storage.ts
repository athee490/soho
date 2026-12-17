import crypto from "node:crypto";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const root = resolve(process.env.SOHO_STORAGE_ROOT ?? "/var/lib/soho/files");
const safeId = (value: string) => /^[a-f0-9-]{16,80}$/.test(value) ? value : undefined;
function objectPath(organisationId: string, objectId: string, version: number): string {
  const org = safeId(organisationId); const id = safeId(objectId);
  if (!org || !id || !Number.isSafeInteger(version) || version < 1) throw new Error("Invalid storage object identifier.");
  const path = resolve(root, org, id, `v${version}`); if (!path.startsWith(`${root}/`)) throw new Error("Unsafe storage path."); return path;
}
export async function putObject(input: { organisationId: string; objectId?: string; version?: number; content: Uint8Array; filename: string; maxBytes?: number }): Promise<{ objectId: string; version: number; bytes: number; checksum: string; filename: string }> {
  const objectId = input.objectId ?? crypto.randomUUID(); const version = input.version ?? 1; const bytes = input.content.byteLength;
  if (bytes > (input.maxBytes ?? 25 * 1024 * 1024)) throw new Error("File exceeds the configured upload limit.");
  const target = objectPath(input.organisationId, objectId, version); await mkdir(join(target, ".."), { recursive: true, mode: 0o750 });
  const temporary = `${target}.tmp-${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
  await writeFile(temporary, input.content, { mode: 0o640 }); await rename(temporary, target);
  return { objectId, version, bytes, checksum: createHash("sha256").update(input.content).digest("hex"), filename: basename(input.filename).replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 180) || "download" };
}
export async function getObject(organisationId: string, objectId: string, version: number): Promise<Buffer> { return readFile(objectPath(organisationId, objectId, version)); }
export async function deleteObject(organisationId: string, objectId: string, version: number): Promise<void> { await rm(objectPath(organisationId, objectId, version), { force: true }); }
export async function objectExists(organisationId: string, objectId: string, version: number): Promise<boolean> { return stat(objectPath(organisationId, objectId, version)).then(() => true).catch(() => false); }
