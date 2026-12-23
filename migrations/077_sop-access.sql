-- 077: SOP access Dev manages, and the doors found while building it (Dev, 2026-12-24).
--
-- Dev: "let's start creating case studies from the perspective of the people that work for us ...
-- these will only become available to you once you're an admin or a manager ... We'll have a certain
-- thing for the SOPs as well, which I can manage who has access to what."
--
-- Found before this migration (probed as real users, rolled back, 2026-12-24):
--   * crm_help_articles: policies TO public with USING (true), and anon held every grant, so anyone
--     with the public anon key (it ships in the bundle) could read, edit and delete every SOP.
--   * people: self_or_admin_update_people let any signed-in user set is_admin = true on their own
--     row, which defeats every admin-only gate in the app (the 2026-08-21 tracker incident, still
--     open here).
--
-- Model: each help category has an audience, 'everyone' (default, also when no row exists) or
-- 'granted' (admins plus the people granted it). Grants are revoked by stamping revoked_at, never by
-- deleting a row. Admins read and write everything. One function decides what is hidden.
-- Additive and idempotent: safe to run twice.

-- 1. Only an admin can change admin status ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.people_guard_is_admin() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- SECURITY INVOKER on purpose: current_user is the caller. The service role (API, MCP, crons)
  -- and the database owner are trusted.
  IF current_user IN ('postgres', 'supabase_admin', 'service_role')
     OR coalesce(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_admin IS TRUE AND NOT public.current_user_is_admin() THEN
      NEW.is_admin := false;
    END IF;
  ELSIF NEW.is_admin IS DISTINCT FROM OLD.is_admin AND NOT public.current_user_is_admin() THEN
    RAISE EXCEPTION 'only an admin can change admin status' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_people_guard_is_admin ON public.people;
CREATE TRIGGER trg_people_guard_is_admin
  BEFORE INSERT OR UPDATE OF is_admin ON public.people
  FOR EACH ROW EXECUTE FUNCTION public.people_guard_is_admin();

-- 2. Who may read each help category -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_help_category_access (
  category   text PRIMARY KEY,
  audience   text NOT NULL DEFAULT 'everyone' CHECK (audience IN ('everyone', 'granted')),
  updated_by integer REFERENCES public.people(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_help_category_grants (
  category   text NOT NULL,
  person_id  integer NOT NULL REFERENCES public.people(id),
  granted_by integer REFERENCES public.people(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by integer REFERENCES public.people(id),
  PRIMARY KEY (category, person_id)
);

ALTER TABLE public.crm_help_category_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_help_category_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_help_category_access, public.crm_help_category_grants FROM anon;
REVOKE DELETE ON public.crm_help_category_access, public.crm_help_category_grants FROM authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_category_access' AND policyname = 'help_access_read') THEN
    CREATE POLICY help_access_read ON public.crm_help_category_access FOR SELECT TO authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_category_access' AND policyname = 'help_access_admin_insert') THEN
    CREATE POLICY help_access_admin_insert ON public.crm_help_category_access FOR INSERT TO authenticated WITH CHECK (public.current_user_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_category_access' AND policyname = 'help_access_admin_update') THEN
    CREATE POLICY help_access_admin_update ON public.crm_help_category_access FOR UPDATE TO authenticated USING (public.current_user_is_admin()) WITH CHECK (public.current_user_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_category_grants' AND policyname = 'help_grants_read') THEN
    CREATE POLICY help_grants_read ON public.crm_help_category_grants FOR SELECT TO authenticated USING (public.current_user_is_admin() OR person_id = public.current_person_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_category_grants' AND policyname = 'help_grants_admin_insert') THEN
    CREATE POLICY help_grants_admin_insert ON public.crm_help_category_grants FOR INSERT TO authenticated WITH CHECK (public.current_user_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_category_grants' AND policyname = 'help_grants_admin_update') THEN
    CREATE POLICY help_grants_admin_update ON public.crm_help_category_grants FOR UPDATE TO authenticated USING (public.current_user_is_admin()) WITH CHECK (public.current_user_is_admin());
  END IF;
END $$;

-- 3. The one rule: categories the caller may not read --------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_hidden_help_categories() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS MATERIALIZED (
    SELECT public.current_person_id() AS id, public.current_user_is_admin() AS admin
  )
  SELECT COALESCE(array_agg(a.category), '{}')
  FROM public.crm_help_category_access a, me
  WHERE a.audience = 'granted'
    AND NOT me.admin
    AND NOT EXISTS (
      SELECT 1 FROM public.crm_help_category_grants g
      WHERE g.category = a.category AND g.person_id = me.id AND g.revoked_at IS NULL
    );
$$;
REVOKE ALL ON FUNCTION public.crm_hidden_help_categories() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_hidden_help_categories() TO authenticated;

-- 4. crm_help_articles: signed-in only, admins write, readers see published rows they may see ------
REVOKE ALL ON public.crm_help_articles FROM anon;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_articles' AND policyname = 'Allow all operations for authenticated users') THEN
    ALTER POLICY "Allow all operations for authenticated users" ON public.crm_help_articles
      TO authenticated USING (public.current_user_is_admin()) WITH CHECK (public.current_user_is_admin());
    ALTER POLICY "Allow all operations for authenticated users" ON public.crm_help_articles RENAME TO help_admin_all;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'crm_help_articles' AND policyname = 'Allow read for published articles') THEN
    ALTER POLICY "Allow read for published articles" ON public.crm_help_articles
      TO authenticated
      USING (is_published AND category <> ALL ((SELECT public.crm_hidden_help_categories())::text[]));
    ALTER POLICY "Allow read for published articles" ON public.crm_help_articles RENAME TO help_read_visible;
  END IF;
END $$;

-- 5. The manager-only case studies tab (Dev, 2026-12-24) starts locked ----------------------------
INSERT INTO public.crm_help_category_access (category, audience)
VALUES ('sops_case_studies', 'granted')
ON CONFLICT (category) DO NOTHING;
