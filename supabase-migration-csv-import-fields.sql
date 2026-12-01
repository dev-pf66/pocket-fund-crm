-- Migration: CSV import fields + outreach_stage followups + new lead types
-- Run this once from your Mac: paste into Supabase SQL Editor and click Run.
-- All statements use IF NOT EXISTS / DO NOTHING so it is safe to run again.

-- ─── 1. New columns on crm_leads ─────────────────────────────────────────────

ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS location         VARCHAR(200),
  ADD COLUMN IF NOT EXISTS fit_score        INTEGER CHECK (fit_score >= 0 AND fit_score <= 10),
  ADD COLUMN IF NOT EXISTS first_contact_date DATE,
  ADD COLUMN IF NOT EXISTS message_content  TEXT;

-- ─── 2. Extend outreach_stage CHECK to include followup values ───────────────
-- DROP the old 4-value constraint and replace with a 6-value one.

ALTER TABLE crm_leads
  DROP CONSTRAINT IF EXISTS crm_leads_outreach_stage_check;

ALTER TABLE crm_leads
  ADD CONSTRAINT crm_leads_outreach_stage_check
  CHECK (outreach_stage IN (
    'cold', 'messaged', 'followup_1', 'followup_2', 'replied', 'meeting'
  ));

-- ─── 3. New lead type options ────────────────────────────────────────────────

INSERT INTO crm_lead_type_options (name, sort_order) VALUES
  ('Search Fund (Funded)',    10),
  ('Self-Funded Searcher',    11),
  ('Aspiring Searcher',       12),
  ('Holdco / Roll-up',        13),
  ('Search Fund Investor',    14),
  ('Intermediary / Advisor',  15)
ON CONFLICT (name) DO NOTHING;

-- ─── 4. Indexes for the new columns (optional but good for filtering) ────────

CREATE INDEX IF NOT EXISTS idx_crm_leads_location
  ON crm_leads (location);

CREATE INDEX IF NOT EXISTS idx_crm_leads_fit_score
  ON crm_leads (fit_score);

CREATE INDEX IF NOT EXISTS idx_crm_leads_first_contact_date
  ON crm_leads (first_contact_date);
