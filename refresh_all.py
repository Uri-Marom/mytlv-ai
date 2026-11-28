"""
mytlv.ai — Full refresh orchestrator.

Runs every scraper source, upserts into Postgres (Neon) and records live
per-source progress in the `refresh_runs` table so the app can draw a
progress bar while the refresh is running.

Used by:
  • api/refresh.py          — inline run from the app's "Update now" button
  • .github/workflows/refresh.yml — full run (includes Playwright sources)
  • CLI:  source .env.local && python refresh_all.py

Flags:
  --run-id N        update an existing refresh_runs row instead of creating one
  --only a,b,c      run a subset of source ids
  --http-only       skip sources that need a headless browser
  --budget SECONDS  stop starting new sources after this many seconds
"""
import os, sys, json, time, logging, argparse, traceback
from datetime import date, datetime

import psycopg2
from psycopg2.extras import execute_values, Json

from venues import canonical_venue

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("refresh")

# Keep events from today onwards; older ones are left untouched in the DB.
TODAY = date.today()

# ── Source registry ──────────────────────────────────────────────────────────
# needs_browser sources are skipped when Playwright/Chromium is unavailable
# (i.e. on Vercel) — the GitHub Actions workflow runs them.

SOURCES = [
    {"id": "secret_tel_aviv", "label": "Secret Tel Aviv", "browser": False},
    {"id": "venue_hangar11",  "label": "Hangar 11",       "browser": False, "venue": "hangar11"},
    {"id": "venue_ozen",      "label": "Ozen Bar",        "browser": False, "venue": "ozen"},
    {"id": "venue_teder",     "label": "Teder",           "browser": False, "venue": "teder"},
    {"id": "venue_gagarin",   "label": "Gagarin",         "browser": False, "venue": "gagarin"},
    {"id": "goout",           "label": "go-out (parties)", "browser": False},
    {"id": "tickchak",        "label": "Tickchak (shows)", "browser": False},
    {"id": "facebook",        "label": "Facebook Pages",  "browser": False},
    {"id": "venue_barby",        "label": "Barby",        "browser": True, "venue": "barby"},
    {"id": "venue_levontin7",    "label": "Levontin 7",   "browser": True, "venue": "levontin7"},
    {"id": "venue_hameretz2",    "label": "Hameretz 2",   "browser": False, "venue": "hameretz2"},
    {"id": "venue_beit_radical", "label": "Radical + HaMartef", "browser": False, "venue": "beit_radical"},
    {"id": "venue_audiophil",    "label": "Audiophil",    "browser": False, "venue": "audiophil"},
    {"id": "venue_tmuna",        "label": "Tmuna Theater","browser": True, "venue": "tmuna"},
    {"id": "entrio",             "label": "Entrio",       "browser": True},
]

SOURCE_IDS = [s["id"] for s in SOURCES]


# ── Normalisation ────────────────────────────────────────────────────────────

def _derive_categories(category, subcategory):
    if category == "cultural" and subcategory == "exhibition": return ["art"]
    if category == "market" and subcategory == "food":         return ["food"]
    return [category] if category else []


def _norm(ev, source):
    """Any scraper dataclass/dict → the dict shape used by upsert_events()."""
    g = ev.get if isinstance(ev, dict) else (lambda k, d=None: getattr(ev, k, d))
    ev_date = g("event_date")
    if isinstance(ev_date, (date, datetime)):
        ev_date = ev_date.isoformat()[:10]
    category    = g("category")
    subcategory = g("subcategory")
    # Same club, same name, whichever site it came from (api/events.js
    # dedups on date + venue_name).
    venue_name, neighborhood = g("venue_name"), g("neighborhood")
    v = canonical_venue(venue_name)
    if v:
        venue_name, neighborhood = v["name"], neighborhood or v["hood"]
    return {
        "source":       g("source") or source,
        "source_id":    g("source_id"),
        "title":        g("title"),
        "description":  g("description"),
        "category":     category,
        "subcategory":  subcategory,
        "sta_category": g("sta_category"),
        "venue_name":   venue_name,
        "neighborhood": neighborhood,
        "event_date":   ev_date,
        "start_time":   g("start_time"),
        "end_time":     g("end_time"),
        "price_min":    g("price_min"),
        "price_max":    g("price_max"),
        "image_url":    g("image_url"),
        "ticket_url":   g("ticket_url"),
        "source_url":   g("source_url"),
        "tags":         list(g("tags") or []),
        "categories":   _derive_categories(category, subcategory),
    }


def upsert_events(conn, events):
    """Upsert normalised events. Existing non-null values win over new nulls."""
    rows = [(
        e["source"], e["source_id"], e["title"], e["description"],
        e["category"], e["subcategory"], e["sta_category"],
        e["venue_name"], e["neighborhood"],
        e["event_date"], e["start_time"], e["end_time"],
        e["price_min"], e["price_max"],
        e["image_url"], e["ticket_url"], e["source_url"],
        e["tags"], e["categories"],
    ) for e in events if e["source_id"] and e["title"] and e["event_date"]]

    if not rows:
        return 0

    with conn.cursor() as cur:
        execute_values(cur, """
            INSERT INTO events (
                source, source_id, title, description,
                category, subcategory, sta_category,
                venue_name, neighborhood,
                event_date, start_time, end_time,
                price_min, price_max,
                image_url, ticket_url, source_url,
                tags, categories
            ) VALUES %s
            ON CONFLICT (source, source_id) DO UPDATE SET
                title        = EXCLUDED.title,
                description  = COALESCE(EXCLUDED.description,  events.description),
                category     = COALESCE(EXCLUDED.category,     events.category),
                subcategory  = COALESCE(EXCLUDED.subcategory,  events.subcategory),
                venue_name   = COALESCE(EXCLUDED.venue_name,   events.venue_name),
                neighborhood = COALESCE(EXCLUDED.neighborhood, events.neighborhood),
                event_date   = EXCLUDED.event_date,
                start_time   = EXCLUDED.start_time,
                end_time     = EXCLUDED.end_time,
                price_min    = EXCLUDED.price_min,
                price_max    = EXCLUDED.price_max,
                image_url    = COALESCE(EXCLUDED.image_url,  events.image_url),
                ticket_url   = COALESCE(EXCLUDED.ticket_url, events.ticket_url),
                source_url   = COALESCE(EXCLUDED.source_url, events.source_url),
                tags         = EXCLUDED.tags,
                categories   = EXCLUDED.categories,
                is_published = TRUE,
                updated_at   = NOW()
        """, rows)
    conn.commit()
    return len(rows)


# ── Scrapers ─────────────────────────────────────────────────────────────────

def _scrape_source(src):
    """Returns a list of normalised event dicts for one source."""
    sid = src["id"]

    if sid == "secret_tel_aviv":
        from scraper_sta import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "facebook":
        if not (os.environ.get("FB_USER_TOKEN") or
                (os.environ.get("FB_APP_ID") and os.environ.get("FB_APP_SECRET"))):
            raise SkipSource("no Facebook token configured")
        from scraper_facebook import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "goout":
        from scraper_goout import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "tickchak":
        from scraper_tickchak import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "entrio":
        from scraper_entrio import scrape
        return [_norm(e, sid) for e in scrape()]

    if "venue" in src:
        from scraper_venues import scrape_all_venues
        return [_norm(e, sid) for e in scrape_all_venues(venue_filter=src["venue"])]

    raise ValueError(f"unknown source {sid}")


class SkipSource(Exception):
    """Raised when a source can't run in this environment (not a failure)."""


def _has_browser():
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return False
    try:
        with sync_playwright() as p:
            return bool(p.chromium.executable_path and
                        os.path.exists(p.chromium.executable_path))
    except Exception:
        return False


# ── Progress tracking ────────────────────────────────────────────────────────

SCHEMA = """
CREATE TABLE IF NOT EXISTS refresh_runs (
    id              SERIAL PRIMARY KEY,
    status          TEXT NOT NULL DEFAULT 'queued',   -- queued|running|done|error
    trigger         TEXT,                             -- app|cli|github
    mode            TEXT,                             -- inline|github
    started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at     TIMESTAMPTZ,
    total_steps     INT  NOT NULL DEFAULT 0,
    done_steps      INT  NOT NULL DEFAULT 0,
    events_upserted INT  NOT NULL DEFAULT 0,
    current_label   TEXT,
    steps           JSONB NOT NULL DEFAULT '[]'::jsonb,
    error           TEXT
);
"""


def ensure_schema(conn):
    with conn.cursor() as cur:
        cur.execute(SCHEMA)
    conn.commit()


def init_steps(sources):
    return [{"id": s["id"], "label": s["label"], "status": "pending",
             "count": 0, "note": None} for s in sources]


def create_run(conn, sources, trigger="cli", mode="inline"):
    ensure_schema(conn)
    steps = init_steps(sources)
    with conn.cursor() as cur:
        cur.execute("""
            INSERT INTO refresh_runs (status, trigger, mode, total_steps, steps)
            VALUES ('queued', %s, %s, %s, %s) RETURNING id
        """, (trigger, mode, len(steps), Json(steps)))
        run_id = cur.fetchone()[0]
    conn.commit()
    return run_id


def save_progress(conn, run_id, steps, status=None, current=None,
                  error=None, finished=False):
    done = sum(1 for s in steps if s["status"] in ("ok", "empty", "skipped", "error"))
    total_events = sum(s.get("count") or 0 for s in steps)
    with conn.cursor() as cur:
        cur.execute("""
            UPDATE refresh_runs SET
                steps           = %s,
                done_steps      = %s,
                events_upserted = %s,
                current_label   = %s,
                status          = COALESCE(%s, status),
                error           = COALESCE(%s, error),
                finished_at     = CASE WHEN %s THEN NOW() ELSE finished_at END
            WHERE id = %s
        """, (Json(steps), done, total_events, current, status, error, finished, run_id))
    conn.commit()


# ── Runner ───────────────────────────────────────────────────────────────────

def run(conn, run_id=None, only=None, http_only=False, budget=None, trigger="cli"):
    sources = [s for s in SOURCES if not only or s["id"] in only]
    if not sources:
        raise ValueError("no matching sources")

    ensure_schema(conn)
    browser_ok = False if http_only else _has_browser()
    if not browser_ok:
        log.info("No Chromium available — browser-based sources will be skipped")

    if run_id is None:
        run_id = create_run(conn, sources, trigger=trigger)
        steps = init_steps(sources)
    else:
        with conn.cursor() as cur:
            cur.execute("SELECT steps FROM refresh_runs WHERE id = %s", (run_id,))
            row = cur.fetchone()
        steps = row[0] if row and row[0] else init_steps(sources)

    save_progress(conn, run_id, steps, status="running", current=sources[0]["label"])
    started = time.time()
    total = 0

    for i, src in enumerate(sources):
        step = steps[i]
        elapsed = time.time() - started

        if src["browser"] and not browser_ok:
            step.update(status="skipped", note="needs browser")
            save_progress(conn, run_id, steps)
            continue

        if budget and elapsed > budget:
            step.update(status="skipped", note="time budget reached")
            save_progress(conn, run_id, steps)
            continue

        step["status"] = "running"
        save_progress(conn, run_id, steps, current=src["label"])
        log.info(f"=== {src['label']} ===")

        try:
            events = [e for e in _scrape_source(src)
                      if e["event_date"] and e["event_date"] >= TODAY.isoformat()]
            n = upsert_events(conn, events)
            total += n
            # A source that returns nothing is usually blocked or has changed
            # its markup — flag it rather than reporting a clean success.
            step.update(status="ok" if n else "empty", count=n,
                        note=None if n else "no events returned")
            log.info(f"{src['label']}: {n} events upserted")
        except SkipSource as e:
            step.update(status="skipped", note=str(e))
            log.info(f"{src['label']}: skipped ({e})")
        except Exception as e:
            conn.rollback()
            step.update(status="error", note=str(e)[:200])
            log.error(f"{src['label']} failed: {e}")
            log.debug(traceback.format_exc())

        save_progress(conn, run_id, steps)

    # Keyword fixes (classical, stand-up, film…) — see refresh_pipeline.py.
    try:
        from refresh_pipeline import apply_category_rules
        apply_category_rules(conn)
    except Exception as e:
        conn.rollback()
        log.warning(f"category rules failed: {e}")

    # Hide the same night listed by several sources/promoters — see dedupe.py.
    try:
        from dedupe import dedupe
        dedupe(conn)
    except Exception as e:
        conn.rollback()
        log.warning(f"dedupe failed: {e}")

    failed = [s for s in steps if s["status"] == "error"]
    save_progress(conn, run_id, steps,
                  status="done", current=None, finished=True,
                  error=(f"{len(failed)} source(s) failed" if failed else None))
    log.info(f"Refresh #{run_id} complete — {total} events upserted")
    return run_id, total


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--run-id", type=int, default=None)
    p.add_argument("--only", default=None, help="comma-separated source ids")
    p.add_argument("--http-only", action="store_true")
    p.add_argument("--budget", type=float, default=None)
    p.add_argument("--trigger", default="cli")
    args = p.parse_args()

    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL not set — run: source .env.local && python refresh_all.py")

    only = [s.strip() for s in args.only.split(",")] if args.only else None
    conn = psycopg2.connect(db_url)
    try:
        run(conn, run_id=args.run_id, only=only, http_only=args.http_only,
            budget=args.budget, trigger=args.trigger)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
