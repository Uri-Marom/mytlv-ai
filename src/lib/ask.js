// What someone typed → which days, and which places or things. "מה יש בתדר או ברדיקל ביום שבת". Pure, tested.
import { addDays, dow, nightOf, sortTime, weekendOf } from "./dates.js";
import { peopleOf } from "./people.js";
import { styleName, topicNames } from "./i18n.js";

/** One spelling for the quotes inside ג׳אז and ת״א. */
export const plain = s => String(s || "").toLowerCase().replace(/[׳’‘`]/g, "'").replace(/[״“”]/g, '"');

/** [event, what it is, everything written about it, names of its place] */
export const indexOf = events => events.map(e => {
  const names = plain([e.venue, e.aka, e.also].filter(Boolean).join(" | "));
  const short = plain([e.title, ...peopleOf(e), e.venue, e.aka, e.also, e.hood, e.artist?.genre, ...(e.tags || []), styleName(e.style, "en"), styleName(e.style, "he"), ...(e.topics || []).flatMap(topicNames)].join(" "));
  return [e, short, `${short} ${plain(e.description)}`, names];
});

const WEEK = [["sunday", "ראשון"], ["monday", "שני"], ["tuesday", "שלישי"], ["wednesday", "רביעי"], ["thursday", "חמישי"], ["friday", "שישי"], ["saturday", "שבת"]];
const NEAR = { today: 0, tonight: 0, "היום": 0, "הערב": 0, "הלילה": 0, tomorrow: 1, "מחר": 1, "מחרתיים": 2 };
const SOON = /^(next|this|coming|הבא|הבאה|הקרוב|הקרובה|הזה|הזאת)$/, YOM = /^[בו]?יום$/;

/** The day words starting at w[i] → [days, how many words], or null. */
function dayAt(w, i, now) {
  const x = w[i], y = w[i + 1] || "";
  if (/^(on|this|next)$/.test(x) && y) { const d = dayAt(w, i + 1, now); return d && [d[0], d[1] + 1]; }
  if (x === "the" && y === "weekend") return [weekendOf(now), 2];
  if (Object.hasOwn(NEAR, x)) return [[addDays(now, NEAR[x])], 1];
  if (/^(weekend|ב?סופ"ש|ב?סופש)$/.test(x)) return [weekendOf(now), 1];
  if (/^ב?סוף$/.test(x) && /^ה?שבוע$/.test(y)) return [weekendOf(now), 2];
  const at = /^(?:ב-?|ב־)?(\d{1,2})[./](\d{1,2})$/.exec(x);
  if (at) {
    for (const year of [+now.slice(0, 4), +now.slice(0, 4) + 1]) {
      const iso = `${year}-${at[2].padStart(2, "0")}-${at[1].padStart(2, "0")}`, d = new Date(`${iso}T12:00:00Z`);
      if (!isNaN(d) && d.toISOString().slice(0, 10) === iso && iso >= now) return [[iso], 1];
    }
    return null;
  }
  const yom = YOM.test(x), z = yom ? y : x, bare = z.replace(/^[בו](?=.{3})/, "");
  // "שני" is also a name and "ראשון" a city: Sunday to Wednesday need "יום" or "ב" in front.
  const n = WEEK.findIndex(([en, he], k) => z === en || (k > 0 && z === en.slice(0, 3)) || ((yom || bare !== z || k > 3) && bare === he));
  if (n < 0 || (n === 0 && w[i + (yom ? 2 : 1)] === "לציון")) return null;
  const used = yom ? 2 : 1;
  return [[addDays(now, (n - dow(now) + 7) % 7)], used + (SOON.test(w[i + used] || "") ? 1 : 0)];
}

const LEAD = /^(?:(?:מה יש|מה קורה|מה עושים|מה|what's on|whats on|what is on|what's|anything|something)(?=\s|$)\s*)/;
const IN = /^(?:at|in|on|the)\s+/;
const holds = (index, w) => index.some(x => x[1].includes(w));
/** "ברדיקל" → "רדיקל", but "בארבי" stays. */
function bare(word, index) {
  if (!/^[א-ת]{4,}/.test(word) || isPlace(index, word)) return word;
  const cut = [/^[ובהלמ]/, /^ו[בהלמ]/].map(re => word.replace(re, "")).filter(s => s !== word && s.length > 2);
  return cut.find(s => isPlace(index, s)) || (holds(index, word) ? word : cut.find(s => holds(index, s)) || word);
}
/** At the start of a word, with or without ב/ה/ל in front: "תדר" is in "בתדר", not in "קתדרלה". */
const starts = w => { const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])[ובהלמש]{0,2}${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u"); return s => s.includes(w) && re.test(s); };
const isPlace = (index, w) => { if (w.length < 3) return false; const at = starts(w); return index.some(x => at(x[3])); };

/** → { days: [iso] | null, alts: [what to look for, any of them], rest: the text without its day words } */
export function readAsk(q, index, now) {
  const raw = plain(q).trim().replace(/\s+/g, " "), as = { days: null, alts: raw ? [raw] : [], rest: q.trim() };
  if (!raw) return as;
  const w = raw.replace(/[?!]/g, "").replace(/\s*[,|]\s*|\s+\/\s+/g, /[א-ת]/.test(raw) ? " או " : " or ").split(" ").filter(Boolean), left = [], days = new Set();
  for (let i = 0; i < w.length;) {
    const d = dayAt(w, i, now);
    if (d) { d[0].forEach(x => days.add(x)); i += d[1]; } else left.push(w[i++]);
  }
  // "קבלת שבת" and "Now or never" are names of things, when something here is called that.
  if (left.length && holds(index, raw)) return as;
  const text = left.join(" ").replace(LEAD, ""), trim = s => s.trim().replace(IN, "");
  let alts = ` ${text} `.split(/\s(?:או|or)(?=\s)/).map(trim).filter(Boolean).map(a => { const [first, ...more] = a.split(" "); return [bare(first, index), ...more].join(" "); });
  // "תדר רדיקל" or "בתדר וברדיקל": two places next to each other are two places.
  const each = alts.length === 1 ? alts[0].split(" ").map(x => bare(x, index)).filter(x => x !== "and") : [];
  if (each.length > 1 && each.every(x => isPlace(index, x)) && !index.some(x => each.every(y => x[1].includes(y)))) alts = each;
  return { days: days.size ? [...days].sort() : null, alts: [...new Set(alts)], rest: left.join(" ").replace(/^(?:או|or) | (?:או|or)$/g, "") };
}

/** Best first. `named`: events of a person they typed. */
export function findEvents(text, index, named = new Set()) {
  const phrase = plain(text).trim(), terms = phrase.split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const rank = ([e, short, all]) => (named.has(e) ? 0 : short.includes(phrase) ? 1 : all.includes(phrase) ? 2
    : terms.every(w => short.includes(w)) ? 3 : terms.every(w => all.includes(w)) ? 4 : 9);
  const r = index.map(x => [x[0], rank(x)]).filter(x => x[1] < 9);
  // "שיר" and "ראובן" far apart in a long blurb is not what someone typing a name is after.
  const close = r.some(x => x[1] < 3) && terms.length > 1 ? r.filter(x => x[1] < 4) : r;
  return close.map((x, i) => [x[0], x[1], i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
}

const byTime = (a, b) => { const x = nightOf(a) + sortTime(a), y = nightOf(b) + sortTime(b); return x < y ? -1 : x > y ? 1 : 0; };
/** Everything asked for: by time once there is a day or a choice, else best first.
 *  `none`: what has nothing on those days, each with its next few nights. */
export function answer(ask, index, named) {
  const { days, alts } = ask, on = e => !days || days.includes(nightOf(e));
  if (!alts.length) return { hits: days ? index.map(x => x[0]).filter(on).sort(byTime) : [], none: [] };
  if (!days && alts.length === 1) return { hits: findEvents(alts[0], index, named), none: [] };
  const hits = new Set(), none = [];
  for (const a of alts) {
    const at = starts(a);
    // Naming a place means what is on there, not every blurb with the word in it.
    const all = findEvents(a, isPlace(index, a) ? index.filter(x => at(x[1])).map(x => [x[0], x[1], x[1]]) : index, alts.length === 1 ? named : undefined), here = all.filter(on);
    here.forEach(e => hits.add(e));
    if (!here.length) none.push({ what: a, next: days ? all.filter(e => nightOf(e) > days[0]).sort(byTime).slice(0, 3) : [] });
  }
  return { hits: [...hits].sort(byTime), none };
}
