-- 072: Existing clients — the work we do for each signed client, and how it is going.
-- Dev, 2026-12-11: "it should be like an existing clients page and we can see each client the work
-- thats been happening and what are the touch points and what are we doing good or not good".
-- The promise it is measured against (Dev, 2026-12-11): most buy-side clients get 3 solid deals a
-- month, from 10-20 owner conversations and 500+ outreach a month.
--
-- Additive and idempotent. Nothing is backfilled and nothing existing changes meaning:
--   * crm_sellers.client_lead_id — the client (a crm_leads row at stage `client`) this target is
--     being found for. NULL = our own or unassigned, exactly as every row is today.
--   * crm_sellers.sent_to_client_at — the day the deal went to the client. One of the "3 solid deals".
--   * crm_lead_activities.outreach_count — on an `outreach_batch` activity logged on the client's
--     lead: how many owners were reached for that client that week (copied from the email tool).

ALTER TABLE crm_sellers ADD COLUMN IF NOT EXISTS client_lead_id integer REFERENCES crm_leads(id) ON DELETE SET NULL;
ALTER TABLE crm_sellers ADD COLUMN IF NOT EXISTS sent_to_client_at date;
CREATE INDEX IF NOT EXISTS idx_crm_sellers_client_lead ON crm_sellers(client_lead_id) WHERE client_lead_id IS NOT NULL;

ALTER TABLE crm_lead_activities ADD COLUMN IF NOT EXISTS outreach_count integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_activities_outreach_count_nonneg') THEN
    ALTER TABLE crm_lead_activities ADD CONSTRAINT crm_lead_activities_outreach_count_nonneg
      CHECK (outreach_count IS NULL OR outreach_count >= 0);
  END IF;
END $$;

COMMENT ON COLUMN crm_sellers.client_lead_id IS 'The client this target is being found for (Existing clients page, Dev 2026-12-11)';
COMMENT ON COLUMN crm_sellers.sent_to_client_at IS 'Day the deal was sent to the client: one of the 3 solid deals a month (Dev 2026-12-11)';
COMMENT ON COLUMN crm_lead_activities.outreach_count IS 'Owners reached for this client that week, on an outreach_batch activity (Dev 2026-12-11)';
