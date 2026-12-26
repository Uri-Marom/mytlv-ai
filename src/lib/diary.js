// Nights and places from someone's own tickets and bookings, to rate. They travel in a link
// (after the #, so no server sees them) and stay on the device.
import { answered } from "./taste.js";
import { nameKey } from "./link.js";
import { STYLES } from "./taste.js";

const str = (s, n = 160) => (typeof s === "string" && s.trim() ? s.trim().slice(0, n) : null);
const KINDS = ["eat", "bar", "wine", "cocktail", "beer", "cafe"];

/** Rows: [title, venue, date, style, people] or ["@", name, place id, date, kind, cuisine, vibe, price]. */
export function diaryOf(rows) {
  const out = [], seen = new Set();
  for (const r of Array.isArray(rows) ? rows.slice(0, 300) : []) {
    if (!Array.isArray(r)) continue;
    const day = d => (/^\d{4}-\d\d-\d\d$/.test(d || "") ? d : null);
    let x;
    if (r[0] === "@") {
      const name = str(r[1]); if (!name) continue;
      x = { id: str(r[2]) || `went-${nameKey(name)}`, place: true, name, date: day(r[3]), kind: KINDS.includes(r[4]) ? r[4] : "eat",
            cuisine: str(r[5], 30), vibe: (Array.isArray(r[6]) ? r[6] : []).filter(v => typeof v === "string"), price: +r[7] || null };
    } else {
      const title = str(r[0]); if (!title) continue;
      x = { id: `been-${nameKey(title)}`, title, venue: str(r[1]), date: day(r[2]), style: STYLES.includes(r[3]) ? r[3] : null, tags: [],
            people: (Array.isArray(r[4]) ? r[4] : []).filter(v => typeof v === "string") };
    }
    if (!seen.has(x.id)) { seen.add(x.id); out.push(x); }
  }
  return out;
}

/** Adds them to what is waiting to be rated; what was rated or dismissed does not come back. */
export function addDiary(p, list) {
  const have = new Set([...(p.diary || []).map(x => x.id), ...(p.notMe || [])]);
  const add = list.filter(x => !have.has(x.id) && !answered(p.signals[x.id]));
  // Places we do not list (another city, closed) still say what food they like.
  const known = { ...p.food.known, ...Object.fromEntries(add.filter(x => x.id.startsWith("went-")).map(x => [x.id, x])) };
  return { ...p, setup: true, diary: [...(p.diary || []), ...add], food: { ...p.food, known } };
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
export async function packDiary(rows) {
  const b = await pipe(new TextEncoder().encode(JSON.stringify(rows)), new CompressionStream("deflate-raw"));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function readDiary(code) {
  const b = Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const list = diaryOf(JSON.parse(new TextDecoder().decode(await pipe(b, new DecompressionStream("deflate-raw")))));
  if (!list.length) throw new Error("empty");
  return list;
}
