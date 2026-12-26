// The taste model. Small, explainable, and entirely on the device.
//
// What you tell it: styles you love / never want, favourite and hidden venues.
// What it learns:   every ♥, ✕, swipe and ticket click leaves a signal carrying
//                   the event's features (venue, style, genre, artist, words,
//                   tags). Signals fade over months, and outlive the event.
import { compile, subjectOf } from "./subjects.js";
import { addDays, isWeekend, longGone, nightOf, sortTime } from "./dates.js";
import { peopleOf } from "./people.js";

export const STYLES = ["indie", "underground", "jazz", "classical", "bars", "concerts", "mainstream",
                       "standup", "stage", "dance", "film", "cinema", "talks", "books", "tours", "markets"];
/** Many showings a day, for weeks: listed apart, unless they say they love it. */
export const QUIET = "cinema";

export const DEFAULT_TASTE = {
  love:   ["indie", "underground", "jazz"],
  never:  [],
  favs:   ["Hameretz 2", "Radical – HaMartef", "Jazz Kissa", "Audiophil", "Collabo", "Teder", "Rafi"],
  hidden: [],
  cap: 8,
};

/** How strongly each action counts. */
export const ACTION = { loved: 3, liked: 1.5, bad: -2,      // nights they were actually at
  super: 2.5, save: 1.5, like: 1, open: 0.35, nope: -1, never: -2.5,
  cal: 1, share: 0.8, hear: 0.2, look: 0.12 };                // noticed, not said
/** What they did without answering: weak, never overrides an answer, and never counts as one. */
export const PASSIVE = new Set(["open", "cal", "share", "hear", "look"]);

/** They answered about this one, rather than only looked. */
export const answered = s => !!s && !PASSIVE.has(s.a);

/** What they said no to: that show on every date, or only that date when they just could not make it. */
export function outOf(signals = {}) {
  const ids = new Set(), series = new Set();
  for (const [id, s] of Object.entries(signals)) if (s.v < 0) { ids.add(id); if (s.series && !s.why?.includes("busy")) series.add(s.series); }
  return ev => ids.has(String(ev.id)) || series.has(seriesKey(ev));
}

// ── Features ─────────────────────────────────────────────────────────────────

const STOP = new Set((
  "the and with for live show party night tel aviv tlv presents special edition album release new year eve " +
  "festival club sunday monday tuesday wednesday thursday friday saturday band music concert tour vol " +
  "של עם את על לא זה מופע הופעה בהופעה מסיבת מסיבה ערב השקת אלבום חדש להקה תל אביב סטנדאפ סטנד אפ " +
  "פסטיבל מארח מארחת מארחים אורחים שישי שבת חמישי ראשון שני שלישי רביעי חגיגת שירי שנה").split(" "));

export const words = title => [...new Set((title || "").toLowerCase()
  .replace(/[^a-z֐-׿]+/g, " ").split(" ")
  .filter(w => w.length >= 3 && !STOP.has(w)))].slice(0, 8);

const FAMILIES = [
  ["metal", /metal|hardcore/i], ["punk", /punk/i],
  ["indie", /indie|alternative|shoegaze|grunge|psychedel|post-/i],
  ["jazz", /jazz|bebop|bop/i], ["soul", /soul|r&b|funk|blues|gospel/i],
  ["hiphop", /hip-?hop|rap/i],
  ["electronic", /electro|house|techno|trance|dance|ambient|dub|downtempo|breakbeat|garage/i],
  ["songwriter", /songwriter|folk|acoustic/i], ["rock", /rock/i],
  ["classical", /classical|opera|orchestr|chamber/i],
  ["world", /world|afro|latin|reggae|arab|israeli|mizrahi|mediterr|klezmer|brazil|balkan/i],
  ["pop", /pop|vocal|soundtrack/i],
];
export const genreFamily = g => (g && FAMILIES.find(([, rx]) => rx.test(g))?.[0]) || null;

// Which genres a love for a style implies, before anything is learned. It
// separates a punk band from a pop star on the same Barby stage.
const PRIOR = {
  indie:       { indie: 1.5, punk: 1.5, songwriter: 1, rock: 0.5, metal: 0.5, electronic: 1, soul: 0.5, pop: -1.5 },
  jazz:        { jazz: 3, soul: 1.5, world: 0.5 },
  underground: { electronic: 2 },
  concerts:    { pop: 1.5, rock: 1 },
  classical:   { classical: 2 },
};

export const seriesKey = ev => `${(ev.title || "").toLowerCase().replace(/[^a-z0-9֐-׿]+/g, "")}|${ev.venue || ""}`;

export function signalOf(ev, action, now = Date.now()) {
  return { v: ACTION[action], a: action, t: now, title: ev.title, venue: ev.venue, style: ev.style,
           genre: genreFamily(ev.artist?.genre), artist: ev.artist?.name || null,
           people: peopleOf(ev).slice(0, 12),
           tags: ev.tags || [], words: words(ev.title), series: seriesKey(ev), ...(ev.price_min > 0 && { price: ev.price_min }) };
}

/** What a like can be about: [kind, value]. */
export function whyOptions(s) {
  const who = namesIn(s).slice(0, 12).map(n => ["person", n]);
  return [...who.slice(0, 2), s.venue && ["venue", s.venue], s.style && ["style", s.style],
          s.genre && s.genre !== s.style && ["genre", s.genre],
          // Not about taste: these hide it and teach nothing about its kind.
          ...(s.v < 0 && !s.been ? [s.price > 0 && ["price", s.price], ["busy", 1], ["seen", 1]] : []), ...(s.tags || []).filter(x => !MULTI_TAGS.has(x)).slice(0, 3).map(x => ["tag", x]),
          s.words?.length > 0 && !(namesIn(s).length === 1 && s.title === namesIn(s)[0]) && ["theme", s.title], ...who.slice(2)].filter(Boolean);
}
const namesIn = s => s.people || (s.artist ? [s.artist] : []);

// ── Model ────────────────────────────────────────────────────────────────────

const HALF_LIFE = 150 * 864e5;
const STRENGTH = { venue: 5, style: 3, genre: 3.5, artist: 7, tag: 1.5, word: 3 };
// Naming the reason makes a signal count for that alone, and a bit more.
const SAID = 1.5;
const MULTI_TAGS = new Set(["Party", "Live Music", "Film", "Talk", "Theater", "Dance", "Stand Up", "Jazz", "Sold Out"]);

export function buildModel(prefs, now = Date.now(), since = Infinity) {
  const sums = { venue: {}, style: {}, genre: {}, artist: {}, tag: {}, word: {} };
  const add = (k, key, v) => { if (key) sums[k][key] = (sums[k][key] || 0) + v; };
  const been = new Set(), dear = [];
  for (const s of Object.values(prefs.signals || {})) {
    // What was only noticed counts from the next visit, so lists do not move under their finger.
    if (PASSIVE.has(s.a) && s.a !== "open" && s.t > since) continue;
    if (s.why?.includes("price") && s.price > 0) dear.push(s.price);
    const v = s.v * 0.5 ** ((now - s.t) / HALF_LIFE);
    const names = namesIn(s), why = s.why?.length ? s.why : null;
    const say = (kind, key, k, plain = v) => (why ? why.includes(k) && add(kind, key, v * SAID) : add(kind, key, plain));
    say("venue", s.venue, "venue"); say("style", s.style, "style"); say("genre", s.genre, "genre");
    // Liking a play says little about each of its twenty actors; the act on the poster gets full credit.
    for (const n of names) say("artist", n, `person:${n}`, n === s.artist ? v : v / Math.sqrt(names.length));
    for (const t of s.tags || []) if (!MULTI_TAGS.has(t)) say("tag", t, `tag:${t}`);
    for (const w of s.words || []) say("word", w, "theme");
    if (s.been && ["stage", "film", "cinema"].includes(s.style)) been.add(s.series);
  }
  return {
    sums, out: outOf(prefs.signals), been, dear: dear.length ? dear.sort((a, b) => a - b)[dear.length >> 1] : null,
    people: new Set(prefs.people), topics: new Set(Object.keys(prefs.topics || {})), subjects: compile(prefs.subjects),
    love: new Set(prefs.love), never: new Set(prefs.never),
    favs: new Set(prefs.favs), hidden: new Set(prefs.hidden),
  };
}

// Saturating: the first few signals matter most, and nothing runs away.
const weight = (m, k, key) => STRENGTH[k] * Math.tanh((m.sums[k][key] || 0) / 2);
const sumCapped = (xs, cap) => Math.max(-cap, Math.min(cap, xs.reduce((a, b) => a + b, 0)));

/** → { score, reason: [key, arg] | null }. A score over PICK makes it a pick. */
export const PICK = 1;

export function score(ev, m, series = 1) {
  if (ev.mine) return { score: 50, reason: ["mine"] };
  const who = peopleOf(ev), star = who.find(n => m.people.has(n));      // someone they follow
  const topic = m.topics.size > 0 && ([...(ev.topics || []), ev.style].find(x => m.topics.has(x)) || null);
  const theme = m.subjects?.length > 0 ? subjectOf(ev, m.subjects) : null;            // a subject they follow
  if (m.hidden.has(ev.venue) || (m.never.has(ev.style) && !star && !topic && !theme) || m.out(ev))
    return { score: -99, reason: null };

  const loved = m.love.has(ev.style), fav = m.favs.has(ev.venue);
  const genre = genreFamily(ev.artist?.genre);
  const prior = genre ? sumCapped([...m.love].map(s => PRIOR[s]?.[genre] || 0), 3) : 0;

  const venueW  = weight(m, "venue", ev.venue);
  const styleW  = weight(m, "style", ev.style);
  const genreW  = genre ? weight(m, "genre", genre) : 0;
  const whoW    = who.map(n => [n, weight(m, "artist", n)]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const artistW = sumCapped(whoW.map(x => x[1]), STRENGTH.artist);
  const ws      = words(ev.title).map(w => [w, weight(m, "word", w)]);
  const wordW   = sumCapped(ws.map(x => x[1]), 4);
  const tagW    = sumCapped((ev.tags || []).map(t => weight(m, "tag", t)), 2);

  let s = (loved ? 4 : -2) + (fav ? 6 : 0) + (star ? 7 : 0) + (topic || theme ? 5 : 0) + prior + venueW + styleW + genreW + artistW + wordW + tagW;
  s += (ev.image ? 0.3 : 0) + (ev.artist?.preview || (ev.sound && ev.sound.kind !== "vibe") ? 0.2 : 0);
  // Fear of missing out: one night only beats something that runs all month.
  s += series === 1 ? 0.6 : -Math.min(1.5, series * 0.15);
  if ((ev.tags || []).includes("Sold Out")) s -= 4;
  if (m.dear && ev.price_min >= m.dear * 0.9) s -= 2.5;   // they said that is too much
  if (m.been.has(seriesKey(ev))) s -= 20;                // seen that play already

  const topWord = ws.sort((a, b) => b[1] - a[1])[0];
  const reason =
    star                ? ["follow", star] :
    artistW > 1         ? ["artist", whoW[0][0]] :
    theme               ? ["subject", theme.name] :
    topic               ? ["topic", topic] :
    fav                 ? ["fav", ev.venue] :
    topWord?.[1] > 1    ? ["word", topWord[0]] :
    venueW > 1          ? ["venue", ev.venue] :
    genreW > 1 || prior >= 1 ? ["genre", genre] :
    loved || styleW > 0 ? ["style", ev.style] : null;
  return { score: s, reason };
}

/** Best `cap` picks, without letting one venue or style take over the list. */
export function pickTop(events, scores, cap) {
  const pool = events.filter(e => scores.get(e.id).score > PICK);
  const out = [], nStyle = {}, nVenue = {}, seen = new Set();
  while (out.length < cap && pool.length) {
    let bi = -1, bs = -Infinity;
    pool.forEach((e, i) => {
      const s = scores.get(e.id).score - 0.9 * (nStyle[e.style] || 0) - 2 * (nVenue[e.venue] || 0);
      if (s > bs) { bs = s; bi = i; }
    });
    const [e] = pool.splice(bi, 1);
    const k = seriesKey(e);
    if (seen.has(k)) continue;
    seen.add(k); out.push(e);
    nStyle[e.style] = (nStyle[e.style] || 0) + 1;
    if (e.venue) nVenue[e.venue] = (nVenue[e.venue] || 0) + 1;
  }
  return out;
}

/** The coming two weeks, their taste only: [{ day, list, more, dates }]. A few a day, more at the weekend, saved nights always.
 *  A show with many dates comes once: on a night they saved, else the first. `dates`: id → how many other dates it has. */
export const AHEAD = 14;
export function ahead(nights, scores, now, saved = {}, styles = null) {
  const days = Array.from({ length: AHEAD }, (_, i) => addDays(now, i)), runs = {}, used = new Set();
  const on = Object.fromEntries(days.map(d => [d, (nights[d] || []).filter(e => (!styles || styles.includes(e.style)) && !longGone(e, now) && (saved[e.id] || scores.get(e.id).score > PICK))]));
  for (const d of days) for (const e of on[d]) { const k = seriesKey(e); runs[k] = (runs[k] || 0) + 1; if (saved[e.id]) used.add(k); }
  return days.map(day => {
    const mine = on[day].filter(e => saved[e.id]), room = Math.max(0, (isWeekend(day) ? 5 : 3) - mine.length);
    const pool = on[day].filter(e => !saved[e.id] && !used.has(seriesKey(e))), all = pickTop(pool, scores, 99), picks = all.slice(0, room);
    for (const e of picks) used.add(seriesKey(e));
    const list = [...mine, ...picks].sort((a, b) => (sortTime(a) < sortTime(b) ? -1 : 1));
    return { day, list, more: all.length - picks.length, dates: new Map(list.map(e => [e.id, runs[seriesKey(e)] - 1])) };
  }).filter(d => d.list.length);
}

const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

/** One thing a day from outside your usual, so taste can grow. */
export function wildcard(events, scores, picks, m, seed) {
  const taken = new Set(picks.map(e => e.id)), styles = new Set(picks.map(e => e.style));
  const pool = events.filter(e => {
    const s = scores.get(e.id).score;
    return !taken.has(e.id) && e.image && s > -5 && s <= PICK && !m.love.has(e.style)
      && !styles.has(e.style) && e.style !== "mainstream" && e.style !== QUIET && !e.tags.includes("Sold Out");
  });
  const order = e => (["stage", "dance", "film", "talks", "books", "tours", "markets"].includes(e.style) ? 0 : 1e10) + hash(seed + e.id);
  return pool.sort((a, b) => order(a) - order(b))[0] || null;
}

/** Cards for the swipe deck: varied, and weighted to what we know least about. */
export function deck(events, m, signals, n = 20, seed = "", dealt = []) {
  const seenSeries = new Set([...Object.values(signals).filter(s => !PASSIVE.has(s.a)).map(s => s.series), ...dealt.map(seriesKey)]);
  const known = (k, key) => Math.min(1, Math.abs(m.sums[k][key] || 0) / 2);
  const uniq = new Map();
  for (const e of events) {
    const k = seriesKey(e);
    if (seenSeries.has(k) || uniq.has(k) || m.never.has(e.style) || m.hidden.has(e.venue) || e.mine) continue;
    const unsure = 2 - known("venue", e.venue) - known("style", e.style);
    const like = m.love.has(e.style) ? 1.2 : m.favs.has(e.venue) ? 1 : 1.2 * Math.tanh(m.sums.style[e.style] || 0);
    uniq.set(k, { e, s: unsure + like + (e.image ? 0.8 : 0) + (e.artist?.preview || (e.sound && e.sound.kind !== "vibe") ? 1 : 0) + (hash(seed + k) % 100) / 60 });
  }
  const pool = [...uniq.values()], out = [], nS = {}, nV = {};
  for (const e of dealt) { nS[e.style] = (nS[e.style] || 0) + 1; nV[e.venue] = (nV[e.venue] || 0) + 1; }
  while (out.length < n && pool.length) {
    let bi = 0, bs = -Infinity;
    pool.forEach((x, i) => {
      const s = x.s - 0.7 * (nS[x.e.style] || 0) - 1.2 * (nV[x.e.venue] || 0);
      if (s > bs) { bs = s; bi = i; }
    });
    const [{ e }] = pool.splice(bi, 1);
    nS[e.style] = (nS[e.style] || 0) + 1; nV[e.venue] = (nV[e.venue] || 0) + 1;
    out.push(e);
  }
  return out;
}

/** What it has learned, strongest first — shown in Mine so it can be corrected. */
export function learned(m, min = 0.4) {
  const out = [];
  for (const k of ["artist", "venue", "genre", "style", "tag"])
    for (const [key, v] of Object.entries(m.sums[k]))
      if (Math.abs(v) >= min) out.push({ kind: k, key, v });
  if (m.dear) out.push({ kind: "price", key: m.dear, v: -1 });
  return out.sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
}

/** Group by night, sorted by time. */
export function byNight(events) {
  const out = {};
  for (const e of events) (out[nightOf(e)] ||= []).push(e);
  for (const l of Object.values(out)) l.sort((a, b) => (sortTime(a) < sortTime(b) ? -1 : 1));
  return out;
}

/** The days worth opening first: { day: [ids] }, only what beats their own usual pick. Nearly every day has eight good ones, so a count of picks
 *  says nothing. The bar is the best fifth of all picks on those days, and clearly over the middle one: a flat taste has no such days. */
export function standouts(days, picksFor, scores) {
  const of = e => scores.get(e.id).score, on = days.map(d => picksFor(d).filter(e => !e.mine));
  const all = on.flat().map(of).sort((a, b) => a - b), at = p => all[Math.floor((all.length - 1) * p)];
  const bar = Math.max(at(0.8), at(0.5) + 0.5);
  return Object.fromEntries(days.map((d, i) => [d, on[i].filter(e => of(e) > bar).map(e => e.id)]));
}
