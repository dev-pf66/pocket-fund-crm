// Podcast board rules (Dev, 2026-12-15: "go ahead" on the review's items 1-4).
//
// Pure, so the board, the HTTP API and the tests read one definition:
//   - what a stage move fills in on its own (dates the counts depend on),
//   - the standing 30-day reminder on Done and Stay in touch guests,
//   - which done guests are recorded but not published,
//   - the plan numbers shown at the top of the board.

import { DEFAULT_FOLLOW_UP_DAYS } from './followUpPolicy.js'

// Done and Stay in touch never go quiet: a guest who did the podcast keeps a
// check-in 30 days out, the same rule as replied leads (Dev, 2026-11-16).
export const STANDING_REMINDER_STAGES = ['recorded', 'stay_in_touch']

// Stages where a guest has a recording date agreed or behind them.
export const BOOKED_OR_LATER = ['booked', 'recorded', 'stay_in_touch']

// The month's plan lines for the podcast. Both are the 2026-12-09 plan's
// assumptions, under dec-partners-in-conversation and dec-reach; a month with
// no entry shows the counts with no target, never an invented one.
export const PODCAST_PLAN_TARGETS = {
  '2026-12': { bookedNextMonth: 4, published: 2 },
}

const DAY = 86400000
const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
const day = (v) => (v ? String(v).slice(0, 10) : null)

export function addDaysIso(isoDate, n) {
  return iso(utc(isoDate) + n * DAY)
}

export function monthKey(isoDate) {
  return isoDate ? String(isoDate).slice(0, 7) : null
}

export function nextMonthKey(today) {
  const y = +today.slice(0, 4)
  const m = +today.slice(5, 7)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

export function monthLabel(key) {
  const [y, m] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })
}

/**
 * What moving `guest` into `stage` fills in by itself. Only ever fills a blank
 * (or, for the reminder, a date already in the past); never overwrites a date
 * someone set. Returns {} when nothing changes. Applied on a stage CHANGE only:
 * creating a historical guest at Done must not stamp today as its recording date.
 */
export function stageStamps(guest, stage, today) {
  const g = guest || {}
  if (!stage || stage === g.stage) return {}
  const out = {}
  if (stage === 'reached_out' && !g.reached_out_date) out.reached_out_date = today
  if (stage === 'replied') out.last_contact_date = today
  if (stage === 'recorded' && !g.recording_date) out.recording_date = today
  if (STANDING_REMINDER_STAGES.includes(stage)) {
    const next = day(g.next_follow_up_date)
    if (!next || next < today) out.next_follow_up_date = addDaysIso(today, DEFAULT_FOLLOW_UP_DAYS)
  }
  // A no ends the reminders, same as a dead lead.
  if (stage === 'passed' && g.next_follow_up_date) out.next_follow_up_date = null
  return out
}

/** A move to Booked with no date: the board asks for one. */
export function needsRecordingDate(guest, stage) {
  return stage === 'booked' && !guest?.recording_date
}

/** Checked in with a done guest: log the contact and set the next one 30 days out. */
export function checkInUpdates(today) {
  return { last_contact_date: today, next_follow_up_date: addDaysIso(today, DEFAULT_FOLLOW_UP_DAYS) }
}

/** Recorded, and no episode link or publish date yet. */
export function isUnpublished(guest) {
  return STANDING_REMINDER_STAGES.includes(guest?.stage) && !guest.published_date && !guest.episode_url
}

/**
 * The numbers at the top of the board. Booked for next month = a guest at
 * Booked or later with a recording date in next calendar month (the plan line
 * is "guests booked for January (date agreed)": a yes with no date does not
 * count). Published = a publish date this month.
 */
export function podcastPlanNumbers(guests, today) {
  const month = monthKey(today)
  const nextMonth = nextMonthKey(today)
  const list = guests || []
  return {
    month,
    nextMonth,
    bookedNextMonth: list.filter(g => BOOKED_OR_LATER.includes(g.stage) && monthKey(g.recording_date) === nextMonth).length,
    published: list.filter(g => monthKey(g.published_date) === month).length,
    unpublished: list.filter(isUnpublished).length,
    targets: PODCAST_PLAN_TARGETS[month] || {},
  }
}

const DONE_STAGES = ['recorded', 'stay_in_touch']

// One episode every week (Dev, 2026-12-15: "are we on track for doing one every
// week"). "Doing one" = a recording that week; publishing is read alongside it.
// Weeks run Monday to Sunday.
export const WEEKLY_EPISODE_TARGET = 1
export const CADENCE_WEEKS_AHEAD = 4
export const CADENCE_WEEKS_BACK = 4

/** The Monday of the week holding `isoDate`. */
export function weekStart(isoDate) {
  const ms = utc(isoDate)
  const dow = (new Date(ms).getUTCDay() + 6) % 7 // Monday 0 … Sunday 6
  return iso(ms - dow * DAY)
}

const inWeek = (d, start) => !!d && day(d) >= start && day(d) <= addDaysIso(start, 6)

/**
 * Are we on track for one a week? The next CADENCE_WEEKS_AHEAD weeks (this one
 * included), each with the guests recording in it; the last CADENCE_WEEKS_BACK
 * weeks, with what was recorded and published; the gaps; the bench of guests
 * who said yes but have no date (who could fill a gap); and every booking ahead.
 */
export function podcastCadence(guests, today) {
  const list = guests || []
  const thisWeek = weekStart(today)
  const ahead = Array.from({ length: CADENCE_WEEKS_AHEAD }, (_, i) => {
    const start = addDaysIso(thisWeek, 7 * i)
    const recordings = list.filter(g => BOOKED_OR_LATER.includes(g.stage) && inWeek(g.recording_date, start))
    return { start, recordings, onTarget: recordings.length >= WEEKLY_EPISODE_TARGET }
  })
  const back = Array.from({ length: CADENCE_WEEKS_BACK }, (_, i) => {
    const start = addDaysIso(thisWeek, -7 * (i + 1))
    return {
      start,
      recorded: list.filter(g => DONE_STAGES.includes(g.stage) && inWeek(g.recording_date, start)),
      published: list.filter(g => inWeek(g.published_date, start)),
    }
  })
  const gaps = ahead.filter(w => !w.onTarget).map(w => w.start)
  return {
    target: WEEKLY_EPISODE_TARGET,
    thisWeek,
    ahead,
    back,
    gaps,
    weeksCovered: ahead.length - gaps.length,
    onTrack: gaps.length === 0,
    recordedBack: back.reduce((n, w) => n + w.recorded.length, 0),
    publishedBack: back.reduce((n, w) => n + w.published.length, 0),
    // Everyone with a date still to come, soonest first: the next guests.
    next: list.filter(g => g.stage === 'booked' && day(g.recording_date) && day(g.recording_date) >= today)
      .sort((a, b) => day(a.recording_date).localeCompare(day(b.recording_date))),
    // Said yes (Replied), no date yet: the first calls when a week has a gap.
    bench: list.filter(g => g.stage === 'replied'),
  }
}

/**
 * The manager's weekly read (/podcast skill, via GET ?resource=podcast&view=summary).
 * One definition, shared with the board: the plan numbers plus the lists of
 * guests that need someone to act. Each list item is the guest row itself.
 */
export function podcastSummary(guests, today) {
  const list = guests || []
  const live = list.filter(g => g.stage !== 'passed')
  const byStage = {}
  for (const g of list) byStage[g.stage] = (byStage[g.stage] || 0) + 1
  const due = live
    .filter(g => day(g.next_follow_up_date) && day(g.next_follow_up_date) <= today)
    .sort((a, b) => day(a.next_follow_up_date).localeCompare(day(b.next_follow_up_date)))
  return {
    today,
    total: list.length,
    byStage,
    plan: podcastPlanNumbers(list, today),
    due,
    // Recorded, no link or publish date: the oldest recording first.
    unpublished: list.filter(isUnpublished)
      .sort((a, b) => String(day(a.recording_date) || '').localeCompare(String(day(b.recording_date) || ''))),
    // Booked with no date, or a date already gone with the card still at Booked.
    bookingProblems: list.filter(g => g.stage === 'booked' && (!g.recording_date || day(g.recording_date) < today)),
    // Live guests short of Done with no next follow-up date: nobody will chase them.
    noFollowUp: live.filter(g => !DONE_STAGES.includes(g.stage) && !g.next_follow_up_date),
    // Recordings in the next 14 days: prep is due.
    upcoming: list.filter(g => g.stage === 'booked' && day(g.recording_date) >= today && day(g.recording_date) <= addDaysIso(today, 14)),
    cadence: podcastCadence(list, today),
  }
}
