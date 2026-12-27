// A group decides where to go: anyone with the link adds options and says + or − to each. Pure, shared with api/polls.js, tested.
import { cleanLink, nameKey } from "./link.js";
import { addDays, nightOf, sortTime } from "./dates.js";

export const POLL_ID = /^[A-Za-z0-9]{12}$/;
export const FINALISTS = 3;
const line = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** What travels with an option, so it still reads well once the listing is gone. */
export const pack = ev => ({ ref: ev.mine ? null : String(ev.id), title: ev.title, venue: ev.venue || ev.hood || null, date: ev.date, start: ev.start || null, end: ev.end || null,
  style: ev.style, link: ev.ticket || ev.link || null, price_min: ev.price_min ?? null, price_max: ev.price_max ?? null, about: (ev.description || "").slice(0, 300), image: ev.mine ? null : ev.image || null });
export const packPlace = p => ({ ref: String(p.id), place: true, title: p.name, venue: p.addr || null, date: null, start: null, end: null, style: null, link: p.url || null, price_min: null, price_max: null, about: p.what || "", image: null });

/** An option as someone sent it → a clean one, or { error }. */
export function cleanOption(o) {
  const title = line(o?.title, 140), link = cleanLink(o?.link), date = String(o?.date || ""), time = x => (/^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : null), money = x => (Number.isFinite(x) && x >= 0 && x < 1e5 ? x : null);
  if (!nameKey(title)) return { error: "name" };
  if (link === null && !o.ref) return { error: "link" };
  const d = /^\d{4}-\d\d-\d\d$/.test(date) ? new Date(`${date}T12:00:00Z`) : null, good = d && !isNaN(d) && d.toISOString().slice(0, 10) === date;
  return { ref: /^[\p{L}\p{N}_\-:.]{1,120}$/u.test(o.ref ?? "") ? String(o.ref) : null, place: !!o.place, title, venue: line(o.venue, 100) || null, date: good ? date : null, start: time(o.start), end: time(o.end),
    style: /^[a-z]{2,20}$/.test(o.style) ? o.style : null, link: link || null, price_min: money(o.price_min), price_max: money(o.price_max), about: line(o.about, 300),
    image: /^https:\/\/\S{4,490}$/.test(o.image) ? o.image : null };
}
const isTime = x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x ?? ""), isDay = x => /^\d{4}-\d\d-\d\d$/.test(x ?? "") && !isNaN(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
/** "One evening, only where is open": { night, time } (time is a rough one, and may be missing), or both null. */
export const cleanWhen = w => (isDay(w?.night) ? { night: w.night, time: isTime(w.time) ? w.time : null } : { night: null, time: null });
/** Does it fit a poll about one evening? What has no date (a restaurant, dinner at mine) fits any. 01:00 belongs to the evening before. */
export const fits = (o, night) => !night || !o.date || nightOf(o) === night;
/** The calendar date of an hour in that evening. */
export const dateIn = (night, start) => (start && start < "06:00" ? addDays(night, 1) : night);
const mins = hm => +hm.slice(0, 2) * 60 + +hm.slice(3);
/** Starts around then: up to an hour and a half before, two and a half after. */
export function around(o, time) {
  if (!time || !o.start) return true;
  const d = mins(sortTime(o)) - mins(sortTime({ start: time }));
  return d >= -90 && d <= 150;
}
/** The evening most options are on, among those still to come. */
export function likelyNight(options, now) {
  const n = {}; for (const o of options) if (o.date && nightOf(o) >= now) n[nightOf(o)] = (n[nightOf(o)] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] || now;
}
/** The one evening all dated options share, else null. */
export const sharedNight = options => { const n = new Set(options.filter(o => o.date).map(nightOf)); return n.size === 1 ? [...n][0] : null; };

/** The same thing twice in one poll is one option; the same show on another date is another. */
export const optionKey = o => (o.ref ? `r:${o.ref}` : `t:${nameKey(o.title)}:${o.date || ""}`).slice(0, 200);

const net = o => o.yes.length - o.no.length;
/** Best first. On equal points the one fewer people mind wins: a group night fails on the no, not on the missing yes. */
export const ranked = options => options.map((o, i) => [o, i]).sort(([a, i], [b, j]) => net(b) - net(a) || a.no.length - b.no.length || i - j).map(x => x[0]);
const even = (a, b) => net(a) === net(b) && a.no.length === b.no.length;
/** Ids in the lead, more than one when they are level. None before anyone likes anything. */
export function leaders(options) {
  const [first, ...more] = ranked(options.filter(o => !o.cut));
  return first && net(first) > 0 ? [first, ...more.filter(o => even(o, first))].map(o => o.id) : [];
}
/** The top few, and whoever is level with the last of them. */
export function finalists(options, n = FINALISTS) {
  const r = ranked(options.filter(o => !o.cut));
  return r.filter((o, i) => i < n || even(o, r[n - 1])).map(o => o.id);
}
/** The poll as it will look once the server agrees. */
export const withVote = (poll, id, v) => {
  const me = poll.me ?? 0, off = l => l.filter(x => x !== me);
  return { ...poll, options: poll.options.map(o => (o.id === id ? { ...o, yes: v > 0 ? [...off(o.yes), me] : off(o.yes), no: v < 0 ? [...off(o.no), me] : off(o.no) } : o)) };
};
export const mine = (poll, o) => (poll.me == null && !o.yes.includes(0) && !o.no.includes(0) ? 0 : o.yes.includes(poll.me ?? 0) ? 1 : o.no.includes(poll.me ?? 0) ? -1 : 0);
