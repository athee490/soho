import "dotenv/config";
import { createHash } from "node:crypto";
import { createConnection } from "node:net";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, application_name: "soho-one-worker" });
const sleep = (ms: number) => new Promise(resolvePromise => setTimeout(resolvePromise, ms));
const storageRoot = resolve(process.env.SOHO_STORAGE_ROOT ?? "/var/lib/soho/files");
const idPattern = /^[a-f0-9-]{16,80}$/;
type Job = { id: string; kind: string; payload: unknown; attempts: number; max_attempts: number };
type ScanPayload = { organisationId: string; workspaceId: string; objectKey: string; version: number };

function storagePath(payload: ScanPayload): string {
  if (!idPattern.test(payload.organisationId) || !idPattern.test(payload.objectKey) || !Number.isSafeInteger(payload.version) || payload.version < 1) throw new Error("Invalid file scan payload.");
  return resolve(storageRoot, payload.organisationId, payload.objectKey, `v${payload.version}`);
}

async function scanWithClamav(content: Buffer): Promise<{ clean: boolean; detail: string }> {
  const socket = createConnection({ host: process.env.SOHO_SCANNER_HOST ?? "clamav", port: Number(process.env.SOHO_SCANNER_PORT ?? 3310) });
  const chunks: Buffer[] = [];
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    const finish = (error?: Error, result?: { clean: boolean; detail: string }) => { if (settled) return; settled = true; clearTimeout(timer); socket.destroy(); error ? reject(error) : resolvePromise(result!); };
    const timer = setTimeout(() => finish(new Error("ClamAV scan timed out.")), Number(process.env.SOHO_SCANNER_TIMEOUT_MS ?? 120_000));
    socket.on("connect", () => { socket.write(Buffer.from("zINSTREAM\0")); for (let offset = 0; offset < content.length; offset += 64 * 1024) { const chunk = content.subarray(offset, offset + 64 * 1024); const header = Buffer.alloc(4); header.writeUInt32BE(chunk.length); socket.write(header); socket.write(chunk); } socket.write(Buffer.alloc(4)); });
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("error", error => finish(error));
    socket.on("end", () => { const response = Buffer.concat(chunks).toString("utf8").trim(); if (/stream: OK$/i.test(response)) finish(undefined, { clean: true, detail: response }); else if (/stream: .*FOUND$/i.test(response)) finish(undefined, { clean: false, detail: response }); else finish(new Error(`Unexpected ClamAV response: ${response.slice(0, 200)}`)); });
  });
}

async function claim(): Promise<Job | undefined> {
  const client = await pool.connect();
  try { await client.query("BEGIN"); const result = await client.query<Job>(`WITH candidate AS (SELECT id FROM durable_jobs WHERE ((status='queued' AND scheduled_at <= now()) OR (status='leased' AND lease_until < now())) ORDER BY scheduled_at FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE durable_jobs j SET status='leased', lease_until=now()+interval '2 minutes', attempts=j.attempts+1, updated_at=now() FROM candidate WHERE j.id=candidate.id RETURNING j.*`); await client.query("COMMIT"); return result.rows[0]; } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}

async function setFileStatus(payload: ScanPayload, status: "scanning" | "clean" | "infected" | "error", detail: string): Promise<void> {
  const client = await pool.connect();
  try { await client.query("BEGIN"); await client.query("SELECT set_config('app.organisation_id',$1,true), set_config('app.workspace_id',$2,true)", [payload.organisationId, payload.workspaceId]); await client.query("UPDATE file_objects SET scan_status=$1, scan_detail=$2 WHERE organisation_id=$3 AND workspace_id=$4 AND object_key=$5 AND version=$6", [status, detail.slice(0, 500), payload.organisationId, payload.workspaceId, payload.objectKey, payload.version]); await client.query("COMMIT"); } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}

async function processFileScan(job: Job): Promise<void> {
  const payload = job.payload as ScanPayload;
  await setFileStatus(payload, "scanning", "Worker claimed file for antivirus scanning.");
  try {
    const content = await readFile(storagePath(payload));
    const client = await pool.connect();
    let expected: { sha256: string } | undefined;
    try { await client.query("BEGIN"); await client.query("SELECT set_config('app.organisation_id',$1,true), set_config('app.workspace_id',$2,true)", [payload.organisationId, payload.workspaceId]); expected = (await client.query<{ sha256: string }>("SELECT sha256 FROM file_objects WHERE organisation_id=$1 AND workspace_id=$2 AND object_key=$3 AND version=$4", [payload.organisationId, payload.workspaceId, payload.objectKey, payload.version])).rows[0]; await client.query("COMMIT"); } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    if (!expected) throw new Error("File metadata no longer exists.");
    if (createHash("sha256").update(content).digest("hex") !== expected.sha256) throw new Error("Stored file checksum does not match metadata.");
    const verdict = await scanWithClamav(content); await setFileStatus(payload, verdict.clean ? "clean" : "infected", verdict.detail);
  } catch (error) { await setFileStatus(payload, "error", error instanceof Error ? error.message : "Antivirus scan failed."); throw error; }
}

async function finishJob(job: Job, status: "succeeded" | "queued" | "dead_letter", error?: string): Promise<void> { const delay = Math.min(300, 2 ** Math.min(job.attempts, 8)); await pool.query("UPDATE durable_jobs SET status=$2, lease_until=NULL, scheduled_at=CASE WHEN $2='queued' THEN now()+($3::text || ' seconds')::interval ELSE scheduled_at END, last_error=$4, updated_at=now() WHERE id=$1", [job.id, status, String(delay), error?.slice(0, 500) ?? null]); }
async function processJob(job: Job): Promise<void> { try { if (job.kind === "file.scan") await processFileScan(job); else throw new Error(`Unsupported durable job kind: ${job.kind}`); await finishJob(job, "succeeded"); } catch (error) { const message = error instanceof Error ? error.message : "Job failed."; await finishJob(job, job.attempts >= job.max_attempts ? "dead_letter" : "queued", message); } }
async function run(): Promise<void> { for (;;) { const job = await claim(); if (!job) { await sleep(1000); continue; } await processJob(job); } }
run().catch(error => { console.error(JSON.stringify({ level: "error", event: "worker_fatal", error: error instanceof Error ? error.message : String(error) })); process.exitCode = 1; }).finally(() => { void pool.end(); });
