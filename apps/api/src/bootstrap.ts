import "dotenv/config";
import { createPool } from "./db.js";
import { issueDomainVerificationChallenge } from "./deployment-domain.js";
import { assertPasswordPolicy, hashPassword } from "./password.js";

const pool = createPool(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL, "soho-one-bootstrap");

const email = process.env.BOOTSTRAP_OWNER_EMAIL?.trim().toLowerCase();
const name = process.env.BOOTSTRAP_OWNER_NAME?.trim();
const password = process.env.BOOTSTRAP_OWNER_PASSWORD;
const organisationName = process.env.BOOTSTRAP_ORGANISATION_NAME?.trim() || "Soho One Organisation";
const primaryDomain = process.env.SOHO_PUBLIC_HOSTNAME?.trim();
const primaryChallenge = primaryDomain ? issueDomainVerificationChallenge(primaryDomain) : undefined;
if (!email || !name || !password) throw new Error("Set BOOTSTRAP_OWNER_EMAIL, BOOTSTRAP_OWNER_NAME, and BOOTSTRAP_OWNER_PASSWORD before running bootstrap.");
assertPasswordPolicy(password);
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("INSERT INTO install_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING");
  const installState = await client.query<{ owner_user_id: string | null; completed_at: Date | null }>("SELECT owner_user_id, completed_at FROM install_state WHERE id=true FOR UPDATE");
  if (installState.rows[0]?.owner_user_id || installState.rows[0]?.completed_at) throw new Error("Bootstrap has already completed. Use the authenticated administration workflow for additional users.");
  const count = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM users");
  if (Number(count.rows[0]?.count ?? 0) !== 0) throw new Error("Bootstrap is only allowed when no users exist. Use the authenticated administration workflow for additional users.");
  const passwordHash = await hashPassword(password);
  const user = await client.query<{ id: string }>("INSERT INTO users (email,name,password_hash) VALUES ($1,$2,$3) RETURNING id::text", [email, name, passwordHash]);
  const organisation = await client.query<{ id: string; slug: string }>("INSERT INTO organisations (name,slug,settings) VALUES ($1,$2,$3::jsonb) RETURNING id::text,slug", [organisationName, slugify(organisationName), JSON.stringify({ currency: "INR", timeZone: "Asia/Kolkata", gstEnabled: true, defaultGstRate: 18, taxMode: "CGST_SGST", financialYearStartMonth: 4, gstin: "", placeOfSupply: "Karnataka" })]);
  const workspace = await client.query<{ id: string }>("INSERT INTO workspaces (organisation_id,name,slug) VALUES ($1,$2,$3) RETURNING id::text", [organisation.rows[0]!.id, "Head office", "head-office"]);
  const branch = await client.query<{ id: string }>("INSERT INTO branches (organisation_id,workspace_id,name,state_code) VALUES ($1,$2,$3,$4) RETURNING id::text", [organisation.rows[0]!.id, workspace.rows[0]!.id, "Head office", "29"]);
  await client.query("INSERT INTO memberships (user_id,organisation_id,workspace_id,role,branch_ids) VALUES ($1,$2,$3,'super_admin',$4::uuid[])", [user.rows[0]!.id, organisation.rows[0]!.id, workspace.rows[0]!.id, [branch.rows[0]!.id]]);
  await client.query("INSERT INTO organisation_settings (organisation_id,workspace_id,settings,version,updated_by) VALUES ($1,$2,$3::jsonb,1,$4)", [organisation.rows[0]!.id, workspace.rows[0]!.id, JSON.stringify({ legalName: organisationName, currency: "INR", timeZone: "Asia/Kolkata", gstEnabled: true, gstin: "", placeOfSupply: "Karnataka", defaultGstRate: 18, taxMode: "CGST_SGST", financialYearStartMonth: 4, invoicePrefix: "INV" }), user.rows[0]!.id]);
  if (primaryChallenge) {
    await client.query("INSERT INTO deployment_domains (organisation_id,hostname,is_primary,verification_token_digest) VALUES ($1,$2,true,$3)", [organisation.rows[0]!.id, primaryChallenge.hostname, primaryChallenge.tokenDigest]);
  }
  await client.query("UPDATE install_state SET owner_user_id=$1, completed_at=now(), updated_at=now() WHERE id=true", [user.rows[0]!.id]);
  await client.query("COMMIT");
  console.info(`Bootstrap complete for ${email}. Organisation ${organisation.rows[0]!.id}; workspace ${workspace.rows[0]!.id}; branch ${branch.rows[0]!.id}. Store those IDs securely; the password is never logged.`);
  if (primaryChallenge) console.info(`Add the DNS TXT record ${primaryChallenge.txtName}=${primaryChallenge.txtValue}; the primary domain is operator-configured and login is limited to that organisation until verification completes.`);
} catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
finally { client.release(); await pool.end(); }

function slugify(value: string) { return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "soho-organisation"; }
