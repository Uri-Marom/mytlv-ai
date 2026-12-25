// POST /api/requests {name, link, again} — someone wants a place or page listed.
//
// Requests only land in `place_requests`; nothing reaches the public feed until
// a scraper is added for it. `again`: same device adding a link, not another vote.
//
// GET                 → every request          } owner only: Authorization:
// PATCH {id, status}  → decide on one, → same  } Bearer $REQUESTS_KEY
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

async function owner(req, res) {
  if (!isOwner(req)) return res.status(401).json({ error: "locked" });
  const sql = neon(process.env.DATABASE_URL);
  try {
    await ensureTable(sql);
    if (req.method === "PATCH") {
      const { id, status } = req.body || {};
      if (!Number.isInteger(id) || !STATUS.includes(status)) return res.status(400).json({ error: "bad request" });
      await sql`UPDATE place_requests SET status = ${status} WHERE id = ${id}`;
    }
    res.json({ requests: await sql`
      SELECT id, name, link, asks, status, note, created_at FROM place_requests
      ORDER BY asks DESC, id DESC LIMIT 500` });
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
