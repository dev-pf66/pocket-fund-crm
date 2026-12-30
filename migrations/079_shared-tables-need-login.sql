-- ============================================
-- 079: the remaining shared tables need a login
-- ============================================
-- Same hole migration 054 closed on crm_partners, crm_investors and people: an
-- allow-all policy with no TO clause applies to PUBLIC, which includes `anon`,
-- and the anon key is public by design. Until this ran, anyone on the internet
-- could read, edit and delete these 13 tables with no account, call transcripts
-- included. Found 2026-12-28; approved by Dev 2026-12-30.
--
-- Signed-in teammates keep exactly the access they had. ALTER, not DROP/CREATE:
-- idempotent, never a moment without a policy, and undone by TO public.
-- Needs api/analyze-transcript.js on the service role first (same PR).

ALTER POLICY "Allow all operations on crm_activity_feed" ON public.crm_activity_feed TO authenticated;
ALTER POLICY "Allow all access to crm_followup_cadences" ON public.crm_followup_cadences TO authenticated;
ALTER POLICY "Allow all on crm_integration_log" ON public.crm_integration_log TO authenticated;
ALTER POLICY "Allow all access to crm_investor_interactions" ON public.crm_investor_interactions TO authenticated;
ALTER POLICY "Allow all operations on crm_lead_tags" ON public.crm_lead_tags TO authenticated;
ALTER POLICY "Allow all access to crm_partner_campaign_recipients" ON public.crm_partner_campaign_recipients TO authenticated;
ALTER POLICY "Allow all access to crm_partner_campaigns" ON public.crm_partner_campaigns TO authenticated;
ALTER POLICY "Allow all access to crm_partner_checkins" ON public.crm_partner_checkins TO authenticated;
ALTER POLICY "Allow all operations on crm_sample_deals" ON public.crm_sample_deals TO authenticated;
ALTER POLICY "Allow all operations on crm_settings" ON public.crm_settings TO authenticated;
ALTER POLICY "Allow all operations on crm_tags" ON public.crm_tags TO authenticated;
ALTER POLICY "Allow all operations on crm_transcripts" ON public.crm_transcripts TO authenticated;
ALTER POLICY "Allow all on crm_tt_mappings" ON public.crm_tt_mappings TO authenticated;

-- Abandoned ledger (see CLAUDE.md), RLS off and writable by anon. Nothing reads it.
REVOKE ALL ON public.schema_migrations FROM anon, authenticated;
