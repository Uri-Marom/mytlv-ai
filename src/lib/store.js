// Preferences live in localStorage. A "taste code" moves them between devices.
import { DEFAULT_TASTE, PASSIVE, STYLES } from "./taste.js";

const KEY = "fomo_v1", OLD = "mytlv_prefs";

export const EMPTY = { setup: false, lang: "en", ...DEFAULT_TASTE, signals: {}, saved: {}, custom: [], asked: [], people: [], food: { yes: [], no: [], top: [], pass: [] }, wait: {}, topics: {}, subjects: [], got: {}, gone: {}, back: {}, bookSeen: null, see: [], seen: null, me: null, polls: {}, draft: null };

/** Carry over what the old myTLV app learned. */
export function migrate(old, now = Date.now()) {
  const signals = {}, saved = {};
  for (const [id, s] of Object.entries(old.signals || {})) {
    signals[id] = { v: s.v > 0 ? 1.5 : -1, a: s.v > 0 ? "save" : "nope", t: s.t || now, venue: s.venue,
                    style: s.style, genre: null, artist: null, tags: s.tags || [], words: s.words || [], series: null };
    if (s.v > 0) saved[id] = s.t || now;
  }
  for (const id of old.liked || []) saved[id] ||= now;
  return { ...EMPTY, setup: !!old.setup,
    love: (old.styles || EMPTY.love).filter(s => STYLES.includes(s)),
    favs: old.favVenues || EMPTY.favs, hidden: old.hiddenVenues || [],
    cap: old.cap || EMPTY.cap, signals, saved };
}

export function load() {
  try {
    const cur = JSON.parse(localStorage.getItem(KEY) || "null");
    if (cur) return { ...EMPTY, ...cur, food: { ...EMPTY.food, ...cur.food } };
    const old = JSON.parse(localStorage.getItem(OLD) || "null");
    if (old) return migrate(old);
  } catch { /* corrupted or blocked storage: start fresh */ }
  return { ...EMPTY };
}

export function save(prefs) {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
}

const b64 = {
  enc: s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  dec: s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))),
};

/** Link that carries taste (not titles, to keep it short) to another device. */
export function exportTaste(p) {
  const sig = Object.entries(p.signals).sort((a, b) => PASSIVE.has(a[1].a) - PASSIVE.has(b[1].a) || b[1].t - a[1].t).slice(0, 60)
    .map(([id, s]) => [id, s.a, Math.round(s.t / 864e5), s.venue, s.style, s.genre, s.artist, s.words.slice(0, 4), s.series, (s.people || []).slice(0, 4), s.why || 0, s.been ? 1 : 0, s.price || 0]);
  return b64.enc(JSON.stringify({ l: p.love, n: p.never, f: p.favs, h: p.hidden, c: p.cap, p: p.people, y: p.food?.yes, z: p.food?.no, x: p.food?.top, w: p.food?.why, e: p.see, k: Object.keys(p.topics || {}), u: (p.subjects || []).map(x => [x.q, x.also || []]), s: Object.keys(p.saved), g: sig }));
}

export function importTaste(code, p, ACTION) {
  const strs = x => (Array.isArray(x) ? x.filter(s => typeof s === "string") : []);
  const d = JSON.parse(b64.dec(code));
  const signals = { ...p.signals }, saved = { ...p.saved };
  for (const [id, a, day, venue, style, genre, artist, words, series, people, why, been, price] of d.g || [])
    if (a in ACTION) signals[id] ||= { v: ACTION[a], a, t: day * 864e5, venue, style, genre, artist, tags: [], words: strs(words), series,
                                         ...(people?.length && { people: strs(people) }), ...(why && { why: strs(why) }), ...(been && { been: true }), ...(price > 0 && { price: +price }) };
  for (const id of strs(d.s)) saved[id] ||= Date.now();
  return { ...p, setup: true, love: strs(d.l), never: strs(d.n), favs: strs(d.f), hidden: strs(d.h), people: strs(d.p), food: { yes: strs(d.y), no: strs(d.z), top: strs(d.x), pass: [], why: Object.fromEntries(Object.entries(d.w || {}).map(([id, l]) => [id, strs(l)])), ...(p.food?.known && { known: p.food.known }) }, see: strs(d.e), topics: Object.fromEntries(strs(d.k).map(id => [id, Date.now()])),
           subjects: (Array.isArray(d.u) ? d.u : []).filter(x => typeof x?.[0] === "string").map(([q, also]) => ({ q, also: strs(also), t: Date.now() })),
           cap: +d.c || p.cap, signals, saved };
}
