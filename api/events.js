import { neon } from "@neondatabase/serverless";
import VENUES from "./_venues.js";   // generated from venues.py

// Duplicates (the same night from several sources / promoters) are marked
// with duplicate_of by dedupe.py at the end of every refresh.

// ── Style ────────────────────────────────────────────────────────────────────
// One user-facing "style" per event, from the venue's kind/vibes (venues.py)
// and the event's own category/tags. The app's taste filter works on these:
//   indie · underground · jazz · concerts · mainstream · bars · standup · stage · talks

const MAINSTREAM_TAGS  = ["Mainstream", "Hip Hop"];
const UNDERGROUND_TAGS = ["Techno", "House", "Disco", "Trance"];
const MUSIC_KINDS = new Set(["concert_hall", "live_bar", "jazz_club", "underground_club",
                             "mainstream_club", "bar_dj", "open_air"]);

export function styleOf(e, v) {
  const kind  = v?.kind;
  const vibes = new Set(v?.vibes || []);
  const tags  = new Set(e.tags || []);
  let cat = e.category, sub = e.subcategory;
  // STA files many gigs and club nights under the catch-all "general".
  if (cat === "cultural" && (sub === "general" || !sub) && MUSIC_KINDS.has(kind)) {
    cat = "music";
    sub = tags.has("Party") ? "dj-set" : "live";
  }

  if (cat === "standup" || tags.has("Stand Up") || kind === "comedy_club") return "standup";
  if (cat !== "music") {
    if (sub === "theater" || sub === "dance" || sub === "musical" || cat === "dance") return "stage";
    return "talks";                       // talks, film, exhibitions, general
  }
  if (sub === "jazz" || tags.has("Jazz") || kind === "jazz_club") return "jazz";
  if (kind === "arena") return "concerts";
  if (kind === "mainstream_club") return "mainstream";
  if (kind === "underground_club") return "underground";
  if (kind === "bar_dj") return sub === "live" ? "indie" : vibes.has("mainstream") ? "mainstream" : "bars";
  if (kind === "live_bar") return "indie";
  if (sub === "dj-set" || tags.has("Party")) {
    if (MAINSTREAM_TAGS.some(t => tags.has(t)) || vibes.has("mainstream")) return "mainstream";
    if (UNDERGROUND_TAGS.some(t => tags.has(t)) || vibes.has("electronic")) return "underground";
    // go-out is a promoter marketplace for mainstream nights; elsewhere a
    // "party" at a culture space / gallery is usually the alternative kind.
    return e.source === "goout" ? "mainstream" : "underground";
  }
  if (sub === "classical" || vibes.has("classical")) return "concerts";
  if (kind === "concert_hall")
    return vibes.has("indie") || vibes.has("emerging-artists") ? "indie" : "concerts";
  if (kind === "culture_space" || kind === "open_air") return "indie";
  return "concerts";
}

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

  const events = rows.map(e => {
    const v = VENUES[e.venue_name] || null;
    return { ...e, venue_kind: v?.kind || null, vibes: v?.vibes || [], style: styleOf(e, v) };
  });
  const sources = sourcesRaw.map(r => r.source);

  res.json({ events, sources });
}
