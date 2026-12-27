// Group polls: "where are we going?". Whoever has the link can see, add options and vote; there are no accounts.
//
// GET  ?id=<poll>     → the poll (X-Voter: this device's secret, to mark which votes are its own)
// POST {do, id, key, name, …} → the poll after the change
//   new {title, options, night, time} · when {night, time} (one evening, or null for any; whoever opened the poll) · add {option} · vote {option: id, v: 1|0|-1} · cut {option, on} (whoever added it, or whoever opened the poll;
//   anyone brings back) · final {on} · choose {option | null} (whoever opened the poll)
// GET  ?page=<poll>   → /p/<poll>: a page for the preview in WhatsApp, which then opens the app
//
// `key` never leaves the server again: voters are shown by a number and the name they gave.
// A poll nobody has touched for 90 days is deleted, votes and names included.
import { createHash, randomInt } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { POLL_ID, cleanOption, cleanWhen, finalists, fits, optionKey } from "../src/lib/poll.js";

const LIMIT = { polls: 100, options: 40, voters: 60 };      // polls: a day, everyone together
const AZ = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const newId = () => Array.from({ length: 12 }, () => AZ[randomInt(AZ.length)]).join("");
const sha = x => createHash("sha256").update(x).digest("hex");
const line = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const bad = (status, error) => ({ status, body: { error } });

async function ensure(sql) {
  await sql`CREATE TABLE IF NOT EXISTS polls (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL, final BOOLEAN NOT NULL DEFAULT FALSE, chosen INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), touched_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`ALTER TABLE polls ADD COLUMN IF NOT EXISTS night TEXT, ADD COLUMN IF NOT EXISTS time TEXT`;
  await sql`CREATE TABLE IF NOT EXISTS poll_voters (
    id SERIAL PRIMARY KEY, poll TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE, secret TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (poll, secret))`;
  await sql`CREATE TABLE IF NOT EXISTS poll_options (
    id SERIAL PRIMARY KEY, poll TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE, key TEXT NOT NULL, data JSONB NOT NULL,
    by_voter INT NOT NULL REFERENCES poll_voters(id) ON DELETE CASCADE, cut BOOLEAN NOT NULL DEFAULT FALSE, UNIQUE (poll, key))`;
  await sql`CREATE TABLE IF NOT EXISTS poll_votes (
    option INT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE, voter INT NOT NULL REFERENCES poll_voters(id) ON DELETE CASCADE,
    v SMALLINT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (option, voter))`;
}

/** The poll as this device may see it, or null. */
async function view(sql, id, secret) {
  const [[p], voters, options, votes] = await Promise.all([
    sql`SELECT id, title, owner, final, chosen, night, time FROM polls WHERE id = ${id}`,
    sql`SELECT id, name, secret FROM poll_voters WHERE poll = ${id} ORDER BY id`,
    sql`SELECT id, data, by_voter, cut FROM poll_options WHERE poll = ${id} ORDER BY id`,
    sql`SELECT v.option, v.voter, v.v FROM poll_votes v JOIN poll_options o ON o.id = v.option WHERE o.poll = ${id} ORDER BY v.at`,
  ]);
  if (!p) return null;
  // Another evening than the poll's: out while that lasts, and back by itself if the evening changes.
  const by = new Map(options.map(o => [o.id, { id: o.id, ev: o.data, by: o.by_voter, cut: o.cut || !fits(o.data, p.night), yes: [], no: [] }]));
  for (const x of votes) by.get(x.option)?.[x.v > 0 ? "yes" : "no"].push(x.voter);
  return { id: p.id, title: p.title, night: p.night, time: p.time, final: p.final, chosen: p.chosen, owner: !!secret && p.owner === secret,
    me: voters.find(x => x.secret === secret)?.id ?? null, voters: voters.map(({ id, name }) => ({ id, name })), options: [...by.values()] };
}

/** Pictures come from our own listings only: anything else would let one member see who opens the poll. */
async function checked(sql, raw) {
  const o = cleanOption(raw);
  if (o.error) return o;
  const own = o.image && /^\d{1,9}$/.test(o.ref || "") ? await sql`SELECT image_url FROM events WHERE id = ${+o.ref}`.catch(() => []) : [];
  return { ...o, image: own[0]?.image_url?.startsWith("https://") ? own[0].image_url : null };
}

async function put(sql, poll, o, voter) {
  const [row] = await sql`INSERT INTO poll_options (poll, key, data, by_voter) VALUES (${poll}, ${optionKey(o)}, ${JSON.stringify(o)}::jsonb, ${voter})
    ON CONFLICT (poll, key) DO UPDATE SET cut = FALSE RETURNING id`;
  await vote(sql, row.id, voter, 1);        // whoever suggests it wants it
}
const vote = (sql, option, voter, v) => (v
  ? sql`INSERT INTO poll_votes (option, voter, v) VALUES (${option}, ${voter}, ${v}) ON CONFLICT (option, voter) DO UPDATE SET v = EXCLUDED.v, at = NOW()`
  : sql`DELETE FROM poll_votes WHERE option = ${option} AND voter = ${voter}`);

/** This device's number in the poll; a new name replaces the old one. */
async function join(sql, poll, secret, name) {
  const [had] = await sql`SELECT id, name FROM poll_voters WHERE poll = ${poll} AND secret = ${secret}`;
  if (had && (!name || name === had.name)) return had.id;
  if (!name) return null;
  const [r] = await sql`INSERT INTO poll_voters (poll, secret, name) SELECT ${poll}, ${secret}, ${name}
    WHERE ${!!had} OR (SELECT COUNT(*) FROM poll_voters WHERE poll = ${poll}) < ${LIMIT.voters}
    ON CONFLICT (poll, secret) DO UPDATE SET name = EXCLUDED.name RETURNING id`;
  return r?.id ?? -1;
}

/** One change → { status, body }. Apart from the handler so it can be tested on a real Postgres. */
export async function change(sql, b) {
  const key = String(b?.key || ""), name = line(b?.name, 30);
  if (!/^[\w-]{16,80}$/.test(key)) return bad(400, "bad request");
  const secret = sha(key), done = async (id, status = 200) => ({ status, body: await view(sql, id, secret) });

  if (b.do === "new") {
    if (!name) return bad(400, "who");
    const raw = Array.isArray(b.options) ? b.options.slice(0, LIMIT.options) : [], title = line(b.title, 80);
    if (!title || !raw.length) return bad(400, "name");
    await ensure(sql);
    const list = await Promise.all(raw.map(o => checked(sql, o))), wrong = list.find(o => o.error);
    if (wrong) return bad(400, wrong.error);
    const { night, time } = cleanWhen(b);
    if (list.some(o => !fits(o, night))) return bad(400, "night");
    await sql`DELETE FROM polls WHERE touched_at < NOW() - INTERVAL '90 days'`;
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM polls WHERE created_at > NOW() - INTERVAL '1 day'`;
    if (n >= LIMIT.polls) return bad(429, "too many");
    const id = newId();
    await sql`INSERT INTO polls (id, title, owner, night, time) VALUES (${id}, ${title}, ${secret}, ${night}, ${time})`;
    const me = await join(sql, id, secret, name);
    for (const o of list) await put(sql, id, o, me);
    return done(id, 201);
  }

  const id = String(b.id || "");
  const [p] = POLL_ID.test(id) ? await sql`SELECT owner, night FROM polls WHERE id = ${id}` : [];
  if (!p) return bad(404, "gone");
  const owner = p.owner === secret, opt = Number.isInteger(b.option) ? (await sql`SELECT id, by_voter, data FROM poll_options WHERE poll = ${id} AND id = ${b.option}`)[0] : null;

  if (b.do === "vote" || b.do === "add" || b.do === "cut") {
    if (b.do !== "add" && !opt) return bad(404, "option");
    if (b.do === "vote" && ![1, 0, -1].includes(b.v)) return bad(400, "bad request");
    const o = b.do === "add" ? await checked(sql, b.option) : null;
    if (o?.error) return bad(400, o.error);
    if ((o && !fits(o, p.night)) || (b.do === "cut" && !b.on && !fits(opt.data, p.night))) return bad(400, "night");
    const me = await join(sql, id, secret, name);
    if (me == null) return bad(400, "who");
    if (me < 0) return bad(429, "too many");
    if (o) {
      const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM poll_options WHERE poll = ${id} AND key <> ${optionKey(o)}`;
      if (n >= LIMIT.options) return bad(429, "too many");
      await put(sql, id, o, me);
    } else if (b.do === "vote") await vote(sql, opt.id, me, b.v);
    else {
      if (b.on && !owner && opt.by_voter !== me) return bad(403, "not yours");
      await sql`UPDATE poll_options SET cut = ${!!b.on} WHERE id = ${opt.id}`;
      if (b.on) await sql`UPDATE polls SET chosen = NULL WHERE id = ${id} AND chosen = ${opt.id}`;
    }
  } else if (b.do === "when") {
    if (!owner) return bad(403, "not yours");
    const { night, time } = cleanWhen(b), off = (await sql`SELECT id, data FROM poll_options WHERE poll = ${id}`).filter(o => !fits(o.data, night)).map(o => o.id);
    await sql`UPDATE polls SET night = ${night}, time = ${time}, chosen = CASE WHEN chosen = ANY(${off}::int[]) THEN NULL ELSE chosen END WHERE id = ${id}`;
  } else if (b.do === "final" || b.do === "choose") {
    if (!owner) return bad(403, "not yours");
    if (b.do === "choose") {
      if (b.option != null && !opt) return bad(404, "option");
      await sql`UPDATE polls SET chosen = ${opt?.id ?? null} WHERE id = ${id}`;
    } else {
      if (b.on) { const keep = finalists((await view(sql, id, secret)).options); await sql`UPDATE poll_options SET cut = NOT (id = ANY(${keep}::int[])) WHERE poll = ${id}`; }
      else await sql`UPDATE poll_options SET cut = FALSE WHERE poll = ${id}`;
      await sql`UPDATE polls SET final = ${!!b.on}, chosen = NULL WHERE id = ${id}`;
    }
  } else return bad(400, "bad request");
  await sql`UPDATE polls SET touched_at = NOW() WHERE id = ${id}`;
  return done(id);
}

export const look = async (sql, id, key) => (POLL_ID.test(id) ? view(sql, id, key ? sha(String(key)) : null) : null);

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** What a chat app shows for the link. People go straight on to the app. */
export function page(poll, id, origin) {
  const live = poll?.options.filter(o => !o.cut) || [], he = /[א-ת]/.test(poll?.title || ""), names = live.slice(0, 4).map(o => o.ev.title).join(" · ") + (live.length > 4 ? " …" : "");
  const title = poll ? poll.title : "FOMO Tel Aviv", about = poll ? `${he ? "מצביעים + או −, ואפשר להציע עוד" : "Vote + or −, or add your own"}: ${names}` : "Everything on in Tel Aviv";
  const to = POLL_ID.test(id) ? `/#/poll/${id}` : "/", img = live.find(o => o.ev.image)?.ev.image || `${origin}/icon-512.png`;
  return `<!DOCTYPE html><html lang="${he ? "he" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title><meta property="og:type" content="website"><meta property="og:site_name" content="FOMO"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}"><meta property="og:image" content="${esc(img)}">
<meta http-equiv="refresh" content="1;url=${to}"><script>location.replace(${JSON.stringify(to)})</script></head><body><a href="${to}">${esc(title)}</a></body></html>`;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const { id = "", page: sheet } = req.query || {};
  try {
    const sql = neon(process.env.DATABASE_URL);
    if (req.method === "POST") { const r = await change(sql, req.body); return res.status(r.status).json(r.body); }
    if (req.method !== "GET") return res.status(405).json({ error: "method not allowed" });
    if (sheet !== undefined) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(page(await look(sql, String(sheet)).catch(() => null), String(sheet), `https://${req.headers.host}`));
    }
    const p = await look(sql, String(id), req.headers["x-voter"]);
    return p ? res.json(p) : res.status(404).json({ error: "gone" });
  } catch (e) {
    if (e?.code === "42P01") return res.status(404).json({ error: "gone" });      // no poll was ever made
    console.error("polls:", e);
    res.status(500).json({ error: "Could not save" });
  }
}
