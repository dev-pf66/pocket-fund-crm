-- ============================================
-- PODCAST PIPELINE (Inside Micro PE guests)
-- ============================================
-- Dev, 2026-12-15: "let's create a pipeline in the CRM, which has all the
-- people that we've reached out to, the people that have replied, the ones
-- that are booked, and then the ones that are done. And then the last would be
-- potential clients that we've done the podcast with that we want to stay in
-- touch with."
--
-- A standalone board like crm_italy_pipeline: guests are not sales leads, so
-- they stay out of the sales funnel, the outreach tracker and the dashboard.
-- A guest who is also a sales lead carries lead_id, a link to crm_leads.
--
-- Stages (mirrored in src/lib/pipelines.js PODCAST_STAGES):
--   reached_out | replied | booked | recorded | stay_in_touch | passed
-- `passed` holds a no or a guest who went silent, so a record never vanishes.
--
-- RLS: team-shared, like the Italy board. No DELETE policy on purpose (Dev's
-- standing rule: never delete; move a row to `passed`).
--
-- Idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS crm_podcast_pipeline (
  id SERIAL PRIMARY KEY,

  name VARCHAR(200) NOT NULL,
  company_name VARCHAR(200),
  role VARCHAR(200),
  location VARCHAR(120),

  stage VARCHAR(30) NOT NULL DEFAULT 'reached_out'
    CHECK (stage IN ('reached_out', 'replied', 'booked', 'recorded', 'stay_in_touch', 'passed')),

  -- How the invite went: email | linkedin | intro | other
  channel VARCHAR(20)
    CHECK (channel IS NULL OR channel IN ('email', 'linkedin', 'intro', 'other')),

  email VARCHAR(255),
  linkedin_url TEXT,

  -- Optional link to the sales record when the guest is also a lead.
  lead_id INTEGER REFERENCES crm_leads(id) ON DELETE SET NULL,

  -- What the episode is about, in one line ("146 businesses, no deal").
  episode_angle TEXT,
  episode_url TEXT,

  reached_out_date DATE,
  recording_date DATE,
  published_date DATE,
  last_contact_date DATE,
  next_follow_up_date DATE,

  notes TEXT,

  assigned_to INTEGER REFERENCES people(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES people(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_podcast_pipeline_stage ON crm_podcast_pipeline(stage);
CREATE INDEX IF NOT EXISTS idx_crm_podcast_pipeline_assigned_to ON crm_podcast_pipeline(assigned_to);
CREATE INDEX IF NOT EXISTS idx_crm_podcast_pipeline_lead_id ON crm_podcast_pipeline(lead_id);
CREATE INDEX IF NOT EXISTS idx_crm_podcast_pipeline_name_lower
  ON crm_podcast_pipeline (lower(btrim(name)));

CREATE OR REPLACE FUNCTION trigger_set_podcast_pipeline_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_crm_podcast_pipeline_updated_at ON crm_podcast_pipeline;
CREATE TRIGGER set_crm_podcast_pipeline_updated_at
BEFORE UPDATE ON crm_podcast_pipeline
FOR EACH ROW EXECUTE FUNCTION trigger_set_podcast_pipeline_updated_at();

ALTER TABLE crm_podcast_pipeline ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_view_podcast_pipeline" ON crm_podcast_pipeline;
CREATE POLICY "team_view_podcast_pipeline" ON crm_podcast_pipeline
  FOR SELECT
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "team_create_podcast_pipeline" ON crm_podcast_pipeline;
CREATE POLICY "team_create_podcast_pipeline" ON crm_podcast_pipeline
  FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "team_update_podcast_pipeline" ON crm_podcast_pipeline;
CREATE POLICY "team_update_podcast_pipeline" ON crm_podcast_pipeline
  FOR UPDATE
  USING (auth.uid() IS NOT NULL);

-- Verification:
-- SELECT tablename, policyname FROM pg_policies WHERE tablename = 'crm_podcast_pipeline';
