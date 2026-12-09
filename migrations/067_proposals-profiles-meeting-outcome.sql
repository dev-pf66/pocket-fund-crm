-- ============================================
-- PROPOSALS, PERSON PROFILES, MEETING OUTCOME + SOURCE (Dev, 2026-12-09)
-- ============================================
-- Dev, 2026-12-09: "We need to add better ways in the sales CRM to log all
-- this stuff, right? Like proposals ... you can quickly add these things for
-- each lead ... for each person, let's have like suggested tasks ... every
-- person can ... put what team they're in and then what they're working on,
-- their goals."
--
-- 1. crm_proposals — a proposal is its own record, not a bare activity row.
--    In November about 8 prospects were given a price and the CRM held ONE
--    proposal_sent activity, with no price, status or last touch, so nobody
--    could see that Swangrove had gone 20 days without a chase. Dev's ruling
--    the same day: every proposal is followed up. last_touch_at is what the
--    7-day red flag reads.
--    Price defaults are the ruled quote (Dev, 2026-12-09, "I'm not gonna
--    change on price"): retainer from $2,500/month, 3-month minimum, ~3%
--    success fee. Editable per proposal; a success-fee-only deal sets the
--    retainer to 0.
--    No delete path in the app: a dead proposal is status lost/parked with a
--    reason. Same rule as tags and passed leads.
--
-- 2. crm_person_profiles — one row per person, written by that person (or
--    an admin): team, what they are working on, their goals. A separate
--    table, not columns on people, so profile edits never contend with the
--    admin-only people policies, and so "suggested" (seeded) vs "confirmed"
--    is explicit: nothing counts as the person's own until confirmed_at is set.
--
-- 3. crm_lead_activities.meeting_outcome / source — a meeting row can say
--    whether it was held, a no-show or rescheduled, and where the lead came
--    from (LinkedIn, referral, partner, webinar, cold call, inbound, event,
--    other), so the funnel can say which channel books meetings. Both
--    nullable; every existing row stays valid.
--
-- RLS: team-shared read (everyone sees every proposal and profile — the
-- team's shared picture, Dev's spec); proposals are writable by any signed-in
-- user like crm_italy_pipeline; a profile only by its person or an admin.
-- The API and MCP use the service role and attribute writes themselves.
--
-- Safe to run multiple times.

-- ---------------------------------------------------------------------------
-- 1. crm_proposals
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS crm_proposals (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  owner_id INTEGER REFERENCES people(id) ON DELETE SET NULL,

  title VARCHAR(200),
  sent_at DATE NOT NULL DEFAULT CURRENT_DATE,
  document_url TEXT,

  retainer_usd NUMERIC(10, 2) DEFAULT 2500,
  min_months INTEGER DEFAULT 3,
  success_fee_pct NUMERIC(5, 2) DEFAULT 3,
  terms_note TEXT,

  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'won', 'lost', 'parked')),
  outcome_reason VARCHAR(30)
    CHECK (outcome_reason IS NULL OR outcome_reason IN ('price', 'timing', 'fit', 'trust', 'no_reply', 'went_elsewhere', 'other')),
  outcome_note TEXT,
  closed_at TIMESTAMP WITH TIME ZONE,

  last_touch_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  touch_count INTEGER NOT NULL DEFAULT 0,
  next_follow_up_date DATE,

  created_by INTEGER REFERENCES people(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

  -- A lost or parked proposal says why (the one gate, on a deliberate act —
  -- same pattern as the 30-day disposition's dead reason).
  CONSTRAINT crm_proposals_reason_when_closed
    CHECK (status IN ('open', 'won') OR outcome_reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_crm_proposals_lead ON crm_proposals(lead_id);
CREATE INDEX IF NOT EXISTS idx_crm_proposals_owner ON crm_proposals(owner_id);
CREATE INDEX IF NOT EXISTS idx_crm_proposals_status ON crm_proposals(status);

CREATE OR REPLACE FUNCTION trigger_set_proposals_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_crm_proposals_updated_at ON crm_proposals;
CREATE TRIGGER set_crm_proposals_updated_at
BEFORE UPDATE ON crm_proposals
FOR EACH ROW EXECUTE FUNCTION trigger_set_proposals_updated_at();

ALTER TABLE crm_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_view_proposals" ON crm_proposals;
CREATE POLICY "team_view_proposals" ON crm_proposals
  FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "team_create_proposals" ON crm_proposals;
CREATE POLICY "team_create_proposals" ON crm_proposals
  FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "team_update_proposals" ON crm_proposals;
CREATE POLICY "team_update_proposals" ON crm_proposals
  FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL);
-- No DELETE policy on purpose: proposals are closed, never deleted.

-- ---------------------------------------------------------------------------
-- 2. crm_person_profiles
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS crm_person_profiles (
  person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  team VARCHAR(80),
  working_on TEXT,
  -- [{ "goal": "25 first meetings", "target": 25, "metric": "meetings_held", "due": "2026-12-31" }]
  -- metric is optional; when it names something the CRM can count, the
  -- briefing shows progress against target.
  goals JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Seeded rows carry source 'suggested' and confirmed_at NULL until the
  -- person confirms or edits them.
  source VARCHAR(20) NOT NULL DEFAULT 'self' CHECK (source IN ('self', 'suggested')),
  confirmed_at TIMESTAMP WITH TIME ZONE,
  updated_by INTEGER REFERENCES people(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION trigger_set_person_profiles_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_crm_person_profiles_updated_at ON crm_person_profiles;
CREATE TRIGGER set_crm_person_profiles_updated_at
BEFORE UPDATE ON crm_person_profiles
FOR EACH ROW EXECUTE FUNCTION trigger_set_person_profiles_updated_at();

ALTER TABLE crm_person_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_view_profiles" ON crm_person_profiles;
CREATE POLICY "team_view_profiles" ON crm_person_profiles
  FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "self_or_admin_insert_profile" ON crm_person_profiles;
CREATE POLICY "self_or_admin_insert_profile" ON crm_person_profiles
  FOR INSERT TO authenticated
  WITH CHECK (person_id = current_person_id() OR current_user_is_admin());
DROP POLICY IF EXISTS "self_or_admin_update_profile" ON crm_person_profiles;
CREATE POLICY "self_or_admin_update_profile" ON crm_person_profiles
  FOR UPDATE TO authenticated
  USING (person_id = current_person_id() OR current_user_is_admin());

-- ---------------------------------------------------------------------------
-- 3. Meeting outcome + source on activities
-- ---------------------------------------------------------------------------

ALTER TABLE crm_lead_activities
  ADD COLUMN IF NOT EXISTS meeting_outcome VARCHAR(20),
  ADD COLUMN IF NOT EXISTS source VARCHAR(30),
  ADD COLUMN IF NOT EXISTS partner_id INTEGER REFERENCES crm_partners(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_activities_meeting_outcome_check') THEN
    ALTER TABLE crm_lead_activities ADD CONSTRAINT crm_lead_activities_meeting_outcome_check
      CHECK (meeting_outcome IS NULL OR meeting_outcome IN ('held', 'no_show', 'rescheduled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_activities_source_check') THEN
    ALTER TABLE crm_lead_activities ADD CONSTRAINT crm_lead_activities_source_check
      CHECK (source IS NULL OR source IN ('linkedin', 'referral', 'partner', 'webinar', 'cold_call', 'inbound', 'event', 'other'));
  END IF;
END $$;

COMMENT ON TABLE crm_proposals IS 'One row per proposal sent to a lead: price, status, last touch. The 7-day follow-up rule reads last_touch_at (Dev, 2026-12-09).';
COMMENT ON TABLE crm_person_profiles IS 'Each person''s team, what they are working on and their goals, set by them. Drives the MCP briefing.';
COMMENT ON COLUMN crm_lead_activities.meeting_outcome IS 'held | no_show | rescheduled — on meeting rows logged from the quick-log bar or MCP.';
COMMENT ON COLUMN crm_lead_activities.source IS 'Where the lead/meeting came from, so the funnel can say which channel books meetings.';
