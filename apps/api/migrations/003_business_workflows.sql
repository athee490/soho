CREATE UNIQUE INDEX IF NOT EXISTS business_records_scoped_key_unique
  ON business_records (organisation_id, workspace_id, module, entity, record_key)
  WHERE record_key IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS business_records_invoice_source_deal_unique
  ON business_records (organisation_id, workspace_id, (data->>'sourceDealId'))
  WHERE module='books' AND entity='invoice' AND data ? 'sourceDealId' AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS business_records_party_source_lead_unique
  ON business_records (organisation_id, workspace_id, (data->>'sourceLeadId'))
  WHERE module='books' AND entity='party' AND data ? 'sourceLeadId' AND deleted_at IS NULL;
