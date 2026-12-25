import { z } from 'zod'
import * as app from './_app.js'
import {
  PROPOSAL_REASONS, MEETING_OUTCOMES, LEAD_SOURCES, GOAL_METRICS, TEAM_OPTIONS, PROPOSAL_FOLLOW_UP_DAYS, PROPOSAL_FIRST_FOLLOW_UP_DAYS,
} from '../src/lib/salesFunnel.js'

// The December sales funnel in the Claude connector (Dev, 2026-12-09): log
// meetings, proposals and signings from a conversation, keep each person's
// profile (team, what they're working on, goals), and brief whoever starts a
// session on what needs them. Every tool goes through the session gate in
// api/_mcp.js (tool()), and every write calls the app's own src/lib/api/sales.js.

const ID = z.union([z.string(), z.number()])
const json = (v) => ({ isError: false, content: [{ type: 'text', text: JSON.stringify(v, null, 2) }] })
const toInt = (v) => (v == null ? v : Number(v))

export const BRIEFING_INSTRUCTIONS =
  'After start_session, the result includes that person\'s briefing. Walk them through it ONE item at a time, in order: ' +
  '(1) profile_check, if present — confirm or fix their team, what they are working on and their goals, then call update_my_profile; ' +
  '(2) their goals and this month\'s funnel, in one or two lines; ' +
  `(3) open proposals, overdue ones first (overdue = no follow-up ${PROPOSAL_FIRST_FOLLOW_UP_DAYS}+ days after sending, or ${PROPOSAL_FOLLOW_UP_DAYS}+ days since the last follow-up: Dev's rule is follow up within 3 days, then about a week, then weekly); ` +
  '(4) booked meetings with no outcome; (5) replies waiting; (6) leads they added in the last 7 days — anything to update?; (7) partners not touched. ' +
  'For each item ask a short, specific question ("Swangrove\'s proposal has had no touch for 20 days — any update?"), then LOG the answer with the matching tool ' +
  '(touch_proposal, close_proposal, log_meeting, log_proposal, update_lead, update_partner, log_activity). Do not dump the whole briefing as a list. ' +
  'If they want to stop, stop. If they paste a proposal or call notes, read them and log what they say.'

export function registerSalesTools(tool) {
  tool('get_briefing', {
    description: 'The session person\'s briefing: profile check, goals with progress, this month\'s funnel (meetings held = first meeting or call with a new person, later ones are follow-ups → proposals → clients), open proposals (overdue first), booked meetings with no outcome, replies waiting, leads they added this week, partners not touched, and up to 7 suggested tasks. start_session already returns it; call this to refresh.',
    inputSchema: {},
  }, async (_args, person) => json(await app.getBriefing(person.id)))

  tool('list_proposals', {
    description: 'List proposals — by default the session person\'s open ones. Each shows the lead, terms, days since last touch and whether it is overdue (7+ days).',
    inputSchema: {
      everyone: z.boolean().optional().describe('All owners, not just the session person'),
      status: z.enum(['open', 'won', 'lost', 'parked']).optional().describe('Default open'),
      lead_id: ID.optional(),
    },
  }, async ({ everyone, status = 'open', lead_id }, person) => json(await app.getProposals({
    ownerId: everyone ? null : person.id, status, leadId: toInt(lead_id) ?? null,
  })))

  tool('log_proposal', {
    description: 'Record a proposal sent to a lead. Terms default to the standard quote ($2,500/month retainer, 3-month minimum, 3% success fee — Dev ruled 2026-12-09 that price is not cut); pass retainer_usd: 0 for success-fee only. Also logs proposal_sent on the lead. Owner is the session person.',
    inputSchema: {
      lead_id: ID,
      sent_at: z.string().optional().describe('YYYY-MM-DD, default today'),
      document_url: z.string().optional(),
      retainer_usd: z.number().optional(),
      min_months: z.number().int().optional(),
      success_fee_pct: z.number().optional(),
      terms_note: z.string().optional(),
      next_follow_up_date: z.string().optional().describe('YYYY-MM-DD. Default: none; the 7-day rule flags it anyway'),
    },
  }, async (args, person) => json(await app.createProposal({ ...args, lead_id: toInt(args.lead_id) }, person.id)))

  tool('touch_proposal', {
    description: 'Record a follow-up on a proposal (an email, a call, a message). Resets its 7-day clock and logs a note on the lead.',
    inputSchema: {
      proposal_id: ID,
      note: z.string().describe('What was done or said, in a few words'),
      next_follow_up_date: z.string().optional().describe('YYYY-MM-DD'),
    },
  }, async ({ proposal_id, note, next_follow_up_date }, person) =>
    json(await app.touchProposal(toInt(proposal_id), { note, next_follow_up_date }, person.id)))

  tool('close_proposal', {
    description: `Close a proposal: won (moves the lead to client), lost or parked. lost and parked need a reason: ${PROPOSAL_REASONS.join(', ')}. After a win, remind them to tag the lead "Mandate: Buy-side" or "Mandate: Sell-side" and set engagement_model.`,
    inputSchema: {
      proposal_id: ID,
      status: z.enum(['won', 'lost', 'parked']),
      reason: z.enum(PROPOSAL_REASONS).optional(),
      note: z.string().optional(),
    },
  }, async ({ proposal_id, status, reason, note }, person) =>
    json(await app.closeProposal(toInt(proposal_id), { status, reason, note }, person.id)))

  tool('update_proposal', {
    description: 'Edit a proposal\'s terms, document link, follow-up date or owner. Use close_proposal to change its status.',
    inputSchema: {
      proposal_id: ID,
      fields: z.record(z.string(), z.unknown()).describe('Any of: title, sent_at, document_url, retainer_usd, min_months, success_fee_pct, terms_note, next_follow_up_date, owner_id'),
    },
  }, async ({ proposal_id, fields }) => json(await app.updateProposal(toInt(proposal_id), fields)))

  tool('log_meeting', {
    description: `Log a meeting with a lead and how it went. outcome: ${MEETING_OUTCOMES.join(', ')} (default held). A held meeting moves the lead forward to warm_active (never backwards). source says where the lead came from: ${LEAD_SOURCES.join(', ')}; with partner or referral, pass partner_id if known.`,
    inputSchema: {
      lead_id: ID,
      outcome: z.enum(MEETING_OUTCOMES).optional(),
      source: z.enum(LEAD_SOURCES).optional(),
      partner_id: ID.optional(),
      notes: z.string().optional(),
      activity_date: z.string().optional().describe('ISO timestamp; default now'),
      next_follow_up_date: z.string().optional().describe('YYYY-MM-DD — e.g. the second call'),
    },
  }, async (args, person) => json(await app.logMeeting(toInt(args.lead_id), {
    ...args, partner_id: toInt(args.partner_id) ?? null,
  }, person.id)))

  tool('get_profile', {
    description: 'Read a profile: team, what they are working on, goals. Default: the session person. Pass person_id to read a teammate\'s (everyone can read every profile).',
    inputSchema: { person_id: ID.optional() },
  }, async ({ person_id }, person) => json(await app.getProfile(toInt(person_id) ?? person.id)))

  tool('update_my_profile', {
    description: `Update the SESSION PERSON's own profile — only theirs. team (e.g. ${TEAM_OPTIONS.join(', ')}, or free text), working_on (a few lines), goals (a list; each {goal, target?, metric?, due?}; metric makes progress automatic: ${Object.keys(GOAL_METRICS).join(', ')}). Passing goals replaces the list, so send the full list. Saving confirms the profile as theirs.`,
    inputSchema: {
      team: z.string().optional(),
      working_on: z.string().optional(),
      goals: z.array(z.object({
        goal: z.string(),
        target: z.number().optional(),
        metric: z.enum(Object.keys(GOAL_METRICS)).optional(),
        due: z.string().optional(),
      })).optional(),
    },
  }, async (fields, person) => json(await app.saveProfile(person.id, fields, person.id)))

  tool('get_sales_dashboard', {
    description: 'The Sales page, team-wide: this month\'s funnel per person (meetings held = first meeting or call with a new person, later ones are follow-ups → proposals → clients, conversion), proposals overdue, replies and booked meetings sitting, the proposals board, where meetings came from, and partners.',
    inputSchema: {
      start: z.string().optional().describe('YYYY-MM-DD; default first of this month'),
      end: z.string().optional().describe('YYYY-MM-DD; default end of this month'),
    },
  }, async ({ start, end }) => {
    const people = await app.getPeople()
    return json(await app.getSalesDashboard({ start, end, people }))
  })
}
