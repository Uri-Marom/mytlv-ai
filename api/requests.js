// POST /api/requests {name, link} — someone wants a place or page listed.
//
// Requests only land in `place_requests`; nothing reaches the public feed until
// a scraper is added for it. Read and close them with `python wanted.py`.
import { neon } from "@neondatabase/serverless";
import { cleanLink, nameFromLink, nameKey } from "../src/lib/link.js";

const PER_DAY = 50;   // new places a day, all visitors together: the endpoint is open

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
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
    await sql`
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
    const [{ n }] = await sql`
      SELECT COUNT(*)::int AS n FROM place_requests
      WHERE created_at > NOW() - INTERVAL '1 day' AND key <> ${key}`;
    if (n >= PER_DAY) return res.status(429).json({ error: "too many" });
    await sql`
      INSERT INTO place_requests (key, name, link) VALUES (${key}, ${name}, ${link || null})
      ON CONFLICT (key) DO UPDATE
        SET asks = place_requests.asks + 1, link = COALESCE(place_requests.link, EXCLUDED.link)`;
    res.status(201).json({ name, link });
  } catch (e) {
    console.error("requests:", e);
    res.status(500).json({ error: "Could not save" });
  }
}
