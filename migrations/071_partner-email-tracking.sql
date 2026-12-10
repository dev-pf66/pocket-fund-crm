-- 071: track the monthly partner email in the CRM.
-- Dev, 2026-12-10: "make it the email that we're sending for the Partner is also
-- trackable through this, like seeing the stats and the replies that we've
-- gotten" — then "go ahead" on option A: who it went to, who replied, who
-- referred a deal, who met; no open / click tracking (no sending service).
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS crm_partner_campaigns (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  subject text,
  sent_at date NOT NULL DEFAULT CURRENT_DATE,
  sent_by integer REFERENCES people(id),
  notes text,
  created_by integer REFERENCES people(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_partner_campaign_recipients (
  id bigserial PRIMARY KEY,
  campaign_id bigint NOT NULL REFERENCES crm_partner_campaigns(id) ON DELETE CASCADE,
  partner_id integer NOT NULL REFERENCES crm_partners(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'replied', 'referred', 'meeting', 'bounced')),
  note text,
  replied_at date,
  updated_by integer REFERENCES people(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, partner_id)
);
CREATE INDEX IF NOT EXISTS idx_pcr_campaign ON crm_partner_campaign_recipients(campaign_id);
CREATE INDEX IF NOT EXISTS idx_pcr_partner ON crm_partner_campaign_recipients(partner_id);

-- Same sharing as crm_partners (036): one partner book for the whole team.
ALTER TABLE crm_partner_campaigns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all access to crm_partner_campaigns" ON crm_partner_campaigns;
CREATE POLICY "Allow all access to crm_partner_campaigns" ON crm_partner_campaigns
  FOR ALL USING (true) WITH CHECK (true);

ALTER TABLE crm_partner_campaign_recipients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all access to crm_partner_campaign_recipients" ON crm_partner_campaign_recipients;
CREATE POLICY "Allow all access to crm_partner_campaign_recipients" ON crm_partner_campaign_recipients
  FOR ALL USING (true) WITH CHECK (true);
