import { neon } from "@neondatabase/serverless";

// Duplicates (the same night from several sources / promoters) are marked
// with duplicate_of by dedupe.py at the end of every refresh.

// ── Handler ──────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=60");

  const sql = neon(process.env.DATABASE_URL);

  const [rows, sourcesRaw] = await Promise.all([
    sql`
      SELECT
        id, source, title, description,
        category, subcategory, sta_category,
        venue_name, neighborhood,
        event_date::text AS event_date,
        start_time::text AS start_time,
        end_time::text   AS end_time,
        price_min, price_max,
        image_url, ticket_url, source_url,
        tags, categories
      FROM events
      WHERE is_published = true AND duplicate_of IS NULL
      ORDER BY event_date, start_time
    `,
    sql`SELECT DISTINCT source FROM events WHERE is_published = true ORDER BY source`,
  ]);

  const events = rows;
  const sources = sourcesRaw.map(r => r.source);

  res.json({ events, sources });
}
