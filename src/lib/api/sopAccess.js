/**
 * Who reads each SOP tab (Dev, 2026-12-24: "which I can manage who has access to what").
 *
 * The rule lives in the database, migration 077: a category is 'everyone' (the default, also when
 * it has no row), 'granted' (admins plus the people granted it) or, since migration 078, 'named' (only
 * the people granted it, admins included only if granted; only a granted admin can change it). crm_hidden_help_categories()
 * returns what the caller may not read, and the crm_help_articles read policy filters on it.
 * Only admins can write these two tables. A grant is revoked by stamping revoked_at, never deleted.
 */
import { supabase } from '../supabase.js'

/** Categories the signed-in reader may not see (empty for admins). */
export async function getHiddenHelpCategories() {
  const { data, error } = await supabase.rpc('crm_hidden_help_categories')
  if (error) throw error
  return Array.isArray(data) ? data : []
}

/** 'everyone', 'granted' or 'named' for a category; no row means everyone. */
export async function getCategoryAudience(category) {
  const { data, error } = await supabase
    .from('crm_help_category_access')
    .select('audience')
    .eq('category', category)
    .maybeSingle()
  if (error) throw error
  return data?.audience || 'everyone'
}

export async function setCategoryAudience(category, audience, byPersonId) {
  if (!['everyone', 'granted', 'named'].includes(audience)) throw new Error(`unknown audience: ${audience}`)
  const { error } = await supabase
    .from('crm_help_category_access')
    .upsert({ category, audience, updated_by: byPersonId ?? null, updated_at: new Date().toISOString() }, { onConflict: 'category' })
  if (error) throw error
}

/** person ids holding a live grant on a category (admins see all grants). */
export async function getCategoryGrantIds(category) {
  const { data, error } = await supabase
    .from('crm_help_category_grants')
    .select('person_id')
    .eq('category', category)
    .is('revoked_at', null)
  if (error) throw error
  return (data || []).map(r => r.person_id)
}

/** Grant or revoke one person. Revoking stamps revoked_at, so the history stays. */
export async function setCategoryGrant(category, personId, on, byPersonId) {
  const now = new Date().toISOString()
  if (on) {
    const { error } = await supabase
      .from('crm_help_category_grants')
      .upsert({ category, person_id: personId, granted_by: byPersonId ?? null, granted_at: now, revoked_at: null, revoked_by: null }, { onConflict: 'category,person_id' })
    if (error) throw error
    return
  }
  const { error } = await supabase
    .from('crm_help_category_grants')
    .update({ revoked_at: now, revoked_by: byPersonId ?? null })
    .eq('category', category)
    .eq('person_id', personId)
    .is('revoked_at', null)
  if (error) throw error
}
