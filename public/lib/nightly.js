// The nightly batch. A phone app cannot count on running at midnight (the phone may be off,
// the app closed), so the batch is "catch-up": whenever the app runs, every finished day since
// the last run gets its report, oldest first. Missing three nights means three reports at the
// next open, never zero. Running it twice for the same day changes nothing.
//
// What is kept (one small object, saved by the app under its own key):
//   { last: 'YYYY-MM-DD' | null,   the newest day that has a report
//     reports: [...],              short reports, newest first, at most `keep`
//     told: [...] }                alert ids already shown as a notification
// Pure: the app passes the saved object in and saves what comes back.
import { activeEntries } from './ledger.js';
import { buildDigest, dayKey, dayFromKey } from './digest.js';

export const emptyNightly = () => ({ last: null, reports: [], told: [], cleared: [] });

// The finished days that still need a report: every day after `last` up to yesterday,
// at most `max` of them (the newest). The first run ever starts from the first entry,
// so a new phone does not report on years before the shop began.
export function daysToRun(state, last, now = new Date(), { max = 31 } = {}) {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const first = state.entries.length ? new Date(Math.min(...state.entries.map((e) => new Date(e.at).getTime()))) : null;
  let start = last ? dayFromKey(last) : first ? new Date(first.getFullYear(), first.getMonth(), first.getDate() - 1) : yesterday;
  start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const days = [];
  for (let d = start; d <= yesterday; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(d);
  return days.slice(-max);
}

// The short form kept for history: enough for a list and a notification, nothing else.
export function shortReport(digest, ranAt) {
  const c = digest.compare;
  return {
    day: digest.day, ranAt: ranAt.toISOString(),
    sales: digest.stats.sales, bills: digest.stats.saleCount, udhaar: digest.stats.newUdhaar, collected: digest.stats.collected,
    vsYesterday: c.yesterday.sales.pct, vsLastWeekday: c.lastWeekday.sales.pct, usual: digest.usual,
    week: c.week.sales.now, weekPct: c.week.sales.pct, month: c.month.sales.now, monthPct: c.month.sales.pct,
    counts: digest.counts,
    alerts: digest.alerts.map(({ id, kind, level, amount }) => ({ id, kind, level, amount })),
  };
}

// Runs every missing night. Returns { saved, ran: [full digests, oldest first] }.
// A day with no entries at all (shop shut) is passed over but still counts as done.
export function runNightly(state, saved = emptyNightly(), { now = new Date(), keep = 90, max = 31 } = {}) {
  const prev = { ...emptyNightly(), ...(saved || {}) };
  const ran = [];
  let { last } = prev;
  for (const day of daysToRun(state, prev.last, now, { max })) {
    const from = day.getTime();
    const to = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
    const open = activeEntries(state).some((e) => { const t = new Date(e.at).getTime(); return t >= from && t < to; });
    if (open) ran.push(buildDigest(state, { day, now, final: true }));
    last = dayKey(day);
  }
  const reports = [...ran.map((d) => shortReport(d, now)).reverse(), ...prev.reports.filter((r) => !ran.some((d) => d.day === r.day))].slice(0, keep);
  return { saved: { ...prev, last, reports }, ran };
}

// Alerts at `levels` not told before. The app notifies these, then calls markTold.
export const untold = (saved, alerts, levels = ['high']) => alerts.filter((a) => levels.includes(a.level) && !(saved?.told || []).includes(a.id));
export const markTold = (saved, ids, keep = 300) => ({ ...saved, told: [...ids, ...(saved?.told || []).filter((id) => !ids.includes(id))].slice(0, keep) });

// The shopkeeper ticked an alert as handled: it leaves the Today tab for good.
export const clearAlert = (saved, id, keep = 300) => ({ ...saved, cleared: [id, ...(saved?.cleared || []).filter((x) => x !== id)].slice(0, keep) });
export const isCleared = (saved, id) => (saved?.cleared || []).includes(id);
