# Pocket Fund CRM — API Reference

**Base URL:** `https://pocket-fund-crm.vercel.app`

All endpoints are Vercel Serverless Functions. CORS is enabled (`*`).

---

## Authentication

Every request must include your API key via **one** of:

| Method | Format |
|--------|--------|
| Header (preferred) | `x-api-key: YOUR_KEY` |
| ~~Query param~~ | **Removed Sept 2026** — `?api_key=` leaked the key into access logs, browser history and `Referer` headers. Use the header. |

The key is stored in the `CRM_API_KEY` Vercel environment variable.

**401 Response** (missing or invalid key):
```json
{ "error": "Unauthorized. Provide valid x-api-key header." }
```

> **Cron endpoints** (`weekly-digest`, `callhippo-sync`, `health`) use `Authorization: Bearer CRON_SECRET` instead — the first two are triggered automatically by Vercel Cron; `health` is for manual/monitoring use.

---

## Endpoints Overview

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | [`/api/leads`](#get-apileads) | API key | List leads (filterable) |
| `GET` | [`/api/leads?id=`](#get-apileadsid123) | API key | Get single lead by ID |
| `POST` | [`/api/leads`](#post-apileads) | API key | Create a new lead |
| `PATCH` | [`/api/leads?id=`](#patch-apileadsid123) | API key | Update a lead (assignment, stage, follow-up, notes) |
| `GET` | [`/api/activities`](#get-apiactivities) | API key | List lead activities |
| `POST` | [`/api/activities`](#post-apiactivities) | API key | Log an activity on a lead |
| `GET` | [`/api/analytics`](#get-apianalytics) | API key | Pipeline analytics & conversion rates |
| `POST` | [`/api/analyze-transcript`](#post-apianalyze-transcript) | API key | AI analysis of a sales call transcript |
| `POST` | [`/api/enrich-linkedin`](#post-apienrich-linkedin) | API key | Summarise the CRM context on a lead (does not read LinkedIn) |
| `GET` | [`/api/investors`](#get-apiinvestors) | API key | List investors (filterable + searchable) |
| `GET` | [`/api/investors?id=`](#get-apiinvestorsid123) | API key | Get single investor by ID |
| `POST` | [`/api/investors`](#post-apiinvestors) | API key | Create a new investor |
| `GET` | [`/api/leads?resource=tags`](#get-apileadsresourcetags) | API key | List tags (all, one lead's, or with usage counts) |
| `POST` | [`/api/leads?resource=tags`](#post-apileadsresourcetags) | API key | Create a tag (or return existing on name match) |
| `POST` | [`/api/leads?resource=tags&action=assign`](#post-apileadsresourcetagsactionassign) | API key | Bulk-apply a tag to leads |
| `PATCH` | [`/api/leads?resource=tags&id=`](#patch-apileadsresourcetagsid123) | API key | Rename a tag |
| `DELETE` | [`/api/leads?resource=tags&lead_id=&tag_id=`](#delete-apileadsresourcetagslead_id123tag_id11) | API key | Unassign a tag from one lead |
| `GET`/`POST`/`PATCH` | [`/api/leads?resource=partners`](#partners) | API key | Partners board (no delete) |
| `GET`/`POST`/`PATCH` | [`/api/leads?resource=podcast`](#podcast-guests) | API key | Podcast guest board (no delete) |
| `GET`/`POST`/`PATCH` | [`/api/leads?resource=client-kpis`](#client-kpis-and-gaps) | API key | A client's KPIs (archive, no delete) |
| `GET`/`POST` | [`/api/leads?resource=client-kpi-readings`](#client-kpis-and-gaps) | API key | KPI actuals per period (upsert) |
| `GET` | [`/api/leads?resource=client-gaps`](#client-kpis-and-gaps) | API key | What each client record is still missing |
| `GET` | [`/api/leads?resource=sales&view=dashboard`](#sales-funnel) | API key | The Sales page: meetings held (new people), follow-ups, proposals, clients, per person |
| `GET` | [`/api/leads?resource=sales&view=first_meetings`](#sales-funnel) | API key | One row per lead: its first held meeting or call (what the tracker's Plan card counts) |
| `GET` | [`/api/leads?resource=sales&view=proposals`](#sales-funnel) | API key | The proposals board |
| `GET` | [`/api/leads?resource=sales&view=briefing&person_id=`](#sales-funnel) | API key | One person's briefing |
| `POST` | [`/api/mcp`](#remote-mcp-server) | API key (header) or OAuth (Supabase) | Remote MCP server — the HTTP API above, as MCP tools |
| `POST` | [`/api/events/fire`](#post-apieventsfire) | Supabase JWT | Fire an internal app event (Task Tracker integration) |
| `GET`/`POST` | [`/api/weekly-digest`](#cron-jobs-internal) | Cron secret | Monday heartbeat + CallHippo watchdog (Mon 03:30 UTC) |
| `GET` | [`/api/weekly-digest?view=data`](#cron-jobs-internal) | API key | Per-analyst week rollup as JSON (read by the tracker's /plan page) |
| `POST` | [`/api/callhippo-sync`](#cron-jobs-internal) | Cron secret | Import CallHippo dials into `crm_outreach_log` (daily) |
| `GET` | [`/api/health`](#cron-jobs-internal) | Cron secret | Missing-env + cron heartbeat report |

---

## Leads

### GET /api/leads

List leads with optional filters. Returns newest first.

**Query Parameters:**

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `stage` | string | — | Filter by pipeline stage |
| `lead_type` | string | — | Filter by lead type |
| `limit` | integer | `100` | Max results to return |
| `include_archived` | `true` | off | Include archived leads (excluded by default, so this agrees with the app's boards) |

> **Archived leads are excluded by default.** Archiving (`is_archived`) takes a
> lead out of the working surfaces without deleting anything — see the Archive
> section in `CLAUDE.md`. `/api/analytics` excludes them unconditionally, since
> those are the live pipeline's conversion rates.

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://pocket-fund-crm.vercel.app/api/leads?stage=warm_active&lead_type=PE%20Firm&limit=10"
```

**200 Response:**
```json
{
  "success": true,
  "count": 2,
  "data": [
    {
      "id": 33,
      "name": "Nemanja",
      "firm_name": "",
      "email": "nitroy2k@gmail.com",
      "phone": "",
      "linkedin_url": "",
      "lead_type": "Other",
      "deal_criteria": "",
      "stage": "warm_active",
      "last_activity_date": "2026-03-11T13:52:09.477+00:00",
      "last_activity_type": "note",
      "next_follow_up_date": null,
      "reach_out_later_date": null,
      "needs_sample_deals": false,
      "notes": "seller + buyer",
      "initial_conversation": null,
      "created_by": 1,
      "created_at": "2026-03-11T13:52:09.404447+00:00",
      "updated_at": "2026-03-11T13:52:09.870573+00:00",
      "lead_source": "Referral",
      "lead_score": 47,
      "score_last_calculated": "2026-03-11T13:52:09.644262+00:00",
      "aum": null,
      "investment_thesis": null,
      "portfolio_size": null,
      "fund_vintage": null,
      "recent_deals": null,
      "expected_close_date": null,
      "budget_discussed": null,
      "key_blockers": null,
      "decision_process_stage": null,
      "relationship_strength": "cold",
      "mutual_connections": null,
      "referral_details": null,
      "trust_level": null,
      "current_position": null,
      "past_experience": null,
      "education": null,
      "linkedin_headline": null,
      "enrichment_status": null,
      "enriched_at": null,
      "assigned_to": null,
      "assigned_by": null,
      "assigned_date": null
    }
  ]
}
```

---

### GET /api/leads?id=123

Fetch a single lead by its database ID.

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://pocket-fund-crm.vercel.app/api/leads?id=1"
```

**200 Response:**
```json
{
  "success": true,
  "data": {
    "id": 1,
    "name": "Underdogs",
    "firm_name": "",
    "stage": "warm_active",
    "lead_type": null,
    "created_at": "2026-02-10T19:36:53.336404+00:00",
    ...
  }
}
```

**404 Response** (ID doesn't exist):
```json
{ "success": false, "error": "Lead not found" }
```

---

### POST /api/leads

Create a new lead. Returns the full created lead object.

**Headers:**
```
x-api-key: YOUR_KEY
Content-Type: application/json
```

**Request Body:**

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `name` | string | **Yes** | Lead name (cannot be empty) |
| `assigned_to` | integer | **Yes** | Person id who owns this lead. Required — a lead with no owner is invisible to everyone but an admin under RLS, and absent from every per-person surface. `created_by` is accepted in its place; whichever you send, both are set. |
| `created_by` | integer | No | Defaults to `assigned_to` |
| `owner_email` | string | No | Use instead of `assigned_to` when you know who owns the lead but not their CRM id (the task tracker's call log does this). Matched case-insensitively against `people.email`; no match, an archived account, or two live matches is a 400. An explicit `assigned_to`/`created_by` wins. |
| `email` | string | No | |
| `phone` | string | No | |
| `firm_name` | string | No | |
| `linkedin_url` | string | No | |
| `lead_type` | string | No | See [Lead Type enum](#lead-type) |
| `lead_source` | string | No | See [Lead Source enum](#lead-source) |
| `stage` | string | No | See [Stage enum](#stage). Defaults to `outreach` |
| `deal_criteria` | string | No | e.g. `"B2B SaaS, $1-5M revenue"` |
| `notes` | string | No | |
| `initial_conversation` | string | No | |
| `needs_sample_deals` | boolean | No | Defaults to `false` |
| `next_follow_up_date` | string | No | ISO date (`YYYY-MM-DD`) |
| `reach_out_later_date` | string | No | ISO date (`YYYY-MM-DD`) |
| `nda_url` | string | No | Google Drive link to the signed NDA. Must start with http(s):// (DB CHECK, migration 068). Also PATCHable. |
| `service_agreement_url` | string | No | Google Drive link to the signed service agreement. Same rule. Also PATCHable. |
| `mandate_doc_url` | string | No | Link to the client's mandate file (migration 075, Dev 2026-12-24). http(s) only. Also PATCHable. |
| `mandate_checklist_url` | string | No | Link to the mandate checklist. http(s) only. Also PATCHable. |
| `tracker_client_id` | integer | No | Task-tracker `clients.id` of the same business (positive integer or null). Also PATCHable. `firm_name` (the business name) is PATCHable too. |
| `agreement_status` | string | No | `not_sent` / `sent` / `signed` / `ended` (or null). Migration 076, Dev 2026-12-24. Also PATCHable. |
| `agreement_signed_on` | string | No | ISO date the agreement was signed. Also PATCHable. |
| `retainer_amount` | number | No | Monthly retainer, 0 or more; pair with `retainer_currency`. Also PATCHable. |
| `retainer_currency` | string | No | `USD` / `INR` / `EUR` / `GBP`. Also PATCHable. |
| `success_fee_terms` | string | No | Success fee in plain words. Also PATCHable. |
| `engagement_start_on` / `engagement_end_on` | string | No | ISO dates. Also PATCHable. |
| `aum` | string | No | Assets under management |
| `investment_thesis` | string | No | |
| `portfolio_size` | number | No | |
| `fund_vintage` | string | No | |

> Fields not in this list (e.g. `id`, `created_at`, `lead_score`, `last_activity_date`) are ignored — they are system-managed.

**Example:**
```bash
curl -X POST \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Jane Smith",
    "assigned_to": 16,
    "email": "jane@acmecap.com",
    "firm_name": "Acme Capital",
    "lead_type": "PE Firm",
    "lead_source": "LinkedIn",
    "stage": "warm_active",
    "deal_criteria": "B2B SaaS, $2-10M revenue",
    "notes": "Met at PE conference, interested in deal flow"
  }' \
  "https://pocket-fund-crm.vercel.app/api/leads"
```

**201 Response:**
```json
{
  "success": true,
  "data": {
    "id": 34,
    "name": "Jane Smith",
    "email": "jane@acmecap.com",
    "firm_name": "Acme Capital",
    "lead_type": "PE Firm",
    "lead_source": "LinkedIn",
    "stage": "warm_active",
    "deal_criteria": "B2B SaaS, $2-10M revenue",
    "notes": "Met at PE conference, interested in deal flow",
    "needs_sample_deals": false,
    "lead_score": 0,
    "created_at": "2026-03-12T12:46:06.152692+00:00",
    ...
  }
}
```

**400 Response** (missing name):
```json
{ "success": false, "error": "name is required" }
```

**400 Response** (invalid enum):
```json
{ "success": false, "error": "Invalid stage. Must be one of: outreach, accepted, responded, meeting_booked, warm_active, client, reach_out_later, passed" }
```

---

### PATCH /api/leads?id=123

Update an existing lead by ID. `id` can be a query param or a body field. Only the whitelisted fields below are applied; anything else is ignored. Returns the full updated lead object.

**Request Body:**

| Field | Type | Notes |
|-------|------|-------|
| `assigned_to` | integer | Person ID to assign the lead to (`null` to unassign) |
| `stage` | string | See [Stage enum](#stage) |
| `next_follow_up_date` | string | ISO date (`YYYY-MM-DD`) |
| `follow_up_note` | string | What to say when you circle back |
| `notes` | string | |
| `is_archived` | boolean | Take the lead off the boards / put it back. Reversible; nothing is deleted |
| `lead_type` | string | Buyer type. See [Lead Type enum](#lead-type) |
| `lead_channel` | string | How they found us (`Inbound — YouTube`, `Outbound — LinkedIn`, …). Options are admin-editable in `crm_field_options` |
| `buying_timeline` | string | How soon they are buying |
| `investment_thesis` | string | What they are actually looking for |
| `prior_acquisitions` | string | What they have bought before |
| `engagement_model` | string | Retainer / success fee / both |

> The six fields above are the **required info** set. A lead that has reached `responded` is
> expected to carry `lead_channel` and `lead_type`; from `meeting_booked` onward all six are
> expected. This is enforced as a **flag, never a gate** — the API will not reject an incomplete
> lead, and the CRM shows a banner naming what is missing. The policy lives in
> `src/lib/leadHealth.js`.

**Example:**
```bash
curl -X PATCH \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "assigned_to": 5, "next_follow_up_date": "2026-07-14" }' \
  "https://pocket-fund-crm.vercel.app/api/leads?id=123"
```

**200 Response:**
```json
{ "success": true, "data": { "id": 123, "assigned_to": 5, "next_follow_up_date": "2026-07-14", ... } }
```

**400 Response** (no valid fields): `{ "success": false, "error": "No updatable fields provided. Allowed: assigned_to, stage, next_follow_up_date, notes" }`

**404 Response**: `{ "success": false, "error": "Lead not found" }`

---

## Activities

### GET /api/activities

List lead activities (calls, emails, meetings, etc.) with optional filters. Returns newest first. Includes joined lead data (`name`, `firm_name`, `stage`).

**Query Parameters:**

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `lead_id` | integer | — | Filter to a specific lead's activities |
| `activity_type` | string | — | Filter by type (see [Activity Type enum](#activity-type)) |
| `limit` | integer | `50` | Max results to return |

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://pocket-fund-crm.vercel.app/api/activities?lead_id=32&limit=5"
```

**200 Response:**
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "id": 45,
      "lead_id": 32,
      "activity_type": "note",
      "activity_date": "2026-02-28T06:57:49.525+00:00",
      "notes": "Had discovery call, interested in B2B SaaS deals",
      "sample_deals_sent": null,
      "logged_by": 2,
      "created_at": "2026-02-28T06:57:49.600+00:00",
      "lead": {
        "name": "Brendan",
        "firm_name": "saas.group",
        "stage": "warm_active"
      }
    }
  ]
}
```

---

### POST /api/activities

Log an activity on a lead. Also stamps the lead's `last_activity_date` / `last_activity_type`, so staleness badges and the Today queue reflect the touch immediately.

**Request Body:**

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `lead_id` | integer | **Yes** | |
| `activity_type` | string | **Yes** | See [Activity Type enum](#activity-type) |
| `notes` | string | No | |
| `activity_date` | string | No | ISO timestamp; defaults to now |
| `logged_by` | integer | No | Person ID; omit for agent-logged activities |
| `logged_by_email` | string | No | Use instead of `logged_by` when you know who made the call but not their CRM id. Same matching and 400s as `owner_email` on leads. The scoreboard credits calls by `logged_by`, so a call logged without either counts for nobody. |

**Example:**
```bash
curl -X POST \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "lead_id": 32, "activity_type": "note", "notes": "Followed up via LinkedIn" }' \
  "https://pocket-fund-crm.vercel.app/api/activities"
```

**201 Response:**
```json
{ "success": true, "data": { "id": 46, "lead_id": 32, "activity_type": "note", ... } }
```

---

## Analytics

### GET /api/analytics

Pipeline analytics computed in real-time across all leads. Returns stage counts, stage-to-stage conversion rates, and per-source breakdown sorted by best conversion rate.

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://pocket-fund-crm.vercel.app/api/analytics"
```

**200 Response:**
```json
{
  "success": true,
  "data": {
    "total_leads": 34,
    "conversion": {
      "outreach": 12,
      "meeting_booked": 10,
      "warm_active": 8,
      "client": 4,
      "cold_to_warm_rate": 83,
      "warm_to_active_rate": 80,
      "active_to_client_rate": 50,
      "overall_rate": 33
    },
    "sources": [
      {
        "source": "Referral",
        "total": 8,
        "clients": 3,
        "conversion_rate": 37
      },
      {
        "source": "LinkedIn",
        "total": 15,
        "clients": 1,
        "conversion_rate": 6
      },
      {
        "source": "Unknown",
        "total": 11,
        "clients": 0,
        "conversion_rate": 0
      }
    ],
    "generated_at": "2026-03-12T12:50:00.000Z"
  }
}
```

**Fields explained:**

| Field | Description |
|-------|-------------|
| `conversion.cold_to_warm_rate` | % of cold outreach leads that became warm leads |
| `conversion.warm_to_active_rate` | % of warm leads that became active conversations |
| `conversion.active_to_client_rate` | % of active conversations that became clients |
| `conversion.overall_rate` | % of cold outreach leads that became clients (full funnel) |
| `sources[].conversion_rate` | % of leads from that source that became clients |

---

## Transcript Analysis

### POST /api/analyze-transcript

Send a sales call transcript for AI analysis. Uses Claude Haiku to generate a summary, sentiment, fit score, and next step. Saves the analysis to the `crm_transcripts` table.

**Headers:**
```
x-api-key: YOUR_KEY
Content-Type: application/json
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `transcript_id` | integer | **Yes** | ID of the transcript record in `crm_transcripts` |
| `transcript_text` | string | **Yes** | Full text of the call transcript |

**Example:**
```bash
curl -X POST \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcript_id": 5,
    "transcript_text": "Dev: Thanks for hopping on. Tell me about what you're looking for in deal flow..."
  }' \
  "https://pocket-fund-crm.vercel.app/api/analyze-transcript"
```

**200 Response:**
```json
{
  "success": true,
  "analysis": {
    "summary": "Discovery call with potential PE client interested in B2B SaaS acquisitions in the $2-5M range.",
    "sentiment": "Positive",
    "fit_score": 4,
    "fit_reasoning": "Strong alignment on deal size and sector focus with clear intent to buy.",
    "next_step": "Send 2-3 sample deal teasers matching their B2B SaaS criteria.",
    "analysed_at": "2026-03-12T12:55:00.000Z"
  }
}
```

**`action: "parse_reminder"`** (Nov 2026) — reads a typed reminder ("after Diwali") into a date.
Same route because of the Hobby plan's 12-function cap; logic in `api/_reminder-ai.js`. The app
calls it only when the browser parser (`src/lib/reminderParse.js`) finds no date, and always shows
the answer for confirmation before saving.

```json
// request
{ "action": "parse_reminder", "text": "reach out the week after Diwali", "today": "2026-11-28" }
// 200
{ "success": true, "date": "2027-11-08", "rule": "week after Diwali" }
```
`date` is `null` when no date can be told, and never today or earlier.

**Analysis fields:**

| Field | Type | Values |
|-------|------|--------|
| `summary` | string | 2-3 sentence recap |
| `sentiment` | string | `Positive`, `Neutral`, `Negative` |
| `fit_score` | integer | `1` (poor fit) to `5` (perfect fit) |
| `fit_reasoning` | string | One sentence explaining the score |
| `next_step` | string | Single most important action |

**400 Response:**
```json
{ "error": "transcript_id and transcript_text are required" }
```

---

## CRM Context Summary

### POST /api/enrich-linkedin

Summarises the CRM fields already on a lead. **It does not read LinkedIn** — the URL is an identifier, not a source, and nothing in this codebase fetches a profile.

> Until September 2026 this endpoint asked Claude to "generate realistic and plausible professional enrichment data" from the profile URL slug and wrote the result to `linkedin_headline`, `current_position`, `past_experience` and `education` as though it were fact. All three leads it ever ran on had a blank firm name, so it invented an employer and a degree for each. Those four columns are no longer written by anything; migration `046` relabels the affected rows `unverified_ai` so the UI can mark them. Do not reintroduce them.

**Headers:**
```
x-api-key: YOUR_KEY
Content-Type: application/json
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `leadId` | integer | No | ID of the lead to summarise. Omit for preview mode (nothing is saved). |
| `linkedinUrl` | string | **Yes** | Full LinkedIn personal profile URL (`linkedin.com/in/...`) |
| `context` | object | No | Preview mode only: `{ name, firm_name, lead_type }` to summarise before the lead exists |

**Example:**
```bash
curl -X POST \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "leadId": 32,
    "linkedinUrl": "https://www.linkedin.com/in/janesmith"
  }' \
  "https://pocket-fund-crm.vercel.app/api/enrich-linkedin"
```

**200 Response:**
```json
{
  "success": true,
  "enrichment": {
    "linkedin_url": "https://www.linkedin.com/in/janesmith",
    "suggested_name": "Jane Smith",
    "suggested_lead_type": "PE Firm",
    "enrichment_notes": "Fund on file with B2B SaaS deal criteria in the $2-10M range; approach with matching deal flow.",
    "insufficient_context": false
  }
}
```

| Field | Description |
|-------|-------------|
| `suggested_name` | Derived from the URL slug **deterministically**, never inferred. `""` when the slug won't split (`/in/liroyhaddad`) — the caller must ask the user rather than file someone as "Liroyhaddad". |
| `suggested_lead_type` | One of `PE Firm`, `Family Office`, `Independent Sponsor`, `Other`, or `""`. Anything else the model returns is discarded. |
| `enrichment_notes` | Summary drawn strictly from the facts on file. `""` when there is nothing to say. |
| `insufficient_context` | `true` when the lead had no firm, type, notes or deal criteria on file. No model call is made in that case. |

**Fields written to the lead** (`leadId` supplied):

| Field | Description |
|-------|-------------|
| `linkedin_url` | The LinkedIn URL provided |
| `enrichment_status` | `summarized` on success · `no_context` when nothing was on file · `failed` on error. `enriching` while in flight. |
| `enriched_at` | When the summary completed |

`enrichment_status` values `enriched` and `unverified_ai` are legacy: `enriched` is never written again, and `unverified_ai` marks the rows carrying fabricated biography data.

**Side effects:**
- Sets `enrichment_status` to `enriching` during processing
- Logs a `note` activity carrying the summary, prefixed to state no LinkedIn data was fetched
- On failure, sets `enrichment_status` to `failed`

**400 Response:**
```json
{ "error": "linkedinUrl is required" }
```

**400 Response** (invalid or non-profile URL):
```json
{ "error": "Not a LinkedIn personal profile URL (expected /in/...)" }
```

**404 Response:**
```json
{ "error": "Lead not found" }
```

---

## Investors

### GET /api/investors

List investors with optional filters and search. Returns newest-updated first.

**Query Parameters:**

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `status` | string | — | Filter by investor status |
| `investor_type` | string | — | Filter by investor type |
| `search` | string | — | Search across name, firm, and email (case-insensitive) |
| `limit` | integer | `100` | Max results to return |

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://pocket-fund-crm.vercel.app/api/investors?status=committed&investor_type=Family%20Office&limit=10"
```

**200 Response:**
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "id": 5,
      "name": "Sarah Chen",
      "firm": "Chen Family Office",
      "email": "sarah@chenfamilyoffice.com",
      "phone": "+1 (415) 555-0199",
      "linkedin_url": "https://linkedin.com/in/sarahchen",
      "investor_type": "Family Office",
      "status": "committed",
      "check_size_min": 50000,
      "check_size_max": 250000,
      "investment_focus": "SMB SaaS, healthcare services",
      "notes": "Prefers co-investments with other family offices",
      "created_by": 1,
      "created_at": "2026-03-10T08:30:00.000Z",
      "updated_at": "2026-03-15T14:20:00.000Z"
    }
  ]
}
```

---

### GET /api/investors?id=123

Fetch a single investor by their database ID.

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://pocket-fund-crm.vercel.app/api/investors?id=5"
```

**200 Response:**
```json
{
  "success": true,
  "data": {
    "id": 5,
    "name": "Sarah Chen",
    "firm": "Chen Family Office",
    "status": "committed",
    "investor_type": "Family Office",
    ...
  }
}
```

**404 Response:**
```json
{ "success": false, "error": "Investor not found" }
```

---

### POST /api/investors

Create a new investor. Returns the full created investor object.

**Headers:**
```
x-api-key: YOUR_KEY
Content-Type: application/json
```

**Request Body:**

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `name` | string | **Yes** | Investor name (cannot be empty) |
| `firm` | string | No | Fund or office name |
| `email` | string | No | |
| `phone` | string | No | |
| `linkedin_url` | string | No | LinkedIn profile URL |
| `investor_type` | string | No | See [Investor Type enum](#investor-type). Defaults to `Individual LP` |
| `status` | string | No | See [Investor Status enum](#investor-status). Defaults to `prospect` |
| `check_size_min` | number | No | Minimum check size in dollars |
| `check_size_max` | number | No | Maximum check size in dollars |
| `investment_focus` | string | No | e.g. `"SMB SaaS, services, healthcare"` |
| `notes` | string | No | Context, intro source, preferences |

**Example:**
```bash
curl -X POST \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Sarah Chen",
    "firm": "Chen Family Office",
    "email": "sarah@chenfamilyoffice.com",
    "investor_type": "Family Office",
    "status": "prospect",
    "check_size_min": 50000,
    "check_size_max": 250000,
    "investment_focus": "SMB SaaS, healthcare services",
    "notes": "Intro via Mike at Apex Partners"
  }' \
  "https://pocket-fund-crm.vercel.app/api/investors"
```

**201 Response:**
```json
{
  "success": true,
  "data": {
    "id": 6,
    "name": "Sarah Chen",
    "firm": "Chen Family Office",
    "email": "sarah@chenfamilyoffice.com",
    "investor_type": "Family Office",
    "status": "prospect",
    "check_size_min": 50000,
    "check_size_max": 250000,
    "investment_focus": "SMB SaaS, healthcare services",
    "notes": "Intro via Mike at Apex Partners",
    "created_at": "2026-03-16T10:00:00.000Z",
    "updated_at": "2026-03-16T10:00:00.000Z",
    ...
  }
}
```

**400 Response** (missing name):
```json
{ "success": false, "error": "name is required" }
```

**400 Response** (invalid enum):
```json
{ "success": false, "error": "Invalid investor_type. Must be one of: Individual LP, Family Office, Fund of Funds, Institutional, HNW Individual, Strategic, Other" }
```

---

## Tags

`crm_tags` / `crm_lead_tags` back the Pipeline board's tag filter (see CLAUDE.md,
"Tags are lists"). This is the HTTP equivalent of `createTag` / `addTagToLeads` /
`getTagsByLead` in `src/lib/api/misc.js` — added Oct 2026 because those only ran
against the browser's Supabase session; an API-key caller had no way to create
or assign a tag, and direct table reads are blocked (no public RLS grant for an
unauthenticated key).

**It is served from `/api/leads?resource=tags`, not its own `/api/tags` route.**
A standalone `api/tags.js` built and tested clean but failed every production
deploy: the project is on Vercel's Hobby plan, which caps a deployment at 12
Serverless Functions, `api/` was already at exactly 12, and a 13th file broke
`vercel.json`-triggered deploys at the "Deploying outputs" step with no
code-level error — `npm run build`/`lint`/`test` all stayed green throughout.
See `api/_tags.js`. Every tag request below needs `resource=tags` in the query
string alongside whatever else it's documented with.

**There is deliberately no DELETE for a tag itself** — only for one lead↔tag
link. `crm_lead_tags` points at the tag's id, so deleting a tag would silently
strip it off every lead carrying it; rename instead.

### GET /api/leads?resource=tags

List every tag, one lead's tags, or tags with usage counts.

| Query Param | Description |
|-------------|--------------|
| `lead_id` | Return only the tags on this lead |
| `with_usage=true` | Include `usage_count` (how many leads carry each tag) |

**Example:**
```bash
curl -H "x-api-key: YOUR_KEY" "https://pocket-fund-crm.vercel.app/api/leads?resource=tags"
curl -H "x-api-key: YOUR_KEY" "https://pocket-fund-crm.vercel.app/api/leads?resource=tags&lead_id=123"
curl -H "x-api-key: YOUR_KEY" "https://pocket-fund-crm.vercel.app/api/leads?resource=tags&with_usage=true"
```

**200 Response:**
```json
{ "success": true, "count": 2, "data": [
  { "id": 1, "name": "Met at Conference", "color": "#10b981" },
  { "id": 2, "name": "Warm Intro", "color": "#f59e0b" }
] }
```

### POST /api/leads?resource=tags

Create a tag, or return the existing one on a case-insensitive name match
(`crm_tags.name` is UNIQUE — "SaaS Connect" and "saas connect" would otherwise
render as two tags that look like one).

| Field | Type | Required |
|-------|------|----------|
| `name` | string | **Yes** (max 100 chars) |
| `color` | string | No — auto-assigned from a fixed palette if omitted |

**Example:**
```bash
curl -X POST -H "x-api-key: YOUR_KEY" -H "Content-Type: application/json" \
  -d '{"name": "London / Rollup Europe - London"}' \
  "https://pocket-fund-crm.vercel.app/api/leads?resource=tags"
```

**201 Response** (new tag): `{ "success": true, "created": true, "data": { "id": 11, "name": "...", "color": "#..." } }`
**200 Response** (name already existed): `{ "success": true, "created": false, "data": { ... } }`

### POST /api/leads?resource=tags&action=assign

Bulk-apply one tag to many leads. Idempotent — `(lead_id, tag_id)` is the
primary key, so re-tagging a lead that already carries the tag is a no-op,
not an error. Chunked internally at 200 rows per write.

| Field | Type | Required |
|-------|------|----------|
| `tag_id` | integer | **Yes** |
| `lead_ids` | integer[] | **Yes**, non-empty |

**Example:**
```bash
curl -X POST -H "x-api-key: YOUR_KEY" -H "Content-Type: application/json" \
  -d '{"tag_id": 11, "lead_ids": [201, 202, 203, 204]}' \
  "https://pocket-fund-crm.vercel.app/api/leads?resource=tags&action=assign"
```

**200 Response:** `{ "success": true, "requested": 4, "applied": 4 }`

### PATCH /api/leads?resource=tags&id=123

Rename a tag in place. Every lead carrying it keeps it, since the link
points at the id, not the name.

**Request Body:** `{ "name": "New Name" }`

**200 Response:** `{ "success": true, "data": { "id": 11, "name": "New Name", "color": "#..." } }`

### DELETE /api/leads?resource=tags&lead_id=123&tag_id=11

Remove a tag from one lead. Does **not** delete the tag itself.

**200 Response:** `{ "success": true }`

---

## Partners

`crm_partners` — the partner pipeline (creators, professors, funds, podcasts, advisors…), separate from
leads. Shared team book: the board shows everyone's partners. No endpoint existed until Oct 2026, so the
MCP connector couldn't see partners at all. Dispatched from `api/leads.js` at `?resource=partners`
(logic in `api/_partners.js`) for the same 12-function reason as tags. Auth: `x-api-key`.

Stages (closed, shared with the board via `src/lib/partners.js`): `potential` · `reached_out` ·
`in_conversation` · `active_partner` · `passed`. Categories are **open-ended** text, normalised to the
board's keys (`"M&A Advisor"` → `m_a_advisor`) and de-duplicated.

| Method | Path | |
|---|---|---|
| `GET` | `/api/leads?resource=partners` | Every partner, paged (never truncated at 1000). Filters: `stage`, `category`, `search` (name/company/handle/email/industry) |
| `GET` | `/api/leads?resource=partners&id=12` | One partner (404 if missing) |
| `POST` | `/api/leads?resource=partners` | `name` required; optional `categories[]`, `stage`, `company_name`, `industry`, `url`, `linkedin_url`, `email`, `handle`, `audience_size`, `notes`, `next_follow_up_date`, `last_contact_date`, `created_by`, `assigned_to` (owner; defaults to `created_by`, Dev 2026-12-10), `working_with[]` (how else we work with them: referrals, co-marketing, webinars…; migration 069) |
| `PATCH` | `/api/leads?resource=partners&id=12` | Same fields except `created_by` (history) |

**No DELETE**, deliberately — move a dead partner to `passed`.

---

## Client KPIs and gaps

Migration 076 (Dev, 2026-12-24: the CRM tracks the agreements, the engagement and the KPIs the client gives us and we give them).
Dispatched from `api/leads.js` (logic in `api/_client-kpis.js`; Hobby 12-function cap). No DELETE: archive a KPI instead.
The agreement fields are on the lead (`PATCH /api/leads?id=N`, see the field table). A KPI is `set_by` `client` or `us`, with an optional
`target` and `unit`, over a `period` of `month` / `quarter` / `engagement`.

| Method | Route | Does |
|---|---|---|
| `GET` | `/api/leads?resource=client-kpis&lead_id=3069` | A client's KPIs (add `include_archived=true` for archived ones). `&id=5` reads one |
| `POST` | `/api/leads?resource=client-kpis` | Body `{lead_id, name, set_by, target?, unit?, period?, notes?, created_by?}` (period defaults to `month`) |
| `PATCH` | `/api/leads?resource=client-kpis&id=5` | Any of `name, set_by, target, unit, period, notes, is_archived` |
| `GET` | `/api/leads?resource=client-kpi-readings&kpi_id=5` | Readings, newest period first (or `lead_id=3069` for all of a client's KPIs) |
| `POST` | `/api/leads?resource=client-kpi-readings` | Body `{kpi_id, period_start: "2026-12-01", actual, note?, logged_by?}`. Upserts on `(kpi_id, period_start)` |
| `GET` | `/api/leads?resource=client-gaps` | Every non-archived client: `{id, firm_name, name, assigned_to, missing: [{key, label}]}` from `src/lib/clientCompleteness.js` |

## Podcast guests

`crm_podcast_pipeline` (migration 074, Dev 2026-12-15) — Inside Micro PE guests, the `/podcast` board.
Stages: `reached_out` → `replied` → `booked` → `recorded` (shown as "Done") → `stay_in_touch` (guests who
are potential clients), plus `passed`. `channel` is `email` | `linkedin` | `intro` | `other` | null.
`lead_id` links a guest who is also a CRM lead. Dispatched from `api/leads.js` at `?resource=podcast`
(logic in `api/_podcast.js`), same 12-function reason as tags. Auth: `x-api-key`. **No DELETE** — a guest
who says no moves to `passed`.

```
GET   /api/leads?resource=podcast                    # every guest
GET   /api/leads?resource=podcast&id=12
GET   /api/leads?resource=podcast&stage=recorded
GET   /api/leads?resource=podcast&search=acme
GET   /api/leads?resource=podcast&view=summary      # weekly read for the /podcast skill: plan numbers, due, unpublished, booking problems
POST  /api/leads?resource=podcast   {"name":"…","stage":"reached_out","channel":"linkedin","reached_out_date":"2026-12-15","created_by":2}
PATCH /api/leads?resource=podcast&id=12   {"stage":"booked","recording_date":"2027-01-10"}
```

## Sales funnel

Read-only HTTP view of the sales funnel (migration 067, Dev 2026-12-09), dispatched from `api/leads.js`
at `?resource=sales` (logic in `api/_sales.js`) for the 12-function reason. **GET only**: proposals and
meetings are logged in the app or through the MCP tools, which stamp the person; an API-key caller has
no person. Auth: `x-api-key`.

| View | Query | Returns |
|---|---|---|
| `dashboard` (default) | `&start=&end=` (YYYY-MM-DD; default this month) | `{ period, team, rows[], proposals[], meetingSources, partners }`. `team` and each row carry `meetingsHeld`, `followUpMeetings`, `proposalsSent`, `clientsSigned`, `meetingToProposalPct`, `proposalToClientPct`; rows add `openProposals`, `proposalsOverdue`, `repliesWaiting`, `bookedNoOutcome`, `partnersAdded` |
| `first_meetings` | `&start=&end=` optional | One row per lead, oldest first: `{ lead_id, activity_date, activity_type, logged_by, lead_name, firm_name, stage }`. Carries `total` |
| `proposals` | `&status=open` optional | The proposals board, with `lead` and `owner` joined |
| `briefing` | `&person_id=` required | What Claude walks that person through at session start |

**Meetings held** (Dev, 2026-12-11: *"first calls are fine. meeting booked is with a first time person -
could be partner, buyer, seller. after that its follow up meetings."*):
- **Meetings held** counts a lead once, on its **first** held `meeting` or `call` activity ever, credited to
  whoever logged that row. A `no_show` or `rescheduled` meeting is not held.
- **Follow-up meetings** counts every later held meeting or call in the period. These are rows, not leads.
- `first_meetings` serves the same rows, from the same function (`firstMeetingByLead` in
  `src/lib/salesFunnel.js`), so a caller counting per week gets the Sales page's definition. The task
  tracker's "Leads met this week" card reads it with
  `crm:/leads?resource=sales&view=first_meetings | count distinct lead_id per ISO week`.
- The scoreboard and the Monday digest still count `meeting` rows only (`isMeetingHeld`); they answer a
  different question.

---

## Remote MCP server

`POST /api/mcp` — a [Model Context Protocol](https://modelcontextprotocol.io) server exposing the
CRM as tools, so an MCP client (e.g. a custom connector in claude.ai) can query and update it
without a shell session. Built for Streamable HTTP in **stateless mode** — a fresh server/transport
per request, no session ID, since a serverless function has no persistent process to keep a
session alive in.

It is dispatched from `api/leads.js?resource=mcp`, not a standalone `api/mcp.js` file — see the
**Hobby-plan 12-function cap** note under Cron Jobs below; the implementation lives in `api/_mcp.js`
(underscore-prefixed like `_tags.js`, so Vercel doesn't count it as its own function).
`vercel.json` rewrites the clean path `/api/mcp` to it.

**Auth (fixed Oct 2026):** either the shared `x-api-key` header (agents, scripts), or an OAuth bearer
token from **Supabase Auth's OAuth 2.1 server** — the only path claude.ai can use, because a claude.ai
connector cannot send a custom header. The first cut accepted the API key only, so claude.ai got a bare
401, read the SPA's `index.html` as OAuth metadata, and failed with "Couldn't register with Pocket Fund
CRM's sign-in service". Logic in `api/_mcp-auth.js`:

- `GET /.well-known/oauth-protected-resource` (rewritten to `/api/leads?resource=oauth-protected-resource`,
  public) names `https://<project>.supabase.co/auth/v1` as the authorization server.
- An unauthenticated `/api/mcp` call gets `401` + `WWW-Authenticate: Bearer resource_metadata="…"`.
- Supabase handles client registration, PKCE and tokens; the user signs in and approves at
  `/oauth/consent` in the SPA (`src/pages/OAuthConsent.jsx`).
- The token is a Supabase user JWT. It must map (case-insensitively) to a **non-archived** `people` row,
  else `403`. A bearer token opens `/api/mcp` only — the rest of `/api/leads` stays API-key-only.
- **Prerequisite outside the code:** Supabase → Authentication → OAuth Server must be enabled, dynamic
  client registration allowed, authorization path `/oauth/consent`. While it is off,
  `…/.well-known/oauth-authorization-server/auth/v1` returns `feature_disabled` and claude.ai still fails.

**Who is using it — sessions (Oct 2026, Dev's call).** Several people share one Claude account, so the
login says whose *account* it is, never who is at the keyboard. Every MCP conversation therefore has to
ask. Logic in `api/_mcp-session.js`, table `crm_mcp_sessions` (migration 060):

- `start_session({ person })` takes the human's own answer (name or email), matches it to exactly one
  live person (never guesses between two; archived and `dev+localtest` excluded) and returns a
  `session_id`. Server instructions and the tool description tell the model to **ask**, never infer from
  the account, memory or an earlier chat.
- **Every other tool requires `session_id`** and is refused, with "ask who is using the CRM", if the
  session is unknown, ended, from another account, or idle for **30 minutes**
  (`MCP_SESSION_IDLE_MINUTES`). A new chat has no session, so it asks again. `end_session` ends it
  on request.
- Writes are attributed to the session's person: `create_lead` → `created_by` (and owner unless given),
  `log_activity` → `logged_by`, `update_lead` stage moves → `changed_by`. The person is passed
  in-process (`req.mcpPersonId`), never read from the HTTP request.
- **Identification, not authentication**: nobody is stopped from typing a colleague's name. What it
  guarantees is that nobody is silently assumed, and `crm_mcp_sessions` records who claimed each session,
  from which account, and when.

**Every tool is a thin wrapper around the exact handler the REST routes above call** — `list_leads`
calls the same function as `GET /api/leads`, `create_lead` the same as `POST /api/leads`, and so on.
A tool call cannot drift from what the documented HTTP endpoint accepts, because it runs the same
code, just invoked in-process instead of over a second socket.

| Tool | Mirrors | Notes |
|---|---|---|
| `start_session` / `end_session` | — | see sessions above; every tool below also takes `session_id` |
| `list_leads` | `GET /api/leads` | `id`, `stage`, `lead_type`, `limit`, `include_archived` |
| `create_lead` | `POST /api/leads` | `fields: {...}` — flat object, see Lead Object Schema below |
| `update_lead` | `PATCH /api/leads?id=` | `id`, `fields: {...}` — patchable fields only |
| `list_activities` | `GET /api/activities` | `lead_id`, `activity_type`, `limit` |
| `log_activity` | `POST /api/activities` | `lead_id`, `activity_type` required |
| `list_investors` | `GET /api/investors` | `id`, `status`, `investor_type`, `search`, `limit` |
| `create_investor` | `POST /api/investors` | `fields: {...}` |
| `get_analytics` | `GET /api/analytics` | no params |
| `list_tags` | `GET /api/leads?resource=tags` | `lead_id`, `with_usage` |
| `create_tag` | `POST /api/leads?resource=tags` | `name`, `color` |
| `assign_tag_to_leads` | `POST /api/leads?resource=tags&action=assign` | `tag_id`, `lead_ids: [...]` |
| `rename_tag` | `PATCH /api/leads?resource=tags&id=` | `id`, `name` |
| `list_partners` | `GET /api/leads?resource=partners` | `id`, `stage`, `category`, `search` |
| `create_partner` | `POST /api/leads?resource=partners` | `fields: {...}`; `created_by` forced to the session's person |
| `update_partner` | `PATCH /api/leads?resource=partners&id=` | `id`, `fields: {...}` — no delete |

**The rest of the CRM (Oct 2026)** — `api/_mcp-tools.js`. These have no REST route: each tool calls the
**app's own function** (`src/lib/api/*`, loaded server-side by `api/_app.js` with a service-role client),
so the bookkeeping is identical to the browser's. Session person = `currentPersonId` throughout.

| Tool | App function | Notes |
|---|---|---|
| `list_people` | `getPeople` | ids for assigned_to / logged_by; read-only — account admin stays Dev's |
| `list_field_options` | `getFieldOptions` / `getLeadTypeOptions` | valid dropdown values |
| `get_lead_detail` | lead + activities, outreach, calls, transcripts, tags, demos, stage history | transcripts truncated (`transcript_chars`) |
| `update_lead` (stage) | `moveLead` | a stage in `fields` now runs the drag-the-card bookkeeping: note, stage event, reply back-sync, **meeting-held activity on leaving meeting_booked**. Other fields still go through REST validation first |
| `dispose_lead` | `disposeLead` | `dead` needs a reason from `dead_reason` options; `later` needs a date |
| `set_do_not_call` | `setDoNotCall` | |
| `list_outreach` / `log_outreach` / `update_outreach` | `getOutreachLog`, `logOutreach`, `updateOutreach` | replied → reply → pipeline sync. Refuses phone calls (use the call tools) |
| `list_calls` / `log_call` / `update_call` | `getCallLog`, `logCall`, `updateCall` | status/connected derived from `call_outcome`; a typed status is dropped |
| `list_unclaimed_calls` / `claim_call` | `getUnclaimedCalls`, `claimCall` | claims for the session person only |
| `add_call_transcript` | `logCallTranscript` | stored as-is — **no AI analysis** (credits) |
| `list/create/update_seller(s)` | `src/lib/api/sellers.js` | stage validated against `SELLER_STAGES` |
| `list/create/update_italy_contact(s)` | `src/lib/api/italy-pipeline.js` | stage + `contact_type` validated |
| `list/create/update_demo(s)` | `src/lib/api/demos.js` | stage validated against `DEMO_STAGES` |
| `update_investor` | `updateInvestor` | `ALLOWED_FIELDS` + type/status validated |
| `list_investor_interactions` / `log_investor_interaction` | `src/lib/api/investors.js` | |
| `get_my_day` | `getTodayQueue` + `getNotificationFeed` | the session person's Today tab |
| `get_scoreboard` | `getScoreboard` | default this week, IST |

Board vocabularies live in `src/lib/partners.js` / `src/lib/pipelines.js` and the boards import them, so
a tool can't write a stage that would make a card vanish from every column.

**Deliberately not exposed:** any delete, unassign or unclaim; admin (people, targets, settings,
field-option edits, archive sweeps); AI analysis (`analyze-transcript`, `enrich-linkedin`,
`analyze-outreach` — they cost credits); Sage task creation. **Sage tasks the app fires on a reply or a
stage move (`fireTTEvent`) do not fire from MCP** — that path needs a browser session.

Not exposed as MCP tools (deliberately, not an oversight): `analyze-transcript`, `enrich-linkedin`,
`analyze-outreach` (each spends `ANTHROPIC_API_KEY` credits per call — a cost nobody should be able
to trigger just by asking an MCP-connected Claude a question), and `events/fire` (expects a Supabase
user JWT, not the shared API key; internal to the app's own frontend).

---

## Cron Jobs (Internal)

These are triggered automatically by Vercel Cron (`vercel.json`). They use `Authorization: Bearer CRON_SECRET`, not the API key. (The old `daily-leads` / `daily-leads-v2` LinkedIn scrapers documented here previously were removed in August 2026 — they never successfully imported a lead. Recoverable from git history if ever revived.)

### POST /api/weekly-digest

**Schedule:** Monday 03:30 UTC = 9:00 IST (`30 3 * * 1`)

**Since Nov 2026 the digest is not filed as a Sage task.** It is read on the task tracker's Plan page (`/plan`) from `GET /api/weekly-digest?view=data` (below). The Monday cron still runs: it writes the `crm_cron_runs` heartbeat that `/api/health` reports, files one high-priority Sage task when the CallHippo watchdog fires (idempotent per week, `crm_tt_mappings` entity `weekly_digest_warning`), and a failed run still files its own task. `?dry_run=1` returns the text and the data without filing anything.

#### GET /api/weekly-digest?view=data

Auth: `x-api-key`. Optional `week=YYYY-MM-DD` (any day; normalised to its Monday; a future week is 400). Default: the last full Mon–Sun IST week. Read-only.

```json
{ "success": true, "data": {
  "week": { "start": "2026-11-09", "end": "2026-11-15" }, "prev": { "start": "2026-11-02", "end": "2026-11-08" },
  "partial": false,
  "team": { "meetings": 2, "prevMeetings": 0, "replies": 1, "prevReplies": 3, "outreach": 105, "prevOutreach": 45, "replyRate": 1, "demos": 0, "signups": 0 },
  "active": [ { "id": "…", "name": "Siddhant", "meetings": 1, "replies": 1, "outreach": 35, "replyRate": 3, "…": "same fields as team" } ],
  "quiet": ["Aum", "Deep"],
  "unattributed": 12,
  "nothingMoved": false,
  "warnings": []
} }
```

Covers every non-archived person, zeros included (`quiet` names the ones with nothing logged); `dev+localtest` is excluded. `team` sums only the listed people; `unattributed` is outreach rows with no `logged_by` (unclaimed CallHippo dials), reported separately.

### POST /api/callhippo-sync

**Schedule:** Daily at 02:00 UTC (`0 2 * * *`). Can also be run by hand: `curl -H "Authorization: Bearer $CRON_SECRET" ".../api/callhippo-sync?days=30&dry_run=1"`.

Imports outgoing CallHippo dials into `crm_outreach_log` (`outreach_type='phone_call'`), matched to a lead by the last 10 digits of phone. CallHippo deletes call logs older than ~30 days on the current plan with no backfill, so every run re-pulls the full ~29-day window — `provider_call_id` is uniquely indexed, so re-importing the same calls is a no-op. Calls always arrive **unclaimed** (`logged_by: null`, one shared CallHippo seat) and with **no outcome** (`call_outcome: null`) — a human claims and judges each one. Writes a `crm_cron_runs` heartbeat every run.

**200 Response:**
```json
{
  "ok": true,
  "window_days": 29,
  "fetched": 214,
  "outgoing": 180,
  "already_imported": 150,
  "to_insert": 30,
  "matched_to_lead": 22,
  "unmatched": 8,
  "inserted": 30
}
```

### GET /api/health

Reports missing required env vars (see `REQUIRED` in `api/health.js`) plus the last run of `weekly-digest` and `callhippo-sync` from `crm_cron_runs`, including whether a `callhippo-sync` gap is approaching CallHippo's 30-day retention wall (`data_may_have_been_lost`).

---

## Enum Values

### Stage

Pipeline stages a lead progresses through:

| Value | Description |
|-------|-------------|
| `outreach` | Freshly added through first contact, no response yet |
| `accepted` | Accepted our LinkedIn request but has not replied yet (Dev, 2026-12-11). Not engaged: off Today and reminders, like `outreach` |
| `responded` | Replied to outreach |
| `meeting_booked` | Agreed to a meeting — meeting hasn't happened yet |
| `warm_active` | Post-meeting: warm or in active conversation |
| `client` | Converted to paying client |
| `reach_out_later` | Parked until a set date |
| `passed` | Lead declined or disqualified |

### Lead Type

The values below are the built-in defaults. Lead types (along with
`industry`, `deal_size`, `location`, and `lead_source`) are now
**configurable** at runtime via the `crm_field_options` table —
admins can add or remove options from the Admin page and the new
options appear in the form dropdowns immediately. The DB column is
free-form text, so any string is technically accepted.

| Value (default) |
|---|
| `Independent Sponsor` |
| `PE Firm` |
| `Family Office` |
| `Other` |

### Lead Source

Same as Lead Type: defaults below, fully configurable via
`crm_field_options`.

| Value accepted by `POST /api/leads` (Nov 2026) |
|---|
| `Dev's LinkedIn` |
| `Aum's LinkedIn` |
| `Siddhant's LinkedIn` |
| `LinkedIn` |
| `Referral` |
| `Conference` |
| `Cold Email` |
| `Website` |
| `Other` |

`POST` rejects any other value (400). Imports and the app write others too (`Bulk Import`, `Call List`,
`SearchSphere`, `Axial`…), so expect them on read.

### Outreach Stage

Tracks where the lead is in the *outreach* sub-flow, independent of the
overall pipeline `stage`. Constrained by a `CHECK` constraint at the DB
level — only these four values are accepted:

| Value | Description |
|---|---|
| `cold` | No outreach attempted yet |
| `messaged` | First message sent |
| `replied` | They replied |
| `meeting` | Meeting booked |

### Investor Type

| Value |
|-------|
| `Individual LP` |
| `Family Office` |
| `Fund of Funds` |
| `Institutional` |
| `HNW Individual` |
| `Strategic` |
| `Other` |

### Investor Status

| Value | Description |
|-------|-------------|
| `prospect` | Identified, not yet contacted (default) |
| `contacted` | Initial outreach made |
| `in_conversation` | Active discussions |
| `committed` | Verbal or written commitment |
| `invested` | Capital received |
| `passed` | Declined or disqualified |

### Activity Type

Used in the `crm_lead_activities` table:

| Value |
|-------|
| `call` |
| `email` |
| `linkedin_message` |
| `meeting` |
| `sample_sent` |
| `proposal_sent` |
| `note` |

---

## Lead Object Schema

Full field reference for the `crm_leads` table:

| Field | Type | Set via API | Description |
|-------|------|-------------|-------------|
| `id` | integer | Auto | Primary key |
| `name` | string | POST | Lead name |
| `firm_name` | string | POST | Company/firm |
| `email` | string | POST | Email address |
| `phone` | string | POST | Phone number |
| `linkedin_url` | string | POST | LinkedIn profile URL |
| `lead_type` | string | POST | See [Lead Type enum](#lead-type) |
| `deal_criteria` | string | POST | What they're looking for |
| `stage` | string | POST | See [Stage enum](#stage) |
| `outreach_stage` | string | POST | See [Outreach Stage enum](#outreach-stage) |
| `lead_source` | string | POST | See [Lead Source enum](#lead-source) |
| `notes` | string | POST | General notes |
| `initial_conversation` | string | POST | First conversation notes |
| `needs_sample_deals` | boolean | POST | Whether they need sample deals |
| `next_follow_up_date` | date | POST | Next scheduled follow-up |
| `reach_out_later_date` | date | POST | Deferred outreach date |
| `aum` | string | POST | Assets under management |
| `investment_thesis` | string | POST | Their investment thesis |
| `portfolio_size` | number | POST | Number of portfolio companies |
| `fund_vintage` | string | POST | Fund vintage year |
| `last_activity_date` | timestamp | System | Auto-updated by activities |
| `last_activity_type` | string | System | Auto-updated by activities |
| `lead_score` | integer | System | Calculated lead score (0-100) |
| `score_last_calculated` | timestamp | System | When score was last computed |
| `relationship_strength` | string | System | `cold`, `warm`, `strong` |
| `created_by` | integer | System | User who created the lead |
| `created_at` | timestamp | System | Creation timestamp |
| `updated_at` | timestamp | System | Last update timestamp |
| `enrichment_status` | string | System | Data enrichment status |
| `enriched_at` | timestamp | System | When enrichment last ran |
| `assigned_to` | integer | System | Assigned team member |
| `assigned_by` | integer | System | Who assigned the lead |
| `assigned_date` | timestamp | System | When lead was assigned |

---

## Internal: Events

### POST /api/events/fire

Fire an internal app event so the server can fan it out to integrations
(currently the Task Tracker integration). Called by the frontend after
certain user actions; **not** part of the public CRM API.

**Auth:** unlike the other endpoints, this one expects the caller's
Supabase session, not the `CRM_API_KEY`.

```
Authorization: Bearer <supabase_access_token>
```

The handler resolves the token to a `people` row and uses that as the
actor for downstream calls.

**Body:**

```json
{
  "event_type": "outreach_logged" | "lead_stage_changed",
  "payload": { ... }
}
```

| `event_type` | Payload shape |
|---|---|
| `outreach_logged` | The newly inserted `crm_outreach_log` row |
| `lead_stage_changed` | `{ lead, oldStage }` — full lead row plus the previous stage string |

Unknown `event_type` values return `400`.

**Response:**

```json
{ "ok": true, "result": { ... } }
```

`result` is whatever the integration handler returns; callers usually
ignore it.

---

## Related Tables (No Public API)

These tables back features in the app but don't have HTTP endpoints
yet — listed here so integrations know they exist if they ever need
to query them directly via Supabase.

### `crm_partners`

Now has an endpoint — see [Partners](#partners) above.

### `crm_field_options`

Admin-configurable lookup table for dropdown values. Each row has a
`field_name` (`lead_type`, `lead_source`, `industry`, `deal_size`,
`location`) and a `name`/`id`. The frontend reads it via the
`useFieldOptions` and `useLeadTypes` hooks; if the table is empty or
unreachable, code falls back to the hardcoded defaults shown in the
enum tables above.

---

## Per-User Data Isolation

Database-layer RLS now enforces per-user visibility on `crm_leads`,
`crm_outreach_log`, `crm_lead_activities`, and `crm_partners`. The
HTTP API endpoints above use the Supabase **service role key**, which
bypasses RLS — so any client with `CRM_API_KEY` still gets full
team-wide access. The isolation only applies to the in-app
experience (each analyst sees their own leads, outreach, etc.) and
to anyone using the Supabase anon key directly.

If you build new endpoints that should respect isolation, query
through a user JWT instead of the service role.

---

## Error Reference

| Status | Meaning | Example |
|--------|---------|---------|
| `200` | Success | `{ "success": true, "data": ... }` |
| `201` | Created (POST) | `{ "success": true, "data": ... }` |
| `400` | Bad request | `{ "success": false, "error": "name is required" }` |
| `401` | Invalid API key | `{ "error": "Unauthorized. Provide valid x-api-key header." }` |
| `404` | Not found | `{ "success": false, "error": "Lead not found" }` |
| `405` | Wrong HTTP method | `{ "error": "Method not allowed. Use GET or POST." }` |
| `500` | Server error | `{ "success": false, "error": "..." }` |

---

## Environment Variables

Required in Vercel project settings:

| Variable | Used By | Description |
|----------|---------|-------------|
| `CRM_API_KEY` | leads, activities, analytics, analyze-transcript, enrich-linkedin, investors | API key for external access |
| `VITE_SUPABASE_URL` | All endpoints | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | leads, activities, analytics, investors, daily-leads, daily-leads-v2 | Supabase service role key (server-side) |
| `VITE_SUPABASE_ANON_KEY` | analyze-transcript, frontend | Supabase anon key |
| `ANTHROPIC_API_KEY` | analyze-transcript, enrich-linkedin | Claude API key for AI analysis |
| `APIFY_API_TOKEN` | daily-leads, daily-leads-v2 | Apify token for LinkedIn scraping |
| `CRON_SECRET` | daily-leads, daily-leads-v2 | Vercel Cron auth secret |

---

## Rate Limits

No rate limits currently enforced.
