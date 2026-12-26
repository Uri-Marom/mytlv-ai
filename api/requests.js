// POST /api/requests {name, link, again} — someone wants a place or page listed.
//
// Requests only land in `place_requests`; nothing reaches the public feed until
// a scraper is added for it. `again`: same device adding a link, not another vote.
//
// GET                 → every request          } owner only: Authorization:
// PATCH {id, status}  → decide on one, → same  } Bearer $REQUESTS_KEY
// One night (the same, for a single event): POST {night: {title, venue, date, start, kind, link}} → `spotted`.
// PATCH {night: id, status: "yes"} publishes it to everyone; "no" or "open" takes it down again.
// The app's page for this is #/requests; `python3 wanted.py` does the same.
import { createHash, timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { cleanLink, nameFromLink, nameKey } from "../src/lib/link.js";

const PER_DAY = 50;   // new places a day, all visitors together: the endpoint is open

const STATUS = ["open", "yes", "added", "no"];

const sha = x => createHash("sha256").update(x).digest();
const isOwner = req => !!process.env.REQUESTS_KEY &&
  timingSafeEqual(sha(String(req.headers.authorization || "")), sha(`Bearer ${process.env.REQUESTS_KEY}`));

const ensureTable = sql => sql`
  CREATE TABLE IF NOT EXISTS place_requests (
    id         SERIAL PRIMARY KEY,
    key        TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    link       TEXT,
    asks       INT  NOT NULL DEFAULT 1,
    status     TEXT NOT NULL DEFAULT 'open',
    note       TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

const ensureNights = sql => sql`
  CREATE TABLE IF NOT EXISTS spotted (
    id         SERIAL PRIMARY KEY,
    key        TEXT NOT NULL UNIQUE,
    title      TEXT NOT NULL,
    venue      TEXT,
    date       DATE NOT NULL,
    start      TIME,
    kind       TEXT NOT NULL,
    link       TEXT,
    asks       INT  NOT NULL DEFAULT 1,
    status     TEXT NOT NULL DEFAULT 'open',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

// What it is → how the pipeline files it (styleOf in _shape.js reads these).
const FILED = { music: ["music", "live"], party: ["music", "dj-set"], stage: ["cultural", "theater"], film: ["cultural", "film"],
                talk: ["cultural", "talk"], out: ["market", "fair"] };

/** What someone typed about one night → a clean row, or the field that is wrong. */
export function cleanNight(n, today = new Date().toISOString().slice(0, 10)) {
  const link = cleanLink(n?.link), title = String(n?.title || "").replace(/\s+/g, " ").trim().slice(0, 120), date = String(n?.date || "");
  if (link === null) return { error: "link" };
  if (!nameKey(title)) return { error: "name" };
  const day = /^\d{4}-\d\d-\d\d$/.test(date) ? new Date(`${date}T00:00:00Z`) : null, ahead = day ? (day - new Date(`${today}T00:00:00Z`)) / 864e5 : NaN;
  if (!(ahead >= -1 && ahead <= 365) || day.toISOString().slice(0, 10) !== date) return { error: "date" };
  return { title, date, link: link || null, venue: String(n.venue || "").replace(/\s+/g, " ").trim().slice(0, 80) || null,
           start: /^([01]\d|2[0-3]):[0-5]\d$/.test(n.start) ? n.start : null, kind: FILED[n.kind] ? n.kind : "talk" };
}

async function spot(sql, body, res) {
  const n = cleanNight(body.night);
  if (n.error) return res.status(400).json(n);
  await ensureNights(sql);
  const key = `${n.date} ${nameKey(n.title)}`;
  const [{ c }] = await sql`SELECT COUNT(*)::int AS c FROM spotted WHERE created_at > NOW() - INTERVAL '1 day' AND key <> ${key}`;
  if (c >= PER_DAY) return res.status(429).json({ error: "too many" });
  await sql`
    INSERT INTO spotted (key, title, venue, date, start, kind, link)
    VALUES (${key}, ${n.title}, ${n.venue}, ${n.date}, ${n.start}, ${n.kind}, ${n.link})
    ON CONFLICT (key) DO UPDATE SET asks = spotted.asks + 1, link = COALESCE(spotted.link, EXCLUDED.link),
      venue = COALESCE(spotted.venue, EXCLUDED.venue), start = COALESCE(spotted.start, EXCLUDED.start)`;
  res.status(201).json({ title: n.title });
}

/** The owner decided on one night: publish it as an event, or take it down. */
async function decide(sql, id, status) {
  const [n] = await sql`UPDATE spotted SET status = ${status} WHERE id = ${id} RETURNING title, venue, date::text AS date, start::text AS start, kind, link`;
  if (!n) return;
  if (status !== "yes") return sql`UPDATE events SET is_published = FALSE WHERE source = 'spotted' AND source_id = ${String(id)}`;
  const [category, subcategory] = FILED[n.kind] || FILED.talk;
  await sql`
    INSERT INTO events (source, source_id, title, category, subcategory, venue_name, event_date, start_time, source_url, tags, is_published)
    VALUES ('spotted', ${String(id)}, ${n.title}, ${category}, ${subcategory}, ${n.venue}, ${n.date}, ${n.start}, ${n.link}, '{}', TRUE)
    ON CONFLICT (source, source_id) DO UPDATE SET is_published = TRUE, updated_at = NOW()`;
}

async function owner(req, res) {
  if (!isOwner(req)) return res.status(401).json({ error: "locked" });
  const sql = neon(process.env.DATABASE_URL);
  try {
    await ensureTable(sql);
    await ensureNights(sql);
    if (req.method === "PATCH" && req.body?.night !== undefined) {
      const { night, status } = req.body;
      if (!Number.isInteger(night) || !["open", "yes", "no"].includes(status)) return res.status(400).json({ error: "bad request" });
      await decide(sql, night, status);
    } else if (req.method === "PATCH") {
      const { id, status } = req.body || {};
      if (!Number.isInteger(id) || !STATUS.includes(status)) return res.status(400).json({ error: "bad request" });
      await sql`UPDATE place_requests SET status = ${status} WHERE id = ${id}`;
    }
    res.json({ requests: await sql`
      SELECT id, name, link, asks, status, note, created_at FROM place_requests
      ORDER BY asks DESC, id DESC LIMIT 500`, nights: await sql`
      SELECT id, title, venue, date::text AS date, to_char(start, 'HH24:MI') AS start, kind, link, asks, status FROM spotted
      WHERE date >= CURRENT_DATE - 1 ORDER BY date, start LIMIT 300` });
  } catch (e) {
    console.error("requests:", e);
    res.status(500).json({ error: "Could not load" });
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET" || req.method === "PATCH") return owner(req, res);
  if (req.method !== "POST") return res.status(405).json({ error: "method not allowed" });
  let body;
  try { body = req.body || {}; } catch { return res.status(400).json({ error: "bad request" }); }

  if (body.night) {
    try { return await spot(neon(process.env.DATABASE_URL), body, res); }
    catch (e) { console.error("spotted:", e); return res.status(500).json({ error: "Could not save" }); }
  }
  const link = cleanLink(body.link);
  if (link === null) return res.status(400).json({ error: "link" });
  const name = (String(body.name || "").trim() || nameFromLink(link)).slice(0, 80);
  const key = nameKey(name);
  if (!key) return res.status(400).json({ error: "name" });

  const sql = neon(process.env.DATABASE_URL);
  try {
    await ensureTable(sql);
    const [{ n }] = await sql`
      SELECT COUNT(*)::int AS n FROM place_requests
      WHERE created_at > NOW() - INTERVAL '1 day' AND key <> ${key}`;
    if (n >= PER_DAY) return res.status(429).json({ error: "too many" });
    await sql`
      INSERT INTO place_requests (key, name, link) VALUES (${key}, ${name}, ${link || null})
      ON CONFLICT (key) DO UPDATE
        SET asks = place_requests.asks + ${body.again ? 0 : 1}, link = COALESCE(place_requests.link, EXCLUDED.link)`;
    res.status(201).json({ name, link });
  } catch (e) {
    console.error("requests:", e);
    res.status(500).json({ error: "Could not save" });
  }
}
