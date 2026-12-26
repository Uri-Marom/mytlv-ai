// GET /api/around — food and drink, openings and goodbyes, exhibitions (written by around.py).
import { neon } from "@neondatabase/serverless";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const sql = neon(process.env.DATABASE_URL);
  try {
    const [rows, nights] = await Promise.all([
      sql`SELECT kind, data, at FROM around`,
      // Food nights that arrive with the ordinary listings.
      sql`SELECT id, title, venue_name, event_date::text AS date, left(start_time::text, 5) AS start, source_url FROM events
          WHERE event_date BETWEEN (NOW() AT TIME ZONE 'Asia/Jerusalem')::date AND (NOW() AT TIME ZONE 'Asia/Jerusalem')::date + 31
            AND duplicate_of IS NULL AND is_published IS NOT FALSE
            AND ((category = 'market' AND subcategory = 'food') OR title ~* 'טעימות|wine tasting|קולינר|culinary|supper club|food festival')`,
    ]);
    const of = k => rows.filter(r => r.kind === k).map(r => r.data);
    res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
    res.json({ places: of("place"), groups: of("group"), moves: of("move"), shows: of("show"), updated: rows.reduce((a, r) => (r.at > a ? r.at : a), null),
      nights: [...of("night"), ...nights.map(e => ({ id: `e-${e.id}`, event: e.id, type: /טעימ|tasting/i.test(e.title) ? "tasting" : "food", title: e.title, place: e.venue_name, date: e.date, start: e.start, src: e.source_url }))] });
  } catch (e) {
    console.error("around:", e);
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: "Could not load" });
  }
}
