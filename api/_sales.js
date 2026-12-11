import * as app from './_app.js'

// GET /api/leads?resource=sales — read-only HTTP view of the sales funnel
// (migration 067), for the /plan check and the weekly reviews. Writes go
// through the app and the MCP tools, which attribute them to a person; an
// API-key caller has no person, so it gets no write path here.
//   &view=dashboard [&start=&end=]   the Sales page data, team-wide
//   &view=briefing&person_id=N       one person's briefing
//   &view=proposals [&status=open]   the proposals board
//   &view=first_meetings [&start=&end=]  one row per lead: its first held meeting or call
// Dispatched from api/leads.js (the Hobby plan's 12-function cap).
export async function handleSales(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only. Log proposals and meetings in the app or through the MCP tools.' })
  const { view = 'dashboard', start, end, person_id, status } = req.query
  try {
    if (view === 'dashboard') {
      const people = await app.getPeople()
      return res.status(200).json({ success: true, data: await app.getSalesDashboard({ start, end, people }) })
    }
    if (view === 'briefing') {
      if (!person_id) return res.status(400).json({ error: 'person_id is required' })
      return res.status(200).json({ success: true, data: await app.getBriefing(Number(person_id)) })
    }
    if (view === 'proposals') {
      return res.status(200).json({ success: true, data: await app.getProposals({ status: status || null }) })
    }
    if (view === 'first_meetings') {
      for (const [k, v] of Object.entries({ start, end })) {
        if (v != null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return res.status(400).json({ error: `${k} must be YYYY-MM-DD` })
      }
      const data = await app.getFirstMeetings({ start: start || null, end: end || null })
      return res.status(200).json({ success: true, count: data.length, total: data.length, data })
    }
    return res.status(400).json({ error: 'view must be dashboard, briefing, proposals or first_meetings' })
  } catch (e) {
    console.error('[sales]', e)
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
