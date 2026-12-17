import { hasPermission, type AuthMembership } from "./authz.js";

export type SensitivePermission = "people:payroll-read" | "books:bank-read" | "people:personal-id-read" | "crm:secret-read";

export function sensitivePermissionForField(field: string): SensitivePermission | undefined {
  const key = field.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/(salary|compensation|grossband|grosspay|netpay|payroll|payrate|bonus|deduction|basepay|hourlyrate|wage|overtime|commission|allowance)/.test(key)) return "people:payroll-read";
  if (/(bank|accountnumber|accountno|ifsc|iban|swift|routingnumber|card(number|holder|securitycode|verification|cvv)|creditcard|debitcard)/.test(key)) return "books:bank-read";
  if (/(nationalid|governmentid|taxid|taxnumber|aadhaar|ssn|socialsecurity|passport|personalid|drivinglicense|licenseid|voterid|identitynumber|dateofbirth|birthdate)/.test(key) || key === "pan" || /(pan(id|number|identifier|value)?$|taxpan)/.test(key)) return "people:personal-id-read";
  if (/(secret|password|token|credential|apikey|accesskey|privatekey)/.test(key)) return "crm:secret-read";
  return undefined;
}

export function maskSensitiveData<T>(value: T, permissions: readonly string[]): T {
  const visit = (current: unknown): unknown => {
    if (Array.isArray(current)) return current.map(visit);
    if (!current || typeof current !== "object") return current;
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(current)) {
      const required = sensitivePermissionForField(key);
      result[key] = required && !hasPermission(permissions, required) ? "[REDACTED]" : visit(child);
    }
    return result;
  };
  return visit(value) as T;
}

export function businessRecordVisibilityPredicate(firstParameter: number): string {
  if (!Number.isInteger(firstParameter) || firstParameter < 1) throw new RangeError("A positive SQL parameter index is required.");
  const user = `$${firstParameter}`;
  const email = `$${firstParameter + 1}`;
  const allPeople = `$${firstParameter + 2}::boolean`;
  const peopleTeam = `$${firstParameter + 3}::boolean`;
  const allCrm = `$${firstParameter + 4}::boolean`;
  const crmTeam = `$${firstParameter + 5}::boolean`;
  const allBooks = `$${firstParameter + 6}::boolean`;
  const booksTeam = `$${firstParameter + 7}::boolean`;
  return `(
    (
      business_records.module <> 'people'
      OR ${allPeople}
      OR (business_records.entity='employee' AND (
        business_records.data->>'userId'=${user}::text
        OR lower(business_records.data->>'email')=lower(${email}::text)
        OR (${peopleTeam} AND (business_records.data->>'managerUserId'=${user}::text OR coalesce(business_records.data->'teamMemberIds','[]'::jsonb) ? ${user}::text))
      ))
      OR (business_records.entity <> 'employee' AND business_records.data->>'employeeId' IN (
        SELECT self_employee.id::text FROM business_records AS self_employee
        WHERE self_employee.organisation_id=business_records.organisation_id
          AND self_employee.workspace_id=business_records.workspace_id
          AND self_employee.module='people' AND self_employee.entity='employee' AND self_employee.deleted_at IS NULL
          AND (self_employee.data->>'userId'=${user}::text OR lower(self_employee.data->>'email')=lower(${email}::text))
      ))
      OR (${peopleTeam} AND business_records.entity <> 'employee' AND business_records.data->>'employeeId' IN (
        SELECT team_employee.id::text FROM business_records AS team_employee
        WHERE team_employee.organisation_id=business_records.organisation_id
          AND team_employee.workspace_id=business_records.workspace_id
          AND team_employee.module='people' AND team_employee.entity='employee' AND team_employee.deleted_at IS NULL
          AND (team_employee.data->>'managerUserId'=${user}::text OR coalesce(team_employee.data->'teamMemberIds','[]'::jsonb) ? ${user}::text)
      ))
    )
    AND (
      business_records.module <> 'crm'
      OR ${allCrm}
      OR (${crmTeam} AND (
        business_records.data->>'managerUserId'=${user}::text
        OR coalesce(business_records.data->'teamMemberIds','[]'::jsonb) ? ${user}::text
        OR business_records.data->>'ownerId'=${user}::text
        OR business_records.data->>'ownerUserId'=${user}::text
        OR business_records.created_by=${user}::uuid
      ))
      OR (business_records.data->>'ownerId'=${user}::text
        OR business_records.data->>'ownerUserId'=${user}::text
        OR business_records.created_by=${user}::uuid
        OR coalesce(business_records.data->'teamMemberIds','[]'::jsonb) ? ${user}::text)
    )
    AND (
      business_records.module <> 'books'
      OR ${allBooks}
      OR (${booksTeam} AND (
        business_records.data->>'managerUserId'=${user}::text
        OR coalesce(business_records.data->'teamMemberIds','[]'::jsonb) ? ${user}::text
        OR business_records.data->>'ownerId'=${user}::text
        OR business_records.data->>'ownerUserId'=${user}::text
        OR business_records.created_by=${user}::uuid
      ))
      OR (business_records.data->>'ownerId'=${user}::text
        OR business_records.data->>'ownerUserId'=${user}::text
        OR business_records.created_by=${user}::uuid
        OR coalesce(business_records.data->'teamMemberIds','[]'::jsonb) ? ${user}::text)
    )
  )`;
}

export function businessRecordVisibilityParameters(membership: AuthMembership, email: string): [string, string, boolean, boolean, boolean, boolean, boolean, boolean] {
  return [
    membership.userId,
    email,
    hasPermission(membership.permissions, "settings:manage-organisation"),
    hasPermission(membership.permissions, "people:team-read"),
    hasPermission(membership.permissions, "settings:manage-organisation"),
    hasPermission(membership.permissions, "crm:team-read"),
    hasPermission(membership.permissions, "settings:manage-organisation"),
    hasPermission(membership.permissions, "books:team-read"),
  ];
}
