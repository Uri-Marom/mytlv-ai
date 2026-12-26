// Booking in time: what they follow, what just went on sale, what they still need tickets for. Pure.
import { PICK, QUIET, STYLES, pickTop, seriesKey } from "./taste.js";
import { nameKey } from "./link.js";
import { peopleOf } from "./people.js";
import { diffDays, nightOf } from "./dates.js";
import { compile, subjectOf } from "./subjects.js";

/** Finer than a style; api/_shape.js puts them on events. */
export const TOPICS = ["orchestral", "chamber", "voice", "festival"];
export const FOLLOWABLE = [...STYLES.flatMap(s => (s === "classical" ? ["orchestral", "chamber", "voice", s] : [s])), "festival"];
export const isAbout = (ev, id) => ev.style === id || !!ev.topics?.includes(id);
/** Kinds whose name starts with what was typed. `names`: id → [names in every language]. */
export const findTopics = (q, names) => {
  const k = nameKey(q);
  return k.length < 3 ? [] : FOLLOWABLE.filter(id => names(id).some(n => nameKey(n).startsWith(k) || n.split(/\s+/).some(w => nameKey(w).startsWith(k)))).slice(0, 3);
};

const DAY = 864e5, NEW_FOR = 14 * DAY;
const full = e => !!e.tags?.includes("Sold Out");
const free = e => e.price_min === 0 && !e.price_max;
const byDate = (a, b) => (a.date + (a.start || "") < b.date + (b.start || "") ? -1 : 1);

/** Venues where a good share of what is listed has already sold out. */
export function quickVenues(events) {
  const n = {}, out = {};
  for (const e of events) if (e.venue) { n[e.venue] = (n[e.venue] || 0) + 1; if (full(e)) out[e.venue] = (out[e.venue] || 0) + 1; }
  return new Set(Object.keys(out).filter(v => out[v] >= 3 && out[v] / n[v] >= 0.15));
}

/** What they follow that this event is about: ["topic"|"subject"|"person"|"venue", name] or null. */
export function followed(ev, prefs, subjects = compile(prefs.subjects)) {
  const who = prefs.people?.length && peopleOf(ev).find(n => prefs.people.includes(n));
  if (who) return ["person", who];
  if (prefs.favs?.includes(ev.venue)) return ["venue", ev.venue];
  const theme = subjects.length && subjectOf(ev, subjects);
  if (theme) return ["subject", theme.name];
  const topic = [...(ev.topics || []), ev.style].find(x => prefs.topics?.[x]);
  return topic ? ["topic", topic] : null;
}

/** Everything the Book tab shows. A listing in a ticket shop is on sale, so new listing = just went on sale;
 *  `added` is null for the backlog of a source we have only just started reading (api/events.js). */
export function booking(events, scores, prefs, now, at = Date.now()) {
  const { saved = {}, got = {}, signals = {}, back = {} } = prefs;
  const live = events.filter(e => nightOf(e) >= now), quick = quickVenues(live);
  const first = new Map(), mine = new Set(), have = new Set();
  for (const e of live) {
    const k = seriesKey(e), t = Date.parse(e.added) || 0;
    if (!first.has(k) || t < first.get(k)) first.set(k, t);
    if (saved[e.id]) mine.add(k);
    if (got[e.id]) have.add(k);
  }
  const buy = e => (e.ticket || e.link) && !full(e) && !free(e);
  const fresh = e => { const t = Date.parse(e.added) || 0; return at - t < NEW_FOR && t; };
  // Not for them on one date = not for them on any: the next date must not take its place.
  const nope = new Set(Object.values(signals).filter(s => s.v < 0 && s.series).map(s => s.series));
  const hidden = e => prefs.hidden?.includes(e.venue) || signals[e.id]?.v < 0 || nope.has(seriesKey(e));

  // Tickets came back, or a date was added, for something they wanted.
  const again = live.filter(e => buy(e) && !(signals[e.id]?.v < 0) && !have.has(seriesKey(e)) && ((saved[e.id] && back[e.id]) || (!saved[e.id] && mine.has(seriesKey(e)) && fresh(e))))
    .map(e => ({ ev: e, why: [saved[e.id] ? "back" : "date"], t: back[e.id] || fresh(e) }));
  const taken = new Set(again.map(x => seriesKey(x.ev)));

  const news = [], themes = compile(prefs.subjects);
  for (const e of [...live].sort(byDate)) {
    const k = seriesKey(e), t = fresh(e), f = t && followed(e, prefs, themes);
    if (!t || taken.has(k) || mine.has(k) || have.has(k) || !buy(e) || hidden(e) || at - first.get(k) >= NEW_FOR) continue;
    // Films are listed days ahead and rarely sell out: only when asked for.
    if (!f && (scores.get(e.id).score <= PICK || e.style === QUIET || e.style === "film")) continue;
    taken.add(k); news.push({ ev: e, why: f, t });
  }
  news.sort((a, b) => !!b.why - !!a.why || scores.get(b.ev.id).score - scores.get(a.ev.id).score);
  const all = [...again.sort((a, b) => byDate(a.ev, b.ev)), ...news.slice(0, 30)];

  const want = live.filter(e => saved[e.id] && !got[e.id] && !e.mine).sort(byDate);
  const ahead = pickTop(live.filter(e => {
    const d = diffDays(nightOf(e), now), k = seriesKey(e);
    return d > 7 && d <= 120 && buy(e) && !taken.has(k) && !mine.has(k) && !have.has(k) && !signals[e.id] && !nope.has(k) && e.style !== QUIET && e.style !== "film";
  }).map(e => e), scores, 40);
  return {
    news: all,
    unseen: all.filter(x => x.t > (prefs.bookSeen || 0)).length,
    need: want.filter(e => buy(e) && !back[e.id]), out: want.filter(full),
    got: live.filter(e => got[e.id]).sort(byDate),
    ahead: [...ahead.filter(e => quick.has(e.venue)), ...ahead.filter(e => !quick.has(e.venue))].slice(0, 12).sort(byDate), quick,
  };
}

/** Remembers saved nights that sold out, to notice when tickets come back. → changed prefs or null */
export function watchSoldOut(events, prefs, at = Date.now()) {
  const gone = { ...prefs.gone }, back = { ...prefs.back };
  let changed = false;
  for (const e of events) {
    if (!prefs.saved[e.id]) continue;
    if (full(e) && (!gone[e.id] || back[e.id])) { gone[e.id] = at; delete back[e.id]; changed = true; }
    else if (!full(e) && gone[e.id]) { delete gone[e.id]; back[e.id] = at; changed = true; }
  }
  return changed ? { ...prefs, gone, back } : null;
}
