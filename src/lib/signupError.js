// Supabase Auth hides the real reason a database rule refused a new login
// behind "Database error saving new user". The one rule there is the invite
// check (migration 080), so say that.
export function signupErrorMessage(message) {
  return /database error saving new user|invite-only/i.test(message || '')
    ? "This email hasn't been invited. Ask a CRM admin to add it, then try again."
    : message
}
