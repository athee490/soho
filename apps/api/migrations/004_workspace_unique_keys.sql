-- Unique business identifiers are organisation/workspace scoped and enforced by PostgreSQL.
CREATE UNIQUE INDEX IF NOT EXISTS business_records_inventory_warehouse_code_uq
  ON business_records (organisation_id, workspace_id, lower(data->>'code'))
  WHERE module = 'inventory' AND entity = 'warehouse' AND deleted_at IS NULL AND data ? 'code';

CREATE UNIQUE INDEX IF NOT EXISTS business_records_crm_contact_email_uq
  ON business_records (organisation_id, workspace_id, lower(data->>'email'))
  WHERE module = 'crm' AND entity = 'contact' AND deleted_at IS NULL AND data ? 'email';
