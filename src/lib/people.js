// Who takes part: names from people.py plus the act, and matching a name
// however it is spelled ("שיר ראובן", "Shir Reuven").
import { nameKey } from "./link.js";

const HE = { ג: "g", ד: "d", ז: "z", ט: "t", כ: "k", ך: "k", ל: "l", מ: "m", ם: "m", נ: "n", ן: "n", ס: "s", ק: "k", ר: "r", ש: "s", ת: "t", פ: "p", ף: "p", צ: "s", ץ: "s" };
const LATIN = [[/tch|sch|sh|tz|ts/g, "s"], [/ch|kh|ck/g, "k"], [/ph|f/g, "p"], [/[cq]/g, "k"], [/j/g, "g"], [/x/g, "ks"]];

/** The consonants that survive transliteration, word by word (as enrich.py does). */
export const bones = name => (name || "").toLowerCase().split(/[\s-]+/).map(w => {
  if (/[א-ת]/.test(w)) return [...w].map(c => HE[c] || "").join("");
  return LATIN.reduce((s, [a, b]) => s.replace(a, b), w).replace(/[^gdztklmnsrp]/g, "").replace(/(.)\1+/g, "$1");
}).filter(Boolean).join(" ");

const hebrew = s => /[א-ת]/.test(s);
export const samePerson = (a, b) => nameKey(a) === nameKey(b)
  || (hebrew(a) !== hebrew(b) && a.trim().split(/\s+/).length === b.trim().split(/\s+/).length && bones(a).length >= 4 && bones(a) === bones(b));

const memo = new WeakMap();
/** Everyone in an event, the act first. */
export function peopleOf(ev) {
  if (memo.has(ev)) return memo.get(ev);
  const names = ev.people || [], act = ev.artist?.name;
  const twin = act && names.find(n => samePerson(n, act));
  const out = !act ? names : [act, ...names.filter(n => n !== twin)];
  memo.set(ev, out);
  return out;
}

/** Names that fit what was typed, best first: [{ name, events }]. */
export function findPeople(q, events, max = 3) {
  const k = nameKey(q), b = bones(q), many = q.trim().split(/\s+/).length > 1;
  if (k.length < 3) return [];
  const hits = new Map();
  for (const e of events) for (const n of peopleOf(e)) {
    const h = hits.get(n);
    if (h) { h.events.push(e); continue; }
    const nk = nameKey(n), fit = nk === k ? 3 : samePerson(n, q) ? 2.5 : nk.startsWith(k) ? 2
      : n.split(/\s+/).some(w => nameKey(w).startsWith(k)) ? 1 : many && b.length >= 5 && hebrew(q) !== hebrew(n) && bones(n).startsWith(b) ? 1 : 0;
    if (fit) hits.set(n, { name: n, fit, events: [e] });
  }
  const best = [...hits.values()].sort((x, y) => y.fit - x.fit || y.events.length - x.events.length);
  return best.filter(h => h.fit >= 2 || best[0].fit < 2).slice(0, max);
}
