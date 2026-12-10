-- 069: partner owner, how we work with them, quarterly check-ins.
-- Dev, 2026-12-10: "give each partner an owner ... the person that's brought
-- them in and is in contact with them", "a rough sense of ... how else are we
-- working with them", and "check in with each partner once a quarter at least
-- ... ask them how they're doing, whether they've been seeing the mandates,
-- anything interesting".
-- Additive and idempotent. Nothing dropped, nothing deleted.

-- 1. Owner. Defaults to whoever added the partner (created_by), except where
--    that person's account is archived: those stay unowned until Dev names one.
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS assigned_to integer REFERENCES people(id);
UPDATE crm_partners p
   SET assigned_to = p.created_by
  FROM people pe
 WHERE p.assigned_to IS NULL
   AND p.created_by = pe.id
   AND COALESCE(pe.is_archived, false) = false;

-- 2. How else we work with them (referrals, co-marketing, webinars...).
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS working_with text[] NOT NULL DEFAULT '{}';

-- 3. Check-in history: one row per quarterly check-in, with what they said.
CREATE TABLE IF NOT EXISTS crm_partner_checkins (
  id bigserial PRIMARY KEY,
  partner_id integer NOT NULL REFERENCES crm_partners(id) ON DELETE CASCADE,
  person_id integer REFERENCES people(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_partner_checkins_partner ON crm_partner_checkins(partner_id, created_at DESC);

-- Same sharing as crm_partners (036): the whole team works one partner book.
ALTER TABLE crm_partner_checkins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all access to crm_partner_checkins" ON crm_partner_checkins;
CREATE POLICY "Allow all access to crm_partner_checkins" ON crm_partner_checkins
  FOR ALL USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_partners_assigned_to ON crm_partners(assigned_to);
COMMENT ON COLUMN crm_partners.assigned_to IS 'Owner: who brought the partner in and keeps in touch (Dev 2026-12-10). Backfilled from created_by.';
COMMENT ON COLUMN crm_partners.working_with IS 'How else we work with them, e.g. referrals, co-marketing, webinars (Dev 2026-12-10).';
