import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import type { AuthMembership, RequestedScope } from "./authz.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) console.warn("[soho-api] DATABASE_URL is unset; readiness will be unavailable.");
export function createPool(url = connectionString, applicationName = "soho-one-api"): Pool {
  const result = new Pool({ connectionString: url, max: Number(process.env.PGPOOL_MAX ?? 12), idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== "false" } : undefined, application_name: applicationName });
  result.on("error", error => console.error(`[${applicationName}] unexpected idle PostgreSQL client error`, error));
  return result;
}
export const pool = createPool();

export type TenantDb = { client: PoolClient; membership: AuthMembership; scope: RequestedScope };

export async function withTransaction<T>(callback: (client: PoolClient) => Promise<T>, isolation: "READ COMMITTED" | "SERIALIZABLE" = "READ COMMITTED"): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function withTenant<T>(membership: AuthMembership, scope: RequestedScope, callback: (context: TenantDb) => Promise<T>, isolation?: "READ COMMITTED" | "SERIALIZABLE"): Promise<T> {
  return withTransaction(async client => {
    await client.query("SELECT set_config('app.organisation_id', $1, true), set_config('app.workspace_id', $2, true), set_config('app.user_id', $3, true)", [scope.organisationId, scope.workspaceId, membership.userId]);
    if (scope.branchId) await client.query("SELECT set_config('app.branch_id', $1, true)", [scope.branchId]);
    return callback({ client, membership, scope });
  }, isolation);
}

export async function findMembership(userId: string, organisationId: string, workspaceId: string): Promise<AuthMembership | undefined> {
  const result = await pool.query<{ user_id: string; organisation_id: string; workspace_id: string; branch_ids: string[]; role: AuthMembership["role"]; active: boolean }>("SELECT * FROM soho_find_membership($1,$2,$3)", [userId, organisationId, workspaceId]);
  const row = result.rows[0];
  return row ? { userId: row.user_id, organisationId: row.organisation_id, workspaceId: row.workspace_id, branchIds: row.branch_ids ?? [], role: row.role, active: row.active, permissions: [] } : undefined;
}

export async function loadEffectivePermissions(userId: string, organisationId: string, workspaceId: string, branchId?: string): Promise<string[]> {
  const result = await pool.query<{ permissions: string[] }>("SELECT public.soho_effective_permissions($1,$2,$3,$4) AS permissions", [organisationId, workspaceId, userId, branchId ?? null]);
  return result.rows[0]?.permissions ?? [];
}

export async function healthQuery(): Promise<{ now: string; database: string }> {
  const result = await pool.query<{ now: string; database: string }>("SELECT now()::text AS now, current_database() AS database");
  return result.rows[0]!;
}

export async function queryOne<T extends QueryResultRow>(client: PoolClient, sql: string, params: unknown[]): Promise<T | undefined> {
  const result: QueryResult<T> = await client.query(sql, params);
  return result.rows[0];
}
