// GET /api/events — every upcoming event in the city, shaped for the app.
//
// Duplicates (the same night from several sources / promoters) are marked with
// duplicate_of by dedupe.py at the end of every refresh and skipped here.
import { neon } from "@neondatabase/serverless";
import { shape } from "./_shape.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const sql = neon(process.env.DATABASE_URL);
  try {
    const [rows, runs, sounds, people] = await Promise.all([
      sql`
        SELECT id, source, title, description, category, subcategory,
               venue_name, neighborhood,
               event_date::text AS event_date,
               start_time::text AS start_time, end_time::text AS end_time,
               price_min, price_max, image_url, ticket_url, source_url,
               -- What the shop says wins over what the listing said (soldout.py).
               CASE WHEN sold_out THEN array_append(array_remove(tags, 'Sold Out'), 'Sold Out')
                    WHEN sold_out = false THEN array_remove(tags, 'Sold Out') ELSE tags END AS tags,
               first_seen AS created_at
        FROM (
          -- When it went on sale, as far as we know. Null for the backlog of a source we had only
          -- just started reading, and for everything from before daily refreshes were reliable.
          SELECT e.*, CASE WHEN LEAST(e.created_at, d.seen) > GREATEST(f.seen + INTERVAL '20 hours', TIMESTAMPTZ '2026-12-26 03:00Z')
                           THEN LEAST(e.created_at, d.seen) END AS first_seen
          FROM events e
          JOIN (SELECT source, MIN(created_at) AS seen FROM events GROUP BY source) f ON f.source = e.source
          LEFT JOIN (SELECT duplicate_of, MIN(created_at) AS seen FROM events WHERE duplicate_of IS NOT NULL GROUP BY duplicate_of) d ON d.duplicate_of = e.id
        ) events
        WHERE is_published AND duplicate_of IS NULL
          AND event_date >= (NOW() AT TIME ZONE 'Asia/Jerusalem')::date - 1
        ORDER BY event_date, start_time`,
      sql`SELECT finished_at FROM refresh_runs
          WHERE status = 'done' AND events_upserted > 0
          ORDER BY id DESC LIMIT 1`,
      // Nice to have: the list must load even if this fails.
      sql`SELECT key, sound FROM sounds WHERE sound IS NOT NULL AND key NOT LIKE 'q:%'`.catch(() => []),
      sql`SELECT p.key, p.names FROM people p WHERE jsonb_array_length(p.names) > 0
          AND EXISTS (SELECT 1 FROM events e WHERE e.title = p.key AND e.event_date >= CURRENT_DATE - 1)`.catch(() => []),
    ]);
    const sound = new Map(sounds.map(s => [s.key, s.sound])), who = new Map(people.map(p => [p.key, p.names]));
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=3600");
    res.json({ events: rows.map(e => shape(e, sound.get(e.title), who.get(e.title))), updated: runs[0]?.finished_at || null });
  } catch (e) {
    console.error("events:", e);
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: "Could not load events" });
  }
}
