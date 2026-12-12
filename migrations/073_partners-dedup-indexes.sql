-- ============================================
-- PARTNERS — indexes for duplicate lookups
-- ============================================
-- Gaurav's "Sales CRM Change Push" email (2026-12-09) asked for company_name,
-- industry and linkedin_url on crm_partners plus indexes for fast dedup lookups.
-- The three columns already exist (030_partners-company-fields.sql, July 2026),
-- so this file adds only the indexes.
--
-- Case- and whitespace-insensitive, and NOT unique: existing duplicate rows stay
-- as they are (never delete), and the lookup is `lower(btrim(col)) = lower(btrim($1))`.
-- Idempotent: safe to run twice.

CREATE INDEX IF NOT EXISTS idx_crm_partners_company_name_lower
  ON crm_partners (lower(btrim(company_name)))
  WHERE company_name IS NOT NULL AND btrim(company_name) <> '';

CREATE INDEX IF NOT EXISTS idx_crm_partners_linkedin_url_lower
  ON crm_partners (lower(btrim(linkedin_url)))
  WHERE linkedin_url IS NOT NULL AND btrim(linkedin_url) <> '';
