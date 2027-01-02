# Pocket Fund Sales CRM (boston workspace)

Pocket Fund's sales CRM — the source of truth for buyers, sellers, investors, and partners (deliberately NOT in the wiki). Users: Dev, Aum, Gaurav, Pushkar, and the other analysts on the outreach team. React SPA + Vercel serverless functions + Supabase.

## Repo topology

Unlike marseille, this worktree is simple: `origin` = github.com/dev-pf66/pocket-fund-crm.git — **this IS the repo Vercel deploys from**. No divergent second remote. Target branch for PRs: `main`.

- Still `git fetch` before any claim about divergence or "already deployed".

## Deploy

- Vercel deploys from origin/main; live at https://pocket-fund-crm.vercel.app.
- Never claim a fix is live without verifying the deployed site (global `/ship-verify` skill). A push is not a deploy; a deploy is not a verified fix.
- Vercel crons (`vercel.json`): `weekly-digest` (Mon 03:30 UTC = 9:00 IST). **Since 2026-11-16 the digest is NOT a Sage task** (Dev: "fix/improve this to a part of the plan page" — a report filed as a task never gets "done", so each week's digest sat overdue on his list). The numbers are read live on the tracker's `/plan` page from `GET /api/weekly-digest?view=data` (x-api-key, `computeDigest`); the cron only writes the heartbeat and files a task when the CallHippo watchdog fires or the run fails. Don't re-add the weekly task. The digest covers **every non-archived person, zeros included** (Dev's call, July 2026) — don't filter it back down to active-only. The second cron is
  `callhippo-sync`, daily at 02:00 UTC = 7:30 IST — see the cold-calls section.
- `TASK_TRACKER_API_URL`/`TASK_TRACKER_API_KEY` + `CRON_SECRET` live in Vercel prod env — they were missing until July 2026, which silently disabled ALL task-tracker automation. If TT automation looks dead, check these first.
- **Fail-loud config (Aug 2026):** every `api/*` handler opens with `requireEnv(res, [...])` from `api/_env.js` — missing env is now a 500 naming the vars, never a silent degrade. `GET /api/health` (auth: `Bearer $CRON_SECRET`) reports missing env + the digest's last run. Adding a handler? Add its `requireEnv` line and its vars to `REQUIRED` in `api/health.js`.
- **Every Sage task needs a project (Sept 2026).** `POST /tasks` on the tracker rejects a create that names no `deal_id`/`internal_project_id` — 400 `"deal_id or internal_project_id is required"`. Nothing in this repo sent one, so from mid-August every lead_reply/lead_followup/lead_kickoff/manual_task **and** the weekly digest silently 400'd; three weeks of digests were lost because `alertFailure()` reports a broken digest *by filing a task* and died of the same cause. `tt.createTask` (`src/lib/integrations/task-tracker.js`) now injects the **"PF sales"** internal project (`22f6f543-…`, override with `TASK_TRACKER_PROJECT_ID`) plus `source: 'crm'`, so no call site has to remember. A caller passing its own `deal_id` or `internal_project_id` keeps it.
- **Cron heartbeat (Aug 2026):** every digest run writes a row to `crm_cron_runs` (ok/failed/skipped), and a FAILED run files its own high-priority Sage task, idempotent per week via `crm_tt_mappings` entity_type `weekly_digest_failure`. Remaining gap by design: if the cron never fires at all, nothing alerts — since the digest stopped being a task (2026-11-16), a stale `weekly_digest.last_run` in `/api/health` is the only signal.
- The `daily-leads-v2` cron was **removed August 2026** (Dev's call). It had never once worked: it inserted columns that don't exist on `crm_leads` (`company`/`source`/`score`/`tags`), and `APIFY_API_TOKEN` was never set in prod, so the scraper returned nothing anyway. Recover from git history if it's ever wanted; it needs an Apify token to do anything.
- **The project is on Vercel's Hobby plan: 12 Serverless Functions per deployment, hard cap (Oct
  2026).** `api/` sits at exactly 12 route files today (count with `find api -name "*.js" ! -name
  "_*" | wc -l` — underscore-prefixed helpers like `_auth.js`/`_db.js`/`_env.js`/`_tags.js` are
  shared modules, not routes, and Vercel doesn't count them). A 13th file (`api/tags.js`, added
  then removed the same day) built clean, passed `npm run lint`/`test`/`build`, and passed CI —
  then failed **every** production deploy at Vercel's "Deploying outputs" step with
  `errorCode: "exceeded_serverless_functions_per_deployment"`. Nothing in the Vercel PR check or
  `vercel inspect --logs` names this directly; it only shows up via the Deployments API
  (`GET /v6/deployments`) on the failed deployment's `errorMessage`. The fix without paying for Pro:
  add new HTTP surface by dispatching from an **existing** route file (see `?resource=tags` on
  `api/leads.js`, logic in `api/_tags.js`), not a new top-level file. The fix with Pro: the cap goes
  away entirely — ask Dev before upgrading, it's a billing decision.

## Supabase

- Project ref: `lzydgdzjrgvqglxmyfjk` (https://lzydgdzjrgvqglxmyfjk.supabase.co).
- Client env (local `.env`, gitignored): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- Server env (`.env.local` via `vercel env pull`, and Vercel prod): `ANTHROPIC_API_KEY`, `CRM_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- Migrations live in `migrations/` (numbered `NNN_*.sql`, currently through 060 — 64 files, because 034/046/049 were each used twice by parallel branches; the number is a label, not a key). Schema changes go through the `/migrate` skill — idempotent SQL only; never hand Dev raw SQL to paste into the dashboard.
- **Applying a migration (Sept 2026) — the Supabase CLI can do it, no dashboard paste needed.**
  The CLI is linked to `lzydgdzjrgvqglxmyfjk` ("pf sales CRM") and the DB credential is
  cached in the macOS keychain, so `supabase db push` connects on its own. There is no
  `SUPABASE_ACCESS_TOKEN`, no `.supabase/access-token`, and no Postgres URL in any env
  file — earlier sessions concluded from that that migrations were blocked. They are not.
  - `supabase db push` reads `supabase/migrations/<timestamp>_name.sql`, NOT the repo's
    `migrations/NNN_*.sql`. Copy the numbered file across, `--dry-run` first to confirm it
    lists only your migration, then push. `supabase/` is gitignored — the numbered file in
    `migrations/` stays the committed source of truth.
  - **Stamp it `$(date +%Y%m%d%H%M%S)`, never midnight.** A `YYYYMMDD000000` stamp can collide
    with a version already in the remote history; when it does, `db push --dry-run` reports
    "Remote database is up to date" and applies NOTHING. Silent no-op that reads as success —
    hit on 2026-09-26, caught only by querying for the column. There is still an unexplained
    `20260926000000` in the remote history with no source file in this repo.
  - `"Remote migration versions not found in local migrations directory"` just means another
    worktree pushed them. Write a placeholder file per missing version. Do NOT
    `migration repair --status reverted` and do NOT `db pull`.
  - **The repo's own `schema_migrations` table is abandoned** — 5 rows against 62 migration files as of 2026-09-29.
    `migrations/README.md` used to tell you to trust it; it no longer does. Verify with a real
    query against the new column, never against a tracking table.
  - `supabase db dump` / `db diff` need Docker Desktop and will fail without it. `db push`
    does not — it connects directly.
  - Verify with real queries afterwards (select the new column; prove a CHECK rejects what
    it should). Never trust the CLI's success line alone.
  - **`LegacyDbPushMissingLocalError` ("remote migration versions not found in local
    migrations directory") does NOT mean the push is blocked.** `supabase/` is gitignored, so
    that directory is per-machine scratch and drifts from the remote ledger whenever another
    machine or a dashboard edit applies something. `supabase migration list` names the
    remote-only version. Fix it by adding a local placeholder file with that exact timestamp
    (a comment plus `SELECT 1;`) so the two agree. Do **not** take the CLI's suggested
    `migration repair --status reverted <version>` — that version *was* applied, and marking
    it reverted makes the ledger lie about production.
- **Every shared table needs a login (migration 079, approved by Dev 2026-12-30).** 13 tables (call transcripts, activity feed, tags, settings, partner check-ins and more) still had allow-all policies with no `TO` clause, so the public anon key could read, edit and delete them. They are now `TO authenticated`; teammates kept the same access. **Never write a policy without `TO authenticated`,** and never use the anon key for data in `api/` (it matches 0 rows and fails silently). Rehearsal probe: anon 0 rows on all 13, a non-admin teammate unchanged (81 transcripts).
- **CRM logins are invite-only (migration 080).** Dev, 2027-01-02: *"New joiners will need the invite for the CRM."* A trigger on `auth.users` refuses a new login unless the email is on `people` and not archived. The invite is Admin > Invite a teammate; no email is sent. It covers every way in, including dashboard invites and magic links. Rehearsal probe: stranger and archived refused, invited allowed, non-admin cannot invite.
- **Auth email redirects (Sept 2026):** password reset, signup confirmation, and magic links all depend on Supabase Auth → URL Configuration, which is invisible from the code. If `redirectTo` is not in the **Redirect URLs** allowlist, Supabase *silently discards it* and falls back to the **Site URL** — the link still works, it just lands somewhere useless. This is what broke forgot-password for everyone: Site URL was `http://localhost:3000` and the prod domain was not allowlisted, so every reset email dropped the user on a dead localhost address. `Login.jsx` was correct the whole time. Correct values: Site URL `https://pocket-fund-crm.vercel.app`, Redirect URLs `https://pocket-fund-crm.vercel.app/**` + `http://localhost:5173/**`.
  - Probe it without sending mail (anon key only, no secrets):
    `curl -sD- -o/dev/null "https://lzydgdzjrgvqglxmyfjk.supabase.co/auth/v1/verify?token=probe&type=recovery&redirect_to=<urlencoded-url>" -H "apikey: $VITE_SUPABASE_ANON_KEY" | grep -i ^location:`
    If the `location` comes back as your requested URL, it is allowlisted; if it comes back as something else, it is not.
  - Do **not** "fix" this with `supabase config push` — with no `config.toml` in this repo it pushes CLI defaults and overwrites the project's entire auth config.
- **SOP access, and two doors closed (Dev, 2026-12-24, migration 077, `/lockdown`).** Dev: *"case studies
  from the perspective of the people that work for us ... these will only become available to you once you're
  an admin or a manager ... which I can manage who has access to what."*
  - Each help category is `everyone` (the default, also with no row) or `granted` (admins plus the people
    granted it), in `crm_help_category_access` / `crm_help_category_grants`. One function,
    `crm_hidden_help_categories()` (SECURITY DEFINER, MATERIALIZED CTE), feeds the `help_read_visible` policy
    on `crm_help_articles`. `help_admin_all` = admins read and write everything. Non-admins read published
    rows only. Admins set it on `/sops` (the lock panel, `SopAccessPanel.jsx`). A grant is revoked by
    stamping `revoked_at`, never deleted (no DELETE grant). `sops_case_studies` starts `granted`.
  - **The tab hiding in `src/lib/sops.js` (`restricted`, `visibleTabs`) is NOT the lock.** The database is.
    Any future API or MCP path that reads help articles runs as the service role and must filter on the same
    rule, or it reopens the tab.
  - **Before 077, anon held every grant on `crm_help_articles` with `USING (true)` policies TO public**, so
    the public anon key (in the bundle) could read, edit and delete every SOP. anon is now revoked.
  - **Before 077, any signed-in user could set `people.is_admin = true` on their own row** through
    `self_or_admin_update_people`. `trg_people_guard_is_admin` (SECURITY INVOKER on purpose, so
    `current_user` is the caller) now refuses a non-admin's change with 42501 and forces `false` on a
    non-admin insert. The service role and the owner pass. Don't "simplify" it to SECURITY DEFINER: then
    `current_user` is the owner and every caller passes.
  - Probes (rolled back, as real people, 2026-12-24 after apply; applied as Supabase version 20261224051509 while the file was still numbered 076): non-admin 16 and 22 read 46 analyst / 40
    sales / 10 help rows, edit 0, delete 0, `make_self_admin` 42501, own-name edit 1, hidden = 1. Admin 1 reads
    all and writes. anon: 42501 on read and delete. Reads 0.5–6 ms. The probe needs an `email` claim here
    (`current_person_id()` reads `auth.jwt()->>'email'`), unlike the tracker.
  - **Migration 078 (2026-12-24): the 'named' audience and the Managers tab.** Dev: *"keep them managers only"*,
    *"managers are not admins"*, *"dev, pushkar, aum, siddhant is managers"*. A `named` category is hidden from
    everyone without a live grant, **admins included** (`help_admin_all` now stops at the caller's hidden
    categories too). Only a granted admin can change a `named` category's audience or grants
    (`crm_can_manage_help_category()`), so an admin off the list cannot grant himself in. `sops_case_studies`
    and `sops_managers` (analyst Levels 11 to 14, the Managers tab) are `named`, granted to people 1, 2, 9, 24.
    Probed rolled back before apply: Gaurav (6, admin) 0 case rows, edit 0, self-grant 42501, open-tab 0 rows,
    sees 0 grants; non-admins 5, 10, 11: 0; managers 88; anon 42501. Don't widen it back to "admins see all".
  - Not changed, noted: anon and authenticated still hold TRUNCATE on 36 tables. PostgREST has no TRUNCATE,
    so it is not reachable over the API.
- `crm_investors` RLS is deliberately "Allow all access" (open to the team as the shared contact book) — do not "fix" it.

## CRM API (preferred access path for CRM data)

- HTTP API at `https://pocket-fund-crm.vercel.app/api/{leads,activities,investors,analytics,enrich-linkedin,analyze-outreach,analyze-transcript}` — use this for reading/writing CRM data, NOT direct Supabase queries.
- Auth: `x-api-key` header (`CRM_API_KEY`). Agent-side key lives in `~/clawd/.env` as `CRM_API_KEY` (base URL: `CRM_API_URL`). Cron endpoints use `Authorization: Bearer CRON_SECRET` instead.
- Full reference: `api/README.md` in this repo. The global `/crm` skill also operates this API from any workspace.

- **Remote MCP server `/api/mcp` (Oct 2026)** — the CRM as MCP tools for claude.ai. Auth is the API key
  or OAuth via **Supabase Auth's OAuth server** (enabled 2026-10-12; consent screen `/oauth/consent`),
  see `api/_mcp-auth.js`. **Every conversation must ask who is using it** (Dev: several people share his
  Claude account) — `start_session` → `session_id` on every tool, 30-min idle expiry, writes attributed
  to that person, trail in `crm_mcp_sessions`. Partners (`crm_partners`) are reachable too
  (Oct 2026: `list/create/update_partner`, HTTP at `/api/leads?resource=partners`, `api/_partners.js`;
  no delete). **Oct 2026: the rest of the CRM too** — outreach, calls, sellers, Italy, demos, lead
  detail, disposition, Today/notifications, scoreboard (`api/_mcp-tools.js`). Those tools call the
  **app's own `src/lib/api/*` functions server-side** (`api/_app.js` installs a service-role client via
  `setSupabaseClient`) — never a second copy. Consequences: `src/lib/**` relative imports carry `.js`
  extensions so plain Node can load them (keep it that way, or Vercel's functions fail to import), and
  `fireTTEvent` is a no-op from MCP, so MCP actions file no Sage tasks. Don't add a tool that bypasses the `tool()` session gate
  in `api/_mcp.js`. Full reference: `api/README.md` → Remote MCP server.

## Pipeline machinery (known traps)

- Stage order lives in `STAGE_ORDER` in `src/lib/api/leads.js`: outreach (merged new_lead+cold_outreach) → responded → meeting_booked (agreed to meet, not yet happened) → warm_active (merged warm_lead+active_conversation, entered once the meeting happens) → client; `passed` is terminal/outside. Sept 2026 restructure (Dev's call) — see `git log` on `src/lib/api/leads.js` for the migration.
- `src/lib/crm-api.js` is a **pure re-export barrel** over `src/lib/api/*` modules — edit the modules, not the barrel.
- **Pagination:** `fetchAllRows()` (`src/lib/api/core.js`, mirrored for serverless in `api/_db.js`) is the ONLY sanctioned way to read a list that gets counted/aggregated. PostgREST truncates a plain select at 1000 rows with NO error, and this repo has shipped that bug three separate times. `.limit(n)` is NOT an escape hatch — PostgREST clamps it to max-rows, so `.limit(5000)` quietly returns 1000; use `fetchAllRows(f, { maxRows })`. Pass a FACTORY (a query builder is single-use), and give any ordered query a total sort (add `.order('id')`) or paging can skip/duplicate rows at a page boundary.
- **Volume forecast:** cold calling adds ~100 rows/day to `crm_outreach_log` team-wide. The
  `MAX_LOG_ROWS = 5000` ceiling in `src/lib/api/outreach.js` bounds the Tracker/Log table reads;
  at this rate the 30-day "All" view gets there in roughly two months, and past it the table
  silently shows a slice. Filter by type, or raise the ceiling, before it bites.
- All stage automation is **forward-only** (`advanceLeadStage`) — never regresses a lead, never touches client/passed. It deliberately skips `runStageSideEffects` to avoid double-counting.
- Reply↔pipeline sync is bidirectional: outreach marked 'replied' advances the lead to `responded`; lead dragged to responded+ flips its latest un-replied outreach entry to 'replied'.
- Leaving `meeting_booked` forward (into `warm_active` or beyond) auto-logs a 'meeting' activity — that's what the Dashboard Funnel counts as meetings. It fires on the way OUT because `meeting_booked` now means "agreed to meet," not "met."
- **Per-user outreach targets live in `src/lib/targets.js`** — pure and page-free, so they can be
  tested without importing a page component. They used to be exported from `pages/Dashboard.jsx`,
  which meant ColdCalls and OutreachTracker imported logic from a page and none of it was testable;
  that is how three phantom quotas survived. `Dashboard.jsx` re-exports them for old import sites.
  - `people.daily_outreach_target` / `weekly_outreach_target` (migration 032), set in Admin → All
    Users → Targets. **The default is 0 and 0 means "no target"** — the old 10/50 fallbacks are
    gone. Targets were deliberately zeroed Aug 2026 (low-volume, high-targeting motion) and stay
    **fluid** (Dev, Sept 2026). **Never reintroduce a non-zero default** — that is a quota nobody
    agreed to, and `test/no-phantom-quotas.test.js` fails if you do.
  - `hasTarget` **takes a number, not a person**. `hasTarget(person)` gives `Number({...})` = NaN,
    so it silently answers "no target" for everyone forever. ColdCalls did exactly that.
  - **Three phantom quotas found Sept 2026, all surviving the zeroing the same way** — the number
    was a literal in code rather than a read of the column, so setting the column to 0 never
    touched it. Dashboard's "Today's Outreach" card read the column (so it broke *visibly*, "8 / 0",
    and the scoreboard replaced it); OutreachTracker's "Today's Progress" hardcoded `/10`; and
    `getPersonDashboardStats` defaulted `dailyGoal = 10`, which its only caller never overrode, so
    the streak meant "consecutive days with 10+ touches" — a bar the team has never cleared (61
    touches team-wide in the busiest recent week), and the `dailyGoal > 0` guard written for the
    zeroed case was unreachable. If you add a meter, read the column and check `hasTarget` first.
- **`crm_settings` thresholds are editable in Admin (Sept 2026)** — `updateCRMSettings` +
  `STALENESS_SETTINGS` in `src/lib/api/misc.js`, UI in `src/components/StalenessSettings.jsx`.
  Until then the one row had been written 2026-02-05 and had **no write path and no UI at all**,
  while driving `calculateStaleness` / `getStaleLeads` and the Today tab's marks. At those values
  (`cold_outreach_threshold` 5, `warm_lead_threshold` 7, `active_conversation_threshold` 3) it
  flagged **68% of the live pipeline as stale** on 2026-09-29 — 92% of `meeting_booked`. A staleness
  colour red on two-thirds of the board carries no information.
  - **The live-impact column is the point**, not the inputs. Each threshold shows "flags N of M
    (x%)" against the real pipeline and updates as you type, and warns past 60%. The gap was never
    the ability to edit — it was having no way to see what a value does.
  - Writes are restricted to the three threshold keys and clamped to **1..365**. The same row holds
    `email_alerts`, `slack_alerts` and a dead `weekly_discovery_call_target`, so a permissive writer
    would let the UI stomp them; a 0 would make every aged lead instantly stale, which is the
    failure the editor exists to fix. `getCRMSettings` memoises 60s, so the writer busts the cache —
    without that the board keeps colouring against the old numbers and the save looks like it
    failed. Guardrail: `test/crm-settings-write.test.js`.
  - RLS allows it: `team_can_update_settings` is `FOR UPDATE USING (auth.uid() IS NOT NULL)`
    (migration 010), so any signed-in user could write it — the gate is that Admin is admin-only at
    the route. **Migration 057 adds `updated_by`** and the panel shows who last changed it: one row
    changing the colouring for the whole team needed a name on it, same lesson as `archived_by`.
  - `weekly_discovery_call_target` on that row still has **zero references** anywhere. Left in
    place, not dropped. The old Goals page is removed and the unused `crm_goals`/`crm_goal_*` tables were dropped (Dev's call, July 2026) — don't recreate them.
- **Cold calls (Sept 2026, `src/pages/ColdCalls.jsx`)** — they dial on CallHippo, ~20 dials
  per person per day, at buyers (`crm_leads`). Calls live in `crm_outreach_log`, **one row per
  DIAL**, `outreach_type='phone_call'` — so dials count toward the daily target, the streak and
  the digest for free (Dev's call: dials count, but pickups/conversations are what we manage on).
  - The outcome vocabulary and its predicates live in **`src/lib/callOutcomes.js`** and are
    mirrored by a CHECK constraint in migration 044. A test fails if the two drift apart.
  - **A gatekeeper is a pickup, NOT a conversation.** Same for a wrong number. Folding them
    together flatters the funnel by exactly the amount that matters. `isPickup` vs
    `isConversation` is the whole distinction the page exists to make.
  - Every call row still carries the legacy `status`, derived from the outcome via
    `statusForOutcome()`, so reply rate / the weekly digest / the pipeline response filter keep
    reading one column and never learn what a gatekeeper is. Never write `status` on a call row
    by hand — `logCall`/`updateCall` derive it.
  - `not_interested` maps to `replied` on purpose: they responded. It advances the lead to
    `responded`, and the caller moves it to `passed` from there.
  - `do_not_call` is a real column on `crm_leads`, filtered in SQL — the call queue must never
    load someone who asked not to be called.
  - Recordings are a pasted CallHippo URL on the call row (`recording_url`).
  - **The auto-import SHIPPED** (`api/callhippo-sync.js`, daily cron 02:00 UTC) — it is a poll of
    their activity feed, not the webhook this file used to call the obvious next step, and
    `provider_call_id` (unique) is what makes it idempotent. Three facts its header proves against
    their API and that constrain anything built on it:
    - **Call logs older than one month are refused on this plan.** There is no backfill; a dial
      not imported within 30 days is gone. That is why it runs daily and why the raw record is
      kept in `provider_payload` forever.
    - **Every call is logged under one shared seat**, so their API cannot say who dialled.
      Imported rows arrive **UNCLAIMED** — `logged_by` NULL — and a person claims their own on
      the ColdCalls **Claim** tab (badged with the count). Guessing an owner would put invented
      numbers on somebody's scorecard.
    - **Their data carries no outcome** — `callStatus` says the line connected, not that you
      reached a decision maker — so `call_outcome` stays NULL for a human tap, and the funnel
      counts an unclassified dial as a dial and nothing more.
    - Matching to a lead is `phoneKey` (last 10 digits) against `crm_leads.phone`; exact string
      matching linked 6 of 51 real calls, last-10 linked 35.
    - The sync writes its own `crm_cron_runs` heartbeat and `GET /api/health` reports it as
      `callhippo_sync` (stale/critical flags included).
    - **Live state 2026-09-29: 62 of the 74 `phone_call` rows came from the sync, 35 of them
      linked to a lead, and ZERO are claimed or classified.** An unclaimed dial is real work
      sitting outside every per-person count — the scoreboard reports it as unattributed
      outreach and never folds it into a person's row. `matched_to_lead: 0` in a run summary
      means nothing was newly inserted that run; it is not a matching failure.
- **Notifications are derived, not typed in (Sept 2026).** The bell used to watch one
  column — `crm_leads.next_follow_up_date`, scoped to `assigned_to` — so it nagged the whole
  team about ~10 rows while 158 leads that had *replied* sat untouched for over a week and 158
  engaged leads had no owner at all (every notification surface filters on `assigned_to`, so an
  unowned lead was structurally invisible). `src/lib/api/notifications.js` now derives the feed
  from state the DB already holds: promised callbacks (`crm_outreach_log.callback_at`, **time
  preserved** — a 3pm callback is not "sometime today"), demos (`crm_demos.demo_datetime`),
  scheduled follow-ups on leads **and on sellers/partners** (those columns existed since
  migrations 033/020 and nothing had ever read them), engaged leads gone quiet, and unowned
  engaged leads (admin-only).
  - Staleness is **continuous**. `getFollowUpsDue` in `today.js` still pings on
    `marks.has(daysStale)` — day 3/7/14 *exactly*, then silence forever; that exact-match is why
    179 engaged leads scored nothing. Don't copy that pattern.
  - There is **no display floor for follow-ups**. The old page hid anything >14 days overdue.
    Forgetting is now an explicit act — you archive the lead. If it's in the pipeline, it counts.
    **Superseded in one specific place (Sept 2026, Dev's explicit call):** the 30-day *disposition*
    breach IS windowed — see `STALE_SURFACE_WINDOW_DAYS` below. The two rules solve different
    problems: no-floor stops a follow-up going quiet forever after day 14; the window stops a
    73-lead backlog landing on one person in a single morning. The backlog is still counted and
    still flagged — only the nagging is windowed.
  - Sources run under `Promise.allSettled`: one failing source degrades that source and is
    reported in `errors`, rather than silently shortening the list.
  - The badge counts overdue + due-today only. Never count upcoming work into it.
- **Every live lead always has a next reminder (Dev, 2026-11-16).** "There should always be an
  automatic follow-up reminder, unless we are marking the lead as dead — whether that's 30 days,
  90 days." Policy in `src/lib/followUpPolicy.js` — change the interval (`DEFAULT_FOLLOW_UP_DAYS`,
  30) there only. Guardrail: `test/always-a-reminder.test.js`.
  - Completing a follow-up (Touched, Reached out) schedules the next one 30 days out; a touch on a
    lead with no reminder gives it one; an **early** Touched leaves a future reminder where it is
    (it used to wipe it). Reached out consumes a future one on purpose — it is explicitly about
    that follow-up. A finished cadence falls back to the default. The old Clear / ✕ buttons are
    now "+30 days" (`snoozeFollowUp`, keeps a cadence, never pulls a date earlier). "Still working"
    on the 30-day clock with no date gives a reminder-less lead the default.
  - **Scope: leads that have replied** (`REMINDER_STAGES` = responded, meeting_booked,
    warm_active, reach_out_later — the Today set). Not `outreach`: a board bulk touch on 150
    never-replied leads would otherwise land 150 reminders in the bell on one morning.
  - **The automatic check-in is a safety net, not a promise** (`isDefaultReminder`: note is
    "30-day check-in"). "Gone quiet" and Today's day-3/7/14 marks only fire on leads with no
    promise, so they treat it as none — otherwise the 30-day floor would mute them for a month.
    One lead, one reason: once the check-in is inside the 14-day follow-up window, "gone quiet"
    skips it.
  - **Dead ends reminders on every path**: `updateLead`/`moveLead` to `passed` null the date and
    cadence (`DEAD_REMINDER_RESET`), as does `disposeLead`'s dead.
  - **Not done, by choice:** no backfill (a one-shot run would land hundreds of reminders on the
    same day 30 days later — they get one the next time they're touched), and none at lead
    creation. Explicitly blanking the date in a form or via the API is still allowed.
- **Snooze menu + typed updates (Dev, 2026-11-28).** "Add more options to the snooze. And a manual
  way to give an update ... I can type 'reach out in the start of the new year' and it pops up on
  Today in Jan."
  - **One snooze list** in `src/lib/snoozeOptions.js` (Tomorrow → 6 months, Next Monday, Start of
    next month, Start of next year Oct–Nov, Pick a date), rendered by `SnoozeMenu.jsx` on the Today
    row, Today's bulk bar and Notifications ("Later ▾" next to +1d/+1w/+30d). `{days}` options go
    through `snoozeFollowUp`; `{date}` options through `snoozeFollowUpTo` (exact date, shifts a
    running cadence, never deletes it). Today's row snooze used to write `next_follow_up_date` raw.
  - **The Today queue now skips a lead with a deliberately set future date** (`hasFuturePromise`:
    future and NOT the automatic "30-day check-in"). Before this the queue ignored the date entirely,
    so a snooze lasted until the next page load. The automatic check-in still does not hide a lead —
    if it did, every touched lead would vanish for 30 days. Snoozing drops the default note
    (`snoozeNoteFor`) so a snooze counts as a promise.
  - **Typed update** (`LeadUpdateBox.jsx`, "Update" on each Today row and "Log an update" on the lead
    page): `src/lib/reminderParse.js` reads the date from the words in the browser (free, instant,
    returns null rather than guessing); if it can't, "Read it with Claude" — a deliberate click —
    asks `/api/analyze-transcript` with `action: 'parse_reminder'` (`api/_reminder-ai.js`; not its
    own route because of the 12-function cap). **The date is always shown and editable before
    saving.** `logLeadUpdate` writes a note activity (`Update — …`, or `Followed up (update) — …`
    when the follow-up was due, so the scoreboard counts it) and sets the reminder with the words as
    its note. It ends a running cadence: a date someone was told beats the automation.
  - It surfaces in Today's "Follow-ups due" from 14 days before the date (`RECENT_WINDOW_DAYS`,
    existing behaviour), and only for responded-and-beyond leads — an `outreach` lead never shows on
    Today. Guardrails: `test/reminder-parse.test.js`, `test/snooze-options.test.js`,
    `test/lead-update.test.js`.
- **Archiving leads (migration 049).** `crm_leads.is_archived` / `archived_at` /
  `archived_reason`, mirroring `people.is_archived` (029). Archived leads are out of every board,
  count, queue and notification, but **nothing is deleted** and un-archiving is one flag flip.
  Admin → "Archive old leads" is preview-first (per-stage breakdown before any write) with a
  one-click undo keyed on `archived_at`; per-lead Archive/Restore is on the lead detail page, and
  the Pipeline board has a Show/Hide Archived filter.
  - **Dedupe deliberately still sees archived leads** (`findDuplicateLead`, the import probe in
    `queue.js`). Filter them out and the next import re-creates the entire archive as new leads.
    There's a guardrail test on this — don't "fix" it.
  - Clients are never swept. `getLeads` takes `{ includeArchived }`; `/api/leads` takes
    `?include_archived=true`; `/api/analytics` excludes them unconditionally.
- **Lead health: required info + the running 30-day clock (Sept 2026, Dev's call).** Policy lives
  in `src/lib/leadHealth.js` — pure, so the flag on the lead page and the count on the scoreboard
  can never disagree. Migration 052 added `lead_channel`, `buying_timeline`, `prior_acquisitions`,
  `engagement_model`; `lead_type` and `investment_thesis` are reused.
  - **It is a FLAG, NEVER A GATE.** Dev: "it will be a basic flag if it's not all the info."
    Nothing blocks a save — not the UI, not `POST/PATCH /api/leads`. A hard gate in a shared CRM
    gets worked around and you get invented data instead of a flag (this DB already carries three
    leads with fabricated enrichment).
  - **Two tiers, and don't collapse them.** `lead_channel` + `lead_type` are required from
    `responded`; all six from `meeting_booked` (Dev's words: "a minimum amount of information once
    you're putting it in MeetingBooked"). Requiring all six from `responded` flagged **115 of 116**
    engaged leads — a flag that is always on is not a flag. Nothing is required at `outreach`.
  - **The 30-day clock is a RUNNING clock** — a rolling window from last touch that resets when the
    lead is worked, evaluated continuously. Do NOT reintroduce the `marks.has(daysStale)`
    exact-day-match pattern; that is why 179 engaged leads scored nothing. A lead with a follow-up
    scheduled today-or-later is never in breach (same rule as the archive sweep — two surfaces
    disagreeing about whether a lead is abandoned makes both untrustworthy).
  - `lead_channel` is its own column, NOT more values in `lead_source`: Dev wants a countable
    inbound-vs-outbound split ("in sales we put in 30 hours, in SEO 10"), which needs a closed
    vocabulary. Options are admin-editable via `crm_field_options` (`useFieldOptions` hook).
    - **Migration 058 derived it for the 152 leads with an `import_batch_id`** → `Outbound —
      LinkedIn`. That is a fact, not a guess: `bulkCreateLeads` accepts nothing but LinkedIn
      profile URLs (it filters through `normalizeLinkedInUrl`), so those rows are profiles WE
      collected. NULL-only, so a hand-set value is never overwritten.
    - **Deliberately NOT derived:** the 47 leads with outreach rows but no import batch
      (`outreach_type` says how we *contacted* them, not how they *found* us — an inbound lead we
      later messaged looks identical), the 430 with no evidence, and `lead_source = 'LinkedIn'`
      alone, which is ambiguous in exactly the direction that matters. Those need a human, which is
      what the Pipeline board's bulk **Set channel** action is for.
    - **Finding them is the board's "Needs Attention" filter** (`src/lib/leadFilters.js`, Sept
      2026) — the bridge from a scoreboard breach *count* to the actual rows, which did not exist
      before: 476 of 629 live leads had no channel and the only way to find one was to read cards
      across five stage columns. Options are No channel set · Missing required info · No way to
      reach them · Past the 30-day clock (this month) · Stale backlog, each with a live count, and
      every predicate but the first **delegates to `leadHealth.js`** so the dropdown can never
      disagree with the lead-page flag. `missing_channel` deliberately checks the column directly
      and is **NOT stage-gated** — the policy only requires a channel from `responded`, but 379 of
      the 476 sit at `outreach` and a known-LinkedIn import is answerable today. Needs update and
      Backlog stay two options for the same reason the scoreboard keeps two columns. Guardrail:
      `test/lead-filters.test.js`.
  - **A contact method is required from `responded` (Sept 2026)** — the `contact` entry in
    `REQUIRED_LEAD_FIELDS` uses `anyOf: ['email','phone','linkedin_url']`, satisfied by any one of
    them. Measured 2026-09-29: of 56 leads at `responded` — people who had already replied —
    **10 were reachable by nothing at all and ZERO had an email**; 1 of 12 `meeting_booked` and
    **9 of 9 clients** were unreachable too. 30 of 118 engaged leads in total. Qualification data
    is useful; a contact method is the difference between a lead and a name, which is why it is
    listed first. `isUnreachable(lead)` is exported separately — "unreachable" is a different kind
    of problem from "unqualified".
- **Tags are lists (Sept 2026).** `crm_tags` / `crm_lead_tags` have existed since migration 003 and
  the app could read, assign and unassign tags — but there was **no create path anywhere** and
  nothing could filter by one. So the vocabulary was frozen at the 8 rows migration 003 seeded
  (which is why "Met at Conference" exists as a generic label and no actual conference name ever
  could), and 8 lead-tag links existed across 596 leads. Three-quarters built, therefore unused.
  Dev: "more tags like the conference I met them at or if they came through linkedin, so we can
  create lists."
  - `createTag` matches names **case-insensitively** against existing tags and returns the existing
    one rather than erroring — `crm_tags.name` is UNIQUE, so "SaaS Connect"/"saas connect" would be
    two tags that render identically. Same casing bug that duplicated `people` rows.
  - `addTagToLeads` upserts on `(lead_id, tag_id)` — that pair is the PK, so a plain insert would
    raise 23505 when re-tagging a lead already in the list. Chunked at 200.
  - `getTagsByLead` is paged and totally sorted; it backs the Pipeline board's **Tag** filter, which
    is what makes a tag a list. Bulk-tag lives on the board's selection bar (`+ New tag…` creates
    inline). Management is Admin → Tags: create, rename, usage counts.
  - **Rename, never delete.** `crm_lead_tags` points at the id, so a rename carries every lead;
    deleting a tag would silently strip it from all of them. There is deliberately no delete.
  - **`GET/POST/PATCH/DELETE /api/leads?resource=tags` (Oct 2026)** gives the HTTP API the same
    four verbs: list/read, create (case-insensitive dedupe), bulk-assign (`?action=assign`,
    idempotent on `(lead_id, tag_id)`), and rename — plus unassign-one-link via `DELETE`. Before
    this, tagging was reachable only from the browser's Supabase session (`src/lib/api/misc.js`);
    an API-key caller had no path to tag anything, and direct table reads are blocked for the same
    reason the CRM API is the preferred access path generally. See `api/README.md` → Tags.
    **It is not its own `api/tags.js` file** — see the Hobby-plan function cap below; the logic
    lives in `api/_tags.js` and is dispatched from `api/leads.js`.
  - **TAGS ARE NOT `lead_channel`.** Channel is a closed vocabulary for one countable question
    (is inbound or outbound working). Tags are open-ended and arbitrary. Don't collapse either into
    the other. Guardrail: `test/tags.test.js`.
- **The 30-day disposition (migration 053, `disposeLead`, `DispositionModal`).** Dev: "the whole
  point of the thirty day thing is that the person who's responsible for the lead has to update
  it... if the lead is dead we have to mark it as dead, or if they've said get back to me after
  three months we need a way for the person to be updated like that."
  - Five answers: `working` (nothing wrong, answers the clock) · `later` (→ `reach_out_later`) ·
    `dead` (→ `passed`) · `investor` / `partner` (→ `passed`, reason recorded). One click from the
    flag on the lead page.
  - **`dead` REQUIRES a reason** from `crm_field_options.dead_reason` — admin-editable, so Admin →
    field options extends it with no deploy (Dev: "a drop down, to which they can add more
    reasons... the administration can be in the admin side"). **`later` REQUIRES a date** — "get
    back to me in three months" with no date is indistinguishable from forgetting. These are the
    only gates in the lead-health work, and they gate the *content of a deliberate action*, not the
    ability to save a lead.
  - `disposed_at` counts as a touch in `daysSinceTouch`, so answering the clock resets it. The
    clock asks "has someone said what is happening", not "has a row changed".
  - **Never archives and never deletes.** A passed lead keeps its row (stage `passed`) so the
    team can see what was lost and why. Archiving is a separate bulk admin act.
  - **Passed leads are NOT on the Pipeline board, by design** (Dev, 2026-11-13: "the past leads
    don't need to be on the board. We just need them in our database. We don't want to delete
    them."). `LeadsBoard.jsx` has no Passed column — don't add one. They stay queryable.
  - **Today's one-click Dead stays reason-free** (Dev, 2026-11-13, asked whether it should open
    the disposition popup to force a reason: "it does not need a reason... if they're dead, then
    they're dead"). Don't route it through `DispositionModal`. The modal's own `dead` reason
    requirement (above) is unchanged — it gates that deliberate 30-day answer only, and was not
    part of the question.
  - **`STALE_SURFACE_WINDOW_DAYS = 30`** — a breach surfaces only if it crossed the clock within
    the last 30 days. `isStaleBreach` stays true for the whole backlog (73 leads today; 41 surface,
    32 do not). If a refactor makes the two agree, 32 leads silently cease to exist — there is a
    guardrail test on exactly that.
- **Per-person scoreboard (`src/lib/api/scoreboard.js`, `src/components/Scoreboard.jsx`).** The
  panel Om asked for: outreach done, dials, meetings booked, follow-ups set/done, plus the three
  un-windowed breach counts (stale 30d, missing info, no transcript). Lives on the Numbers tab.
  - **It REPLACED the "Today's Outreach" card**, which drew a per-person progress bar against
    `daily_outreach_target`. Those targets were deliberately zeroed Aug 2026 and *every* person in
    the DB is 0/NULL, so the card rendered an empty bar and "8 / 0" for the one person logging
    work. Targets stay supported and **fluid** (Dev) — set one and it means something; don't
    resurrect a meter that divides by zero.
  - Meetings booked comes from `crm_lead_stage_events`, which is append-only and still holds
    retired stage names (`cold_outreach` 27, `warm_lead` 2). **Map old→new when grouping by stage**
    or history silently under-counts.
  - "Follow-up done" is matched on the `Followed up…` note prefix (`isFollowUpDoneNote`) —
    ugly, but it is the only marker. Two writers produce it: `followUpNote` (Reached out — a typed
    note keeps the prefix since 2026-11-15; before, it was written bare and never counted) and
    `touchNote` (Touched, only when it completes a DUE follow-up). Guardrail:
    `test/follow-up-done.test.js`. Do NOT count all notes: 214 of the last 416 activities were
    auto-generated "Lead created in CRM" rows, which would turn one import into a week of work.
  - Team totals sum **only the listed rows**; unattributed outreach is reported separately, never
    folded in. `dev+localtest` is filtered out of every per-person grid.
  - Two stale columns, not one: **Needs update** (`staleThisMonth`, crossed the clock in the last
    30 days — this week's work) and **Backlog** (`staleBreaches`, everything past it). Collapsing
    them loses Dev's distinction between work and debt.
  - **Archiving a person prompts to hand over their book (Sept 2026).** `setUserArchived` only
    flips `people.is_archived`; every per-person surface filters on `assigned_to`, so an archived
    owner's records went **invisible-but-owned** — worse than unassigned, because the unassigned
    banner could not see them either. Pravar (id 17) was archived and still held 1 lead and 2
    sellers months later. Admin → archive now calls `countOwnedRecords`, says what they hold, and
    offers `reassignOwnedRecords`.
    - It moves **`assigned_to` only** (plus `assigned_by`/`assigned_date` so the metadata stays
      coherent). `created_by`/`logged_by`/`changed_by` are **history** — rewriting them would
      falsify past weeks' attribution in the digest and the scoreboard. The person who left keeps
      the credit for the work they did. Guardrail: `test/reassign-on-archive.test.js`.
- **"Meetings" means one thing, defined in `src/lib/meetingCounts.js`** (Sept 2026, Dev: "Sage and
  CRM should not at all disagree with meetings"). They did — three numbers were in play:
  - The Monday Sage digest counted `activity_type IN ('call','meeting')` and printed the total as
    "meetings", so **a logged phone call was reported to Dev as a meeting**. Fixed: held-only.
  - That activity is auto-logged when a lead **LEAVES** `meeting_booked` (because the stage means
    "agreed to meet", not "met") — so it is a meeting **HELD**. The digest's own comment claimed it
    counted leads *entering* meeting_booked, which was wrong in both directions and is how the
    drift survived review.
  - The scoreboard counted stage events **INTO** `meeting_booked` — a meeting **BOOKED**.
  Both are worth knowing ("is work coming" vs "did work land"). The module defines `isMeetingHeld`,
  `isMeetingBooked` and `canonicalStage`; the digest and the scoreboard both import it, and
  **neither says "meetings" without saying which**. The digest prints "meetings held"; the
  scoreboard has separate Booked and Held columns. `api/` can import pure `src/lib` modules — it
  already does for `linkedin.js` and `task-tracker.js`. Guardrail: `test/meeting-counts.test.js`.
- **Transcript digest (`src/components/TranscriptDigest.jsx`)** — every call with a lead
  summarised at the top of the lead page (Om: "a summarized meeting note for all 3 transcripts in
  one place... all I'd need to jog my memory"). A pure **read** of `ai_analysis`, which
  `api/analyze-transcript.js` already computes and stores when a transcript is pasted (26 of 39 on
  file have one), so it **costs no API credits** — the credit concern applies to generating
  analysis, which stays a deliberate click. Unanalysed transcripts are listed as unanalysed, never
  skipped: a silently shorter list reads as "no call happened".
- Today tab (`src/pages/Today.jsx`): shows each person's work for that day — that's its whole job; don't redesign it into another pipeline view. Shipped July 2026 (`feature/today-tab` PR merged).
  - **Responded-and-beyond only (Dev, Nov 2026).** Every lead read on the tab — queue, follow-ups,
    the overdue counter, the unassigned banner — filters `stage IN TODAY_ENGAGED_STAGES`
    (`responded`/`meeting_booked`/`warm_active`; follow-ups also keep `reach_out_later`, who did
    respond). An `outreach` lead has never answered and belongs to Cold Calls / Tracker / Pipeline.
    MCP `get_my_day` inherits it via `getTodayQueue`. Guardrail: `test/today-responded-only.test.js`.
  - **"Touched" and "Reached out" are deliberately different words** (Dev, 2026-11-13): touched =
    a lead you are already in conversation with; reached out = first outreach. Don't unify the
    button labels across Today and Notifications. Note they also write different activity notes
    (`markLeadTouched` → `Touched…`, `logFollowUpTouch` → `Followed up…`). **Resolved
    2026-11-15 (Dev: yes):** a Touched on a lead that HAS a follow-up (date or cadence) is a
    follow-up done **when it is due** (`isDueFollowUpTouch`: follow-up date today or earlier, or the
    row came from Today's "Follow-ups due" section — which includes the dateless day-3/7/14 marks).
    Then `touchNote` writes `Followed up (touched)…` and the scoreboard counts it. An early touch, a
    bulk touch on the board ahead of the date, or a lead with no follow-up stays `Touched…`. Applies from that date —
    older Touched rows can't be told apart after the fact, so there is no backfill.
- **Card click on the Pipeline board opens the lead in a popup** (Dev, 2026-11-13 — same as the
  other boards), with an "Open full page" link to `/leads/:id` for everything else. The popup is
  `LeadForm` in edit mode and saves only the fields that changed, through the same `updateLead`
  path as the detail page. Dragging still goes through `moveLead`.
- **The left menu is data, in `src/lib/nav.js`** (Sept 2026) — pure and icon-free (names resolved
  to elements by an `ICONS` map in `Layout.jsx`) so `test/nav-shape.test.js` can pin the shape in
  the node-environment suite. Adding a tab means editing that module, and the test will tell you
  the item count changed. An analyst sees 10 items, an admin 13.
  - **`/today` is a merged workspace** (`src/pages/TodayWorkspace.jsx`): Today + Notifications +
    Numbers (Dashboard) as sub-tabs under ONE menu entry, using the app's `.tabs`/`.tab` pattern.
    It is a shell — each sub-tab mounts the existing page component untouched, and only the
    active one is mounted, so the page does not fetch three times. They were three answers to
    "what should I do today" and overlapped in their reads (Today + Dashboard both call
    `getMovementWeekOverWeek`; Dashboard + Analytics both call `getOutreachStatsByPerson`).
  - The overdue badge moved to the **Today** nav entry. Don't add a second one to the
    Notifications sub-tab — it would duplicate a number already on screen and cost a second
    `useNotificationCount`, which derives the whole feed on mount/focus/change/5-min poll.
  - **`/notifications`, `/dashboard` and `/outreach-queue` are still live routes.** Losing a tab
    never means losing a page here — deep links, bookmarks and the command palette keep working,
    and restoring a tab is one line in `nav.js`. There's a guardrail test on this.
- Dev's standing product decisions: all five contact tables stay (leads, sellers, investors,
  partners, demos) — July 2026, unchanged. **A sixth landed Oct 2026: `crm_italy_pipeline`**
  (migration 059, `/italy`, `src/lib/api/italy-pipeline.js`, `ItalyBoard.jsx`) — the Italy effort,
  deliberately MIXED (sellers, buyers, brokers, ecosystem contacts in one board, told apart by
  `contact_type`: seller | buyer | broker | other). Kept out of `crm_leads` for the same reason
  `crm_sellers` is: buyside ecosystem contacts must not enter the sales funnel's conversion maths,
  the outreach tracker or the dashboard. Stages: sourced → contacted → engaged → active →
  closed/passed. Tracker/Queue/Log remain three separate **pages**
  (July 2026), but **Sept 2026 (Dev's call) removed Queue's top-level tab and made Log
  admin-only**: `getOutreachQueue` ("my leads at stage outreach with no outreach_log row at all",
  grouped by import batch) is a subset of Today's queue and Cold Calls has its own Queue sub-tab;
  Log reads team-wide history and self-scopes to the one person for a non-admin, making it a
  weaker Tracker. Queue's unique affordance was the import-batch grouping — that's what an
  analyst gives up.

- **Existing clients (Dev, 2026-12-11, migration 072, `/clients`, `src/lib/api/clients.js`,
  `src/lib/clientHealth.js`).** "We can see each client the work thats been happening and what are
  the touch points and what are we doing good or not good." A client is a `crm_leads` row at stage
  `client`; nothing new to keep in step. Touch points are its activities (a `note` and an
  `outreach_batch` are NOT a client touch; SOP 3: 7 days green, 14 the limit). The work is
  `crm_sellers.client_lead_id` (set "For client" on the seller form), `sent_to_client_at` (a deal
  sent: one of the 3 a month) and `meeting_date` (an owner conversation), plus a weekly
  `outreach_batch` activity carrying `outreach_count`. Buy-side clients are judged against the
  promise (3 deals / 10-20 conversations / 500+ outreach a month); a `Mandate: Sell-side` tag
  switches the funnel checks off. Pace runs one week behind the calendar (`paceFraction`) so nobody
  is "behind" on the 1st. A missing outreach count is flagged as missing, never read as zero.
  Guardrail: `test/client-health.test.js`.

## Dev environment

- Stack: Vite 7 + React 19 + react-router 7 + supabase-js; serverless functions in `api/` (plain JS, Vercel style).
- Checks: `npm run lint` (0 errors, warnings remain), `npm test` (vitest), `npm run build`. All three run on every PR to main via `.github/workflows/ci.yml` — Vercel deploys from origin/main with no gate of its own, so CI is the gate.
- **A red `Vercel` check on a PR is not necessarily a broken build (Oct 2026).** This account is on
  a plan with a daily deploy cap, and every push costs two deployments — one Preview, one
  Production. A burst of merges hits it: 19 deployments across 2026-09-29/30 produced
  `Deployment rate limited — retry in 24 hours`, with the GitHub check reported simply as `fail`.
  **Read the check's detail before concluding anything is broken**, and verify production itself
  (`curl` the page and `/api/health`) rather than inferring from the check.
  - The `build` job in `ci.yml` is the real gate and is unaffected by the cap. A docs-only PR whose
    `build` passes is safe to merge over a rate-limited Vercel check — there is nothing to deploy.
  - A **code** change merged while rate-limited lands on `main` WITHOUT deploying, so `main` and
    production silently diverge until the cap resets. `/ship-verify`'s bundle-hash check is what
    catches this; do not claim a code fix is live during a rate-limit window.
  - Checked 2026-10-01: there is **one** `pocket-fund-crm` project, in one team
    (`devs-projects-4104f3bb`), deploying 1 Preview + 1 Production per push — no twin doubling
    anything in this account. Any "a duplicate Vercel project double-builds this repo" warning is
    stale as far as this account can see; it is not in any repo file.
- The test suite (`test/`) is **guardrails, not coverage** (Aug 2026). It pins the trap-prone machinery that keeps getting broken: forward-only `advanceLeadStage`, the reply↔pipeline sync and meeting auto-log in `moveLead`, the digest's "everyone, zeros included" + TEAM-sums-only-listed-rows rules, and `fetchAllRows` paging. Don't chase coverage; do add a guardrail when you fix a silent-failure bug. `test/helpers/fake-supabase.js` is a recording mock, not a query engine — it records operations, it does not filter or sort.
- Run: `npm install && npm run dev`. Build: `npm run build`. Lint: `npm run lint`.
- `.env` is gitignored — fresh worktrees need the two `VITE_` values (unquoted). `.env.local` comes from `vercel env pull`.
- Local `npm run dev` runs the SPA only; `api/*` functions do not run locally without `vercel dev`.
- `@sentry/react` is installed but there is **no Sentry project yet** — don't look for one when debugging production, and don't claim errors are tracked.
- The Apify lead finder (`scripts/apify-lead-finder.js`, `APIFY-SETUP.md`) is **abandoned** (Dev: good idea, not pursued). Don't revive or maintain it. `apify-client` stays in package.json only because that script imports it — nothing else in the app uses Apify since `daily-leads-v2` was removed.
- `bot/` is a separate Telegram bot (grammY + Claude + Supabase service key) with its own package.json — **not currently running anywhere** and not part of the Vercel deploy. Dev's call (July 2026): low priority — keep the code but don't maintain, fix, or extend it unless he asks.

## Related docs

- `api/README.md` — full HTTP API reference.
- `docs/PRODUCT-AUDIT.md` — product audit (some recommendations explicitly rejected by Dev, see above).
- `APIFY-SETUP.md`, `SECURITY-SETUP.md`, `LEAD-IMPROVEMENTS-README.md`, `OUTREACH-TRACKER-README.md` — feature-specific setup notes.
- CRM↔task-tracker integration: tracker side lives in the `marseille` workspace / task-tracker-hazel.vercel.app (see `CRM-TT-INTEGRATION-HANDOFF.md` there).

<!-- code-review-graph MCP tools -->
## MCP Tools: code-review-graph

This project has a knowledge graph. **Prefer the code-review-graph MCP
tools over Grep/Glob/Read when the server is connected** — the graph is
faster, cheaper (fewer tokens), and gives you structural context
(callers, dependents, test coverage) that file scanning cannot. The
server is sometimes flaky/disconnected; when it is, fall back to
Grep/Glob/Read without ceremony instead of waiting on it.

### When to prefer graph tools

- **Exploring code**: `semantic_search_nodes` or `query_graph` instead of Grep
- **Understanding impact**: `get_impact_radius` instead of manually tracing imports
- **Code review**: `detect_changes` + `get_review_context` instead of reading entire files
- **Finding relationships**: `query_graph` with callers_of/callees_of/imports_of/tests_for
- **Architecture questions**: `get_architecture_overview` + `list_communities`

Fall back to Grep/Glob/Read when the graph doesn't cover what you need or the server is down.

### Key Tools

| Tool | Use when |
| ------ | ---------- |
| `detect_changes` | Reviewing code changes — gives risk-scored analysis |
| `get_review_context` | Need source snippets for review — token-efficient |
| `get_impact_radius` | Understanding blast radius of a change |
| `get_affected_flows` | Finding which execution paths are impacted |
| `query_graph` | Tracing callers, callees, imports, tests, dependencies |
| `semantic_search_nodes` | Finding functions/classes by name or keyword |
| `get_architecture_overview` | Understanding high-level codebase structure |
| `refactor_tool` | Planning renames, finding dead code |

### Workflow

1. The graph auto-updates on file changes (via hooks).
2. Use `detect_changes` for code review.
3. Use `get_affected_flows` to understand impact.
4. Use `query_graph` pattern="tests_for" to check coverage.
