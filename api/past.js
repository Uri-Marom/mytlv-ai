// GET /api/past?q=words   past listings that match, newest first
// GET /api/past?ids=1,2   particular ones (saved nights that have been)
//
// For "nights you've been to": rating them teaches the taste model. Ratings stay on the device.
import { neon } from "@neondatabase/serverless";
import { shape } from "./_shape.js";

const like = w => `%${w.replace(/[\\%_]/g, "\\$&")}%`;

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const q = String(req.query.q || "").trim().slice(0, 80);
  const ids = String(req.query.ids || "").split(",").filter(x => /^\d{1,9}$/.test(x)).slice(0, 200).map(Number);
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6).map(like);
  if (!words.length && !ids.length) return res.status(400).json({ error: "q or ids" });
  const sql = neon(process.env.DATABASE_URL);
  try {
    const rows = await sql`
      SELECT * FROM (
        SELECT DISTINCT ON (k)
               CASE WHEN ${ids.length > 0} THEN e.id::text ELSE lower(e.title) || coalesce(e.venue_name, '') END AS k,
               e.id, e.source, e.title, e.description, e.category, e.subcategory, e.venue_name, e.neighborhood,
               e.event_date::text AS event_date, e.start_time::text AS start_time, e.end_time::text AS end_time,
               e.price_min, e.price_max, e.image_url, e.ticket_url, e.source_url, e.tags, e.created_at, p.names
        FROM events e LEFT JOIN people p ON p.key = e.title
        WHERE e.event_date < (NOW() AT TIME ZONE 'Asia/Jerusalem')::date
          AND CASE WHEN ${ids.length > 0} THEN e.id = ANY(${ids}::int[])
                   ELSE e.duplicate_of IS NULL AND concat_ws(' ', e.title, e.venue_name, e.description, p.names::text) ILIKE ALL(${words}::text[]) END
        ORDER BY k, e.event_date DESC) x
      ORDER BY event_date DESC LIMIT 200`;
    res.setHeader("Cache-Control", "s-maxage=600");
    res.json({ events: rows.slice(0, ids.length ? 200 : 60).map(e => shape(e, null, e.names)) });
  } catch (e) {
    console.error("past:", e);
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: "Could not search" });
  }
}
