-- 076: client agreements and KPIs.
-- Dev, 2026-12-24: "Clients we are calling, if we close them ... they obviously are clients now.
-- And we're using the CRM to track all the agreements, and then we can even low-key make it like
-- a way to track the client engagement and how we're doing and KPIs that they give us and us."
-- Additive and idempotent: seven nullable columns on crm_leads, two new tables, nothing backfilled.

ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS agreement_status text;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS agreement_signed_on date;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS retainer_amount numeric;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS retainer_currency text;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS success_fee_terms text;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS engagement_start_on date;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS engagement_end_on date;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_agreement_status_check') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_agreement_status_check
      CHECK (agreement_status IS NULL OR agreement_status IN ('not_sent','sent','signed','ended'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_retainer_amount_nonneg') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_retainer_amount_nonneg
      CHECK (retainer_amount IS NULL OR retainer_amount >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_retainer_currency_check') THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_retainer_currency_check
      CHECK (retainer_currency IS NULL OR retainer_currency IN ('USD','INR','EUR','GBP'));
  END IF;
END $$;

COMMENT ON COLUMN crm_leads.agreement_status IS 'Service agreement state: not_sent / sent / signed / ended (Dev 2026-12-24: the CRM tracks all the agreements)';
COMMENT ON COLUMN crm_leads.agreement_signed_on IS 'Date the service agreement was signed (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.retainer_amount IS 'Monthly retainer, in retainer_currency (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.retainer_currency IS 'USD / INR / EUR / GBP (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.success_fee_terms IS 'Success fee terms in plain words (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.engagement_start_on IS 'First day of the engagement; defaults to the day they became a client (Dev 2026-12-24)';
COMMENT ON COLUMN crm_leads.engagement_end_on IS 'Last day of the engagement, if it has ended or is fixed-term (Dev 2026-12-24)';

-- KPIs: what the client asks of us ('client') and what we hold ourselves to ('us').
CREATE TABLE IF NOT EXISTS crm_client_kpis (
  id serial PRIMARY KEY,
  lead_id integer NOT NULL REFERENCES crm_leads(id),
  name text NOT NULL,
  set_by text NOT NULL CHECK (set_by IN ('client','us')),
  target numeric,
  unit text,
  period text NOT NULL DEFAULT 'month' CHECK (period IN ('month','quarter','engagement')),
  notes text,
  is_archived boolean NOT NULL DEFAULT false,
  created_by integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_client_kpis_lead_id ON crm_client_kpis(lead_id);

CREATE TABLE IF NOT EXISTS crm_client_kpi_readings (
  id serial PRIMARY KEY,
  kpi_id integer NOT NULL REFERENCES crm_client_kpis(id),
  period_start date NOT NULL,
  actual numeric NOT NULL,
  note text,
  logged_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kpi_id, period_start)
);
CREATE INDEX IF NOT EXISTS idx_crm_client_kpi_readings_kpi_id ON crm_client_kpi_readings(kpi_id);

COMMENT ON TABLE crm_client_kpis IS 'KPIs per client: set by the client or by us (Dev 2026-12-24: track client engagement and the KPIs they give us and we give them)';
COMMENT ON TABLE crm_client_kpi_readings IS 'One actual per KPI per period start (Dev 2026-12-24)';

-- RLS: team-shared like crm_sellers (migration 033): any signed-in user reads and writes.
-- No delete policy on purpose: KPIs are archived, never deleted.
ALTER TABLE crm_client_kpis ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "team_view_client_kpis" ON crm_client_kpis;
CREATE POLICY "team_view_client_kpis" ON crm_client_kpis FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "team_create_client_kpis" ON crm_client_kpis;
CREATE POLICY "team_create_client_kpis" ON crm_client_kpis FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "team_update_client_kpis" ON crm_client_kpis;
CREATE POLICY "team_update_client_kpis" ON crm_client_kpis FOR UPDATE USING (auth.uid() IS NOT NULL);

ALTER TABLE crm_client_kpi_readings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "team_view_client_kpi_readings" ON crm_client_kpi_readings;
CREATE POLICY "team_view_client_kpi_readings" ON crm_client_kpi_readings FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "team_create_client_kpi_readings" ON crm_client_kpi_readings;
CREATE POLICY "team_create_client_kpi_readings" ON crm_client_kpi_readings FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "team_update_client_kpi_readings" ON crm_client_kpi_readings;
CREATE POLICY "team_update_client_kpi_readings" ON crm_client_kpi_readings FOR UPDATE USING (auth.uid() IS NOT NULL);
