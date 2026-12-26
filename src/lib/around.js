// Food, drink and exhibitions. Their own taste, so a wine bar never moves a concert. Pure, tested.
import { addDays, cityNow, diffDays, dow, today } from "./dates.js";
import { nameKey } from "./link.js";
import { metres } from "./near.js";

const mins = hm => +hm.slice(0, 2) * 60 + +hm.slice(3);
/** The evening we are in (it runs until 06:00) and the minute of it. */
export function clock(at) {
  const n = cityNow(at), night = today(at);
  return { night, dow: dow(night), min: mins(n.time) + (n.date !== night ? 1440 : 0) };
}
const spanOf = ([a, b]) => { let from = mins(a), to = mins(b); if (from < 360) from += 1440; while (to <= from) to += 1440; return [from, to]; };

/** Tonight's happy hour: { st: "on" | "later" | "over", from, to }, null when there is none today. */
export function happyAt(p, c) {
  if (!p.happy?.days.includes(c.dow)) return null;
  const all = p.happy.at.map(w => ({ w, s: spanOf(w) })).sort((x, y) => x.s[0] - y.s[0]);
  const hit = all.find(x => c.min < x.s[1]);
  if (!hit) return { st: "over" };
  return { st: c.min >= hit.s[0] ? "on" : "later", from: hit.w[0], to: hit.w[1], left: hit.s[1] - c.min, wait: hit.s[0] - c.min };
}
export function openAt(p, c) {
  const h = p.hours?.[c.dow];
  if (!h) return false;
  const [a, b] = [mins(h[0]), mins(h[1])];
  return c.min >= a && c.min < (b <= a ? b + 1440 : b);
}

/** How much two places have in common, and whether it is the people. */
export function alike(a, b) {
  if (a.id === b.id) return 0;
  const vibe = (a.vibe || []).filter(v => b.vibe?.includes(v)).length;
  return (a.group && a.group === b.group ? 4 : 0) + (a.kind === b.kind ? (a.kind === "eat" ? 0.3 : 1) : 0) + (a.cuisine && a.cuisine === b.cuisine ? 1.4 : 0)
    + Math.min(vibe, 4) * 0.35 + (a.price && a.price === b.price ? 0.3 : 0) + (a.hood && a.hood === b.hood ? 0.35 : 0);
}
/** A 5.0 from thirty people is not better than a 4.6 from three thousand. */
export const standing = p => ((p.rating || 4) * (p.reviews || 0) + 4.1 * 150) / ((p.reviews || 0) + 150);

/** → Map id → { score, like } where `like` is the liked place it most resembles. */
export function rankPlaces(places, food) {
  const by = new Map(places.map(p => [p.id, p])), yes = food.yes.map(i => by.get(i)).filter(Boolean), no = food.no.map(i => by.get(i)).filter(Boolean);
  return new Map(places.map(p => {
    if (food.no.includes(p.id)) return [p.id, { score: -99 }];
    const near = yes.map(y => [y, alike(p, y)]).sort((a, b) => b[1] - a[1]);
    const up = near.slice(0, 3).reduce((s, x, i) => s + x[1] / (i + 1), 0), down = Math.max(0, ...no.map(n => alike(p, n)));
    return [p.id, { score: up - down * 0.7 + (standing(p) - 4.1) * 2 + (food.yes.includes(p.id) ? 3 : 0), like: near[0]?.[1] >= 1.7 ? near[0][0] : null }];
  }));
}
export const similar = (p, places, n = 5) => places.filter(x => !(x.group && x.group === p.group)).map(x => [x, alike(p, x) + (standing(x) - 4.1)]).filter(x => x[1] >= 1.5).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);

/** Dated and weekly food nights as [{ ...night, on: date }], the next `days` days. */
export function comingNights(nights, now, days = 14) {
  return nights.map(n => {
    if (n.date) return { ...n, on: n.date };
    for (let i = 0; i < 7; i++) { const d = addDays(now, i); if (n.days?.includes(dow(d))) return { ...n, on: d }; }
    return n;
  }).filter(n => n.on && n.on >= now && diffDays(n.on, now) <= (n.date ? 31 : days) && (!n.until || n.on <= n.until)).sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : (a.days?.length || 0) - (b.days?.length || 0)));
}
/** Goodbyes (soonest first), then what is new, then what is coming. */
export function comingMoves(moves, now) {
  const L = moves.filter(m => (m.type === "opening" ? diffDays(now, m.date) <= 75 : m.type === "closing" ? m.date >= now : m.date >= now || diffDays(now, m.date) <= 60)), of = k => L.filter(m => m.type === k);
  return [...of("closing").sort((a, b) => (a.date < b.date ? -1 : 1)), ...of("opening").sort((a, b) => (a.date > b.date ? -1 : 1)), ...of("coming")];
}
/** Exhibitions in the order they matter: ending, open, coming, and the ones that stay for years. */
export function sortShows(shows, now) {
  const out = { last: [], on: [], soon: [], long: [] };
  for (const s of shows) {
    if (s.to && s.to < now) continue;
    const left = s.to ? diffDays(s.to, now) : null;
    out[s.from > now ? "soon" : left != null && left <= 14 ? "last" : s.from && s.to && diffDays(s.to, s.from) > 400 ? "long" : "on"].push({ ...s, left });
  }
  const end = (a, b) => ((a.to || "9") < (b.to || "9") ? -1 : 1);
  out.last.sort(end); out.on.sort((a, b) => ((a.from || "") > (b.from || "") ? -1 : 1)); out.soon.sort((a, b) => (a.from < b.from ? -1 : 1)); out.long.sort(end);
  return out;
}
const words = p => [p.name, p.en, p.addr, p.hood, p.what, p.chef].join(" ").toLowerCase();
export const matches = (p, q) => q.toLowerCase().split(/\s+/).filter(Boolean).every(w => words(p).includes(w));
/** For the main search: only places whose name it is. */
export function findPlaces(q, places, n = 3) {
  const k = nameKey(q);
  return k.length < 3 ? [] : places.filter(p => nameKey(p.name).includes(k) || nameKey(p.en).includes(k)).sort((a, b) => standing(b) - standing(a)).slice(0, n);
}
export const away = (p, me) => (me && p.at ? metres(p.at, me) : null);
