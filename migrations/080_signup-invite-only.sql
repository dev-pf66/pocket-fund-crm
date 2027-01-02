-- ============================================
-- 080: CRM logins are invite-only
-- ============================================
-- Dev, 2027-01-02: "New joiners will need the invite for the CRM."
-- Anyone could create a login at /signup, and any login can open the shared
-- tables (migrations 054, 079). Now a login can only be created for an email an
-- admin has already added to `people` (Admin page > Invite a teammate).
-- Existing logins, sign-in and password resets are untouched: this fires only
-- when a new auth user is created. That covers every route, magic links and the
-- Supabase dashboard's own invites included.
--
-- Undo: ALTER TABLE auth.users DISABLE TRIGGER require_crm_invite;
-- Idempotent.
CREATE OR REPLACE FUNCTION public.require_crm_invite() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.people p
    WHERE lower(p.email) = lower(NEW.email) AND NOT COALESCE(p.is_archived, false)
  ) THEN
    RAISE EXCEPTION 'CRM logins are invite-only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.require_crm_invite() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER require_crm_invite
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.require_crm_invite();
