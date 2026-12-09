-- Migration: Add company_name, industry, linkedin_url to crm_partners
-- Run once from Supabase SQL Editor. All safe to re-run.

ALTER TABLE crm_partners
  ADD COLUMN IF NOT EXISTS company_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS industry     VARCHAR(100),
  ADD COLUMN IF NOT EXISTS linkedin_url VARCHAR(500);

CREATE INDEX IF NOT EXISTS idx_crm_partners_linkedin_url ON crm_partners (linkedin_url);
CREATE INDEX IF NOT EXISTS idx_crm_partners_email ON crm_partners (email);
