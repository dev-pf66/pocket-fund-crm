-- 068: Google Drive links to the signed NDA and service agreement, per lead.
-- Dev, 2026-12-10: "add the NDAs that we're signing with each of these guys ...
-- we can add the Google Drive link ... and also the service agreement."
-- Additive and idempotent: two nullable text columns, nothing backfilled.
-- A CHECK keeps them to http(s) links so a pasted note can't land here.

ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS nda_url text;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS service_agreement_url text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_nda_url_http') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_nda_url_http
      CHECK (nda_url IS NULL OR nda_url ~* '^https?://');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_service_agreement_url_http') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_service_agreement_url_http
      CHECK (service_agreement_url IS NULL OR service_agreement_url ~* '^https?://');
  END IF;
END $$;

COMMENT ON COLUMN crm_leads.nda_url IS 'Google Drive link to the signed NDA (Dev 2026-12-10)';
COMMENT ON COLUMN crm_leads.service_agreement_url IS 'Google Drive link to the signed service agreement (Dev 2026-12-10)';
