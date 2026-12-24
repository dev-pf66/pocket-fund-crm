-- 078: a third SOP audience, "named": only the people granted it, admins included only if granted.
-- And a Managers tab (category sops_managers) for the analyst Levels 11 to 14.
--
-- Dev, 2026-12-24, on Levels 11 to 14: "keep them managers only", "managers are not admins".
-- On the case studies: "the case studies are for just us for now". Then: "dev, pushkar, aum,
-- siddhant is managers".
--
-- 077 made admins see every category (help_admin_all is FOR ALL, so it covers SELECT too). Gaurav
-- is an admin and not a manager, so 077 cannot express this. A 'named' category is hidden from
-- everyone without a live grant, admins too, and only a granted admin can change who reads it or
-- its audience, so an admin outside the list cannot grant himself in.
-- Additive and idempotent. Nothing deleted. Grants are revoked by stamping revoked_at.

-- 1. Allow the new audience --------------------------------------------------------------------
ALTER TABLE public.crm_help_category_access DROP CONSTRAINT IF EXISTS crm_help_category_access_audience_check;
ALTER TABLE public.crm_help_category_access
  ADD CONSTRAINT crm_help_category_access_audience_check CHECK (audience IN ('everyone', 'granted', 'named'));

-- 2. The one rule, extended: 'named' hides from anyone without a live grant, admins included ------
CREATE OR REPLACE FUNCTION public.crm_hidden_help_categories() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS MATERIALIZED (
    SELECT public.current_person_id() AS id, public.current_user_is_admin() AS admin
  )
  SELECT COALESCE(array_agg(a.category), '{}')
  FROM public.crm_help_category_access a, me
  WHERE (a.audience = 'granted' AND NOT me.admin OR a.audience = 'named')
    AND NOT EXISTS (
      SELECT 1 FROM public.crm_help_category_grants g
      WHERE g.category = a.category AND g.person_id = me.id AND g.revoked_at IS NULL
    );
$$;
REVOKE ALL ON FUNCTION public.crm_hidden_help_categories() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_hidden_help_categories() TO authenticated;

-- 3. Who may manage a category's audience and grants: an admin, and for a 'named' category only
--    an admin who holds a live grant on it.
CREATE OR REPLACE FUNCTION public.crm_can_manage_help_category(cat text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.current_user_is_admin()
     AND cat <> ALL ((SELECT public.crm_hidden_help_categories())::text[]);
$$;
REVOKE ALL ON FUNCTION public.crm_can_manage_help_category(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_manage_help_category(text) TO authenticated;

-- 4. Admin write on SOP rows stops at the categories hidden from that admin -----------------------
ALTER POLICY help_admin_all ON public.crm_help_articles
  TO authenticated
  USING (public.current_user_is_admin() AND category <> ALL ((SELECT public.crm_hidden_help_categories())::text[]))
  WITH CHECK (public.current_user_is_admin() AND category <> ALL ((SELECT public.crm_hidden_help_categories())::text[]));

-- 5. The access and grant tables follow the same rule ---------------------------------------------
ALTER POLICY help_access_admin_insert ON public.crm_help_category_access
  WITH CHECK (public.crm_can_manage_help_category(category));
ALTER POLICY help_access_admin_update ON public.crm_help_category_access
  USING (public.crm_can_manage_help_category(category))
  WITH CHECK (public.crm_can_manage_help_category(category));
ALTER POLICY help_grants_read ON public.crm_help_category_grants
  USING (public.crm_can_manage_help_category(category) OR person_id = public.current_person_id());
ALTER POLICY help_grants_admin_insert ON public.crm_help_category_grants
  WITH CHECK (public.crm_can_manage_help_category(category));
ALTER POLICY help_grants_admin_update ON public.crm_help_category_grants
  USING (public.crm_can_manage_help_category(category))
  WITH CHECK (public.crm_can_manage_help_category(category));

-- 6. The managers (Dev, 2026-12-24: "dev, pushkar, aum, siddhant is managers"), granted on both
--    manager tabs before either is switched to 'named', so nobody on the list is locked out.
INSERT INTO public.crm_help_category_grants (category, person_id, granted_by)
SELECT c.category, p.id, 1
FROM (VALUES ('sops_case_studies'), ('sops_managers')) c(category)
CROSS JOIN public.people p
WHERE p.id IN (1, 2, 9, 24)
ON CONFLICT (category, person_id) DO UPDATE SET revoked_at = NULL, revoked_by = NULL;

INSERT INTO public.crm_help_category_access (category, audience, updated_by)
VALUES ('sops_case_studies', 'named', 1), ('sops_managers', 'named', 1)
ON CONFLICT (category) DO UPDATE SET audience = 'named', updated_by = 1, updated_at = now();
