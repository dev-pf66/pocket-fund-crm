-- 075: the one mandate page, same in the CRM and the task tracker.
-- Dev, 2026-12-24: every client mandate has ONE page, linked both ways, named by the
-- BUSINESS name. The CRM client page (/clients/:leadId) is its home.
-- Additive and idempotent: three nullable columns, nothing backfilled.

ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS mandate_doc_url text;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS mandate_checklist_url text;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS tracker_client_id integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_mandate_doc_url_http') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_mandate_doc_url_http
      CHECK (mandate_doc_url IS NULL OR mandate_doc_url ~* '^https?://');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_mandate_checklist_url_http') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_mandate_checklist_url_http
      CHECK (mandate_checklist_url IS NULL OR mandate_checklist_url ~* '^https?://');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_tracker_client_id_positive') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_tracker_client_id_positive
      CHECK (tracker_client_id IS NULL OR tracker_client_id > 0);
  END IF;
END $$;

COMMENT ON COLUMN crm_leads.mandate_doc_url IS 'Link to the mandate file for this client (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.mandate_checklist_url IS 'Link to the mandate checklist for this client (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.tracker_client_id IS 'task-tracker clients.id of the same business, so the CRM page links to the tracker page (Dev 2026-12-24)';
