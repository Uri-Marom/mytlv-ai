// "What's on now, near me": timing and distance. Pure, tested.
import { cityNow, nightOf, today } from "./dates.js";

// City wall-clock as minutes, so times compare without time zones.
const mins = (date, time) => Date.parse(`${date}T${time}:00Z`) / 6e4;
export const nowMins = at => { const n = cityNow(at); return mins(n.date, n.time); };

// Most listings have no end time. A club night runs long, a film doesn't.
const LONG = { underground: 360, mainstream: 360, bars: 300, film: 120, classical: 110, cinema: 120, tours: 120, books: 100, markets: 360, stage: 120, standup: 100 };
export const SOON = 60;

export function span(ev) {
  if (!ev.start) return null;
  const from = mins(ev.date, ev.start);
  let to = ev.end && ev.end !== ev.start ? mins(ev.date, ev.end) : from + (LONG[ev.style] || 150);
  if (to < from) to += 1440;
  return [from, to];
}

/** "on" · "soon" (within the hour) · "later" · "over" · "unknown" (no start time) */
export function status(ev, now) {
  const s = span(ev);
  if (!s) return "unknown";
  return now >= s[1] ? "over" : now >= s[0] ? "on" : s[0] - now <= SOON ? "soon" : "later";
}

/** Tonight's events that can still be caught; `mode` "now" keeps on + soon. */
export function catchable(events, mode, at) {
  const now = nowMins(at), night = today(at);
  return events.map(ev => ({ ev, st: status(ev, now) })).filter(({ ev, st }) =>
    mode === "now" ? st === "on" || st === "soon"
      : nightOf(ev) === night && st !== "over");
}

/** Metres between two [lat, lng] points. */
export function metres(a, b) {
  const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r;
  return Math.hypot(x, y) * 6371000;
}

/** Streets aren't straight lines: about 1.3× the distance, at 80 m a minute. */
export const walkMins = m => Math.max(1, Math.round(m * 1.3 / 80));

export const CENTER = [32.0665, 34.7745];
export const inTown = p => metres(p, CENTER) < 15000;
