"""
mytlv.ai — Full refresh orchestrator.

Runs every scraper source, upserts into Postgres (Neon) and records live
per-source progress in the `refresh_runs` table so the app can draw a
progress bar while the refresh is running.

Used by:
  • .github/workflows/refresh.yml — full run (includes Playwright sources)
  • CLI:  set -a; source .env.local; set +a; python3 refresh_all.py

Flags:
  --run-id N        update an existing refresh_runs row instead of creating one
  --only a,b,c      run a subset of source ids
  --http-only       skip sources that need a headless browser
  --budget SECONDS  stop starting new sources after this many seconds
  --out FILE        scrape into a JSON file instead of the database (dry run)
"""
import html, json, os, re, sys, time, logging, argparse, threading, traceback
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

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
    {"id": "secret_tel_aviv", "label": "Secret Tel Aviv"},
    {"id": "goout",           "label": "go-out (parties)"},
    {"id": "tickchak",        "label": "Tickchak (shows)"},
    {"id": "venue_levontin7",    "label": "Levontin 7",         "culture": True},
    {"id": "venue_hameretz2",    "label": "Hameretz 2",         "venue": "hameretz2"},
    {"id": "venue_beit_radical", "label": "Radical + HaMartef", "venue": "beit_radical"},
    {"id": "venue_ozen",         "label": "Ozen Bar",           "venue": "ozen"},
    {"id": "venue_teder",        "label": "Teder",              "venue": "teder"},
    {"id": "venue_gagarin",      "label": "Gagarin",            "venue": "gagarin"},
    {"id": "venue_audiophil",    "label": "Audiophil",          "venue": "audiophil"},
    {"id": "venue_hangar11",     "label": "Hangar 11",          "venue": "hangar11"},
    {"id": "cinematheque",       "label": "Cinematheque",       "culture": True},
    {"id": "suzanne_dellal",     "label": "Suzanne Dellal",     "culture": True},
    {"id": "leaan",              "label": "Leaan",              "culture": True},
    {"id": "luma",               "label": "Luma",               "culture": True},
    {"id": "venue_shablul",        "label": "Shablul Jazz",       "indie": True},
    {"id": "venue_felicja",        "label": "Felicja",            "indie": True},
    {"id": "venue_inbal",          "label": "Inbal",              "indie": True},
    {"id": "venue_haezor",         "label": "HaEzor",             "indie": True},
    {"id": "venue_epgb",           "label": "Radio EPGB",         "indie": True},
    {"id": "venue_foma",           "label": "FOMA",               "indie": True},
    {"id": "venue_matmon",         "label": "Matmon",             "indie": True},
    {"id": "venue_cca",            "label": "CCA Tel Aviv",       "indie": True},
    {"id": "venue_hateiva",        "label": "Hateiva",            "indie": True},
    {"id": "venue_yungyidish",      "label": "Yung Yidish",        "indie": True},
    {"id": "venue_tmuna", "label": "Tmuna Theater", "indie": True},
    {"id": "venue_tzavta", "label": "Tzavta", "indie": True},
    {"id": "venue_comedybar", "label": "Comedy Bar", "indie": True},
    {"id": "venue_gesher", "label": "Gesher Theatre", "indie": True},
    {"id": "venue_jaffatheatre", "label": "Jaffa Theatre", "indie": True},
    {"id": "venue_clipa", "label": "Clipa Theater", "indie": True},
    {"id": "venue_nalagaat", "label": "Nalaga'at", "indie": True},
    {"id": "venue_beitariela", "label": "Beit Ariela", "indie": True},
    {"id": "venue_cameri", "label": "Cameri Theatre", "stages": True},
    {"id": "venue_habima", "label": "Habima Theatre", "stages": True},
    {"id": "venue_lessin", "label": "Beit Lessin", "stages": True},
    {"id": "venue_opera", "label": "Israeli Opera", "stages": True},
    {"id": "venue_ipo", "label": "Philharmonic", "stages": True},
    {"id": "venue_icm", "label": "Conservatory", "stages": True},
    {"id": "eventer", "label": "Eventer (tickets)", "stages": True},
    {"id": "venue_jaffacinema", "label": "Jaffa Cinema", "city": True},
    {"id": "venue_lev", "label": "Lev cinema", "city": True},
    {"id": "tlv_city", "label": "City hall: markets, tours, books", "city": True},
    {"id": "bookshops", "label": "Bookshops", "city": True},
    {"id": "venue_annette", "label": "Studio Annette", "classical": True},
    {"id": "venue_ico", "label": "Israel Chamber Orchestra", "classical": True},
    {"id": "venue_isorl", "label": "Rishon LeZion Symphony", "classical": True},
    {"id": "venue_jcamerata", "label": "Israel Camerata", "classical": True},
    {"id": "venue_jso", "label": "Jerusalem Symphony", "classical": True},
    {"id": "venue_barrocade", "label": "Barrocade", "classical": True},
    {"id": "venue_tau", "label": "University music school", "classical": True},
    {"id": "kupatbravo", "label": "Kupat Bravo classical", "classical": True},
    {"id": "handpicked",           "label": "Hand-picked",        "indie": True},
    {"id": "technoairlines",       "label": "Techno Airlines",    "indie": True},
    {"id": "zygo",                 "label": "Zygo (parties)",     "indie": True},
    {"id": "facebook",           "label": "Facebook Pages"},
    {"id": "instagram",          "label": "Instagram"},
    {"id": "jazzcalendar",       "label": "Israel Jazz Calendar", "indie": True},
    {"id": "venue_barby",        "label": "Barby",         "venue": "barby", "browser": True},
]
# Entrio was dropped in Dec 2026: entrio.co.il no longer resolves.

SOURCE_IDS = [s["id"] for s in SOURCES]


# ── Normalisation ────────────────────────────────────────────────────────────

def _derive_categories(category, subcategory):
    if category == "cultural" and subcategory == "exhibition": return ["art"]
    if category == "market" and subcategory == "food":         return ["food"]
    return [category] if category else []


STREET = re.compile(r"\b(?:st|street|rd|road|blvd|boulevard|ave)\b|רחוב|שדרות|שד'|דרך |\d+\s*$", re.I)


def _sane_prices(lo, hi):
    """STA prices are read out of prose, where "a film from 1986" is not ₪1986."""
    if hi and (1900 <= hi <= 2100 or (lo and hi > 12 * lo)):
        hi = None
    return (None if lo and 1900 <= lo <= 2100 else lo), hi


def _clean(s):
    """Drop what Postgres can't store: NULs and the lone surrogates left when a
    site cuts a string in the middle of an emoji."""
    if not isinstance(s, str):
        return s
    return s.replace("\x00", "").encode("utf-16", "surrogatepass").decode("utf-16", "ignore").strip()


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
    # "Rothschild Boulevard" says little, but "SATURDAY GOAT" names the club.
    if not v and (not venue_name or STREET.search(venue_name)):
        v = canonical_venue(g("title"))
    if v:
        venue_name, neighborhood = v["name"], neighborhood or v["hood"]
    price_min, price_max = _sane_prices(g("price_min"), g("price_max"))
    return {
        "source":       g("source") or source,
        "source_id":    g("source_id"),
        "title":        _clean(html.unescape(g("title") or "")),
        "description":  _clean(html.unescape(g("description") or "")) or None,
        "category":     category,
        "subcategory":  subcategory,
        "sta_category": g("sta_category"),
        "venue_name":   venue_name,
        "neighborhood": neighborhood,
        "event_date":   ev_date,
        "start_time":   g("start_time"),
        "end_time":     g("end_time"),
        "price_min":    price_min,
        "price_max":    price_max,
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
        # Page events need a user token; an app token gets 400 for every page.
        if not os.environ.get("FB_USER_TOKEN"):
            raise SkipSource("no Facebook token configured")
        from scraper_facebook import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "instagram":
        if not (os.environ.get("IG_TOKEN") and os.environ.get("ANTHROPIC_API_KEY")):
            raise SkipSource("not switched on: needs IG_TOKEN and ANTHROPIC_API_KEY")
        from scraper_instagram import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "goout":
        from scraper_goout import scrape
        return [_norm(e, sid) for e in scrape()]

    if sid == "tickchak":
        from scraper_tickchak import scrape
        return [_norm(e, sid) for e in scrape()]

    if src.get("culture"):
        from scraper_culture import SCRAPERS
        return [_norm(e, sid) for e in SCRAPERS[sid]()]

    if src.get("indie"):
        from scraper_indie import SCRAPERS
        return [_norm(e, sid) for e in SCRAPERS[sid]()]

    if src.get("stages"):
        from scraper_stages import SCRAPERS
        return [_norm(e, sid) for e in SCRAPERS[sid]()]

    if src.get("classical"):
        from scraper_classical import SCRAPERS
        return [_norm(e, sid) for e in SCRAPERS[sid]()]

    if src.get("city"):
        from scraper_city import SCRAPERS
        return [_norm(e, sid) for e in SCRAPERS[sid]()]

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
                  error=None, finished=False, total=None):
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
                total_steps     = COALESCE(%s, total_steps),
                finished_at     = CASE WHEN %s THEN NOW() ELSE finished_at END
            WHERE id = %s
        """, (Json(steps), done, total_events, current, status, error, total, finished, run_id))
    conn.commit()


# ── DB access ────────────────────────────────────────────────────────────────
# Neon closes idle connections after ~5 minutes, and a slow source can scrape
# for longer than that. (One shared connection silently broke every refresh
# from Nov 30 to Dec 24 2026.) So nothing holds a connection while scraping:
# each DB step opens its own, and retries once if the server hung up.

def with_db(fn, *args, **kwargs):
    for attempt in (1, 2, 3):
        conn = None
        try:
            conn = psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=20)
            return fn(conn, *args, **kwargs)
        except (psycopg2.OperationalError, psycopg2.InterfaceError) as e:
            if attempt == 3:
                raise
            log.warning(f"DB connection lost ({str(e).strip()[:80]}) — retrying")
            time.sleep(2 * attempt)
        finally:
            if conn is not None and not conn.closed:
                conn.close()


def retire_missing(conn, source, started_at, n_seen):
    """Unpublish upcoming events a healthy source stopped listing (cancelled or
    moved). Only when the scrape looks complete, and only after an event has
    been missing for 3 days, so one flaky page doesn't hide anything.
    A listing that comes back is re-published by the upsert."""
    with conn.cursor() as cur:
        cur.execute("""SELECT COUNT(*) FROM events
                       WHERE source = %s AND is_published AND event_date >= CURRENT_DATE
                         AND updated_at < %s""", (source, started_at))
        missing = cur.fetchone()[0]
        if not missing or n_seen < 5 or missing > n_seen:
            return 0
        cur.execute("""UPDATE events SET is_published = FALSE
                       WHERE source = %s AND is_published AND event_date >= CURRENT_DATE
                         AND updated_at < NOW() - INTERVAL '3 days'""", (source,))
        n = cur.rowcount
    conn.commit()
    return n


# ── Runner ───────────────────────────────────────────────────────────────────

def _collect(src):
    """Scrape one source (no DB). Runs in a worker thread."""
    t = time.time()
    events = [e for e in _scrape_source(src)
              if e["event_date"] and (src['id'] == 'handpicked' or e["event_date"] >= TODAY.isoformat())]
    # execute_values can't upsert the same key twice in one statement.
    uniq = {(e["source"], e["source_id"]): e for e in events}
    return list(uniq.values()), time.time() - t


def run(run_id=None, only=None, http_only=False, budget=None, trigger="cli", workers=5):
    sources = [s for s in SOURCES if not only or s["id"] in only]
    if not sources:
        raise ValueError("no matching sources")

    with_db(ensure_schema)
    browser_ok = False if http_only else _has_browser()
    if not browser_ok:
        log.info("No Chromium available — browser-based sources will be skipped")

    steps = init_steps(sources)
    if run_id is None:
        run_id = with_db(create_run, sources, trigger=trigger)
    # The app seeds a row with its own step list; ours is authoritative.
    by_id = {s["id"]: s for s in steps}
    started = time.time()
    started_at = datetime.now(timezone.utc)
    lock, total = threading.Lock(), 0

    def report(**kw):
        running = [s["label"] for s in steps if s["status"] == "running"]
        kw.setdefault("current", ", ".join(running[:3]) or None)
        try:
            with_db(save_progress, run_id, steps, total=len(steps), **kw)
        except Exception as e:            # progress is cosmetic — never fatal
            log.warning(f"progress update failed: {e}")

    def work(src):
        nonlocal total
        step = by_id[src["id"]]
        if src.get("browser") and not browser_ok:
            step.update(status="skipped", note="needs browser")
            return
        if budget and time.time() - started > budget:
            step.update(status="skipped", note="time budget reached")
            return
        step["status"] = "running"
        with lock:
            report()
        log.info(f"=== {src['label']} ===")
        try:
            events, secs = _collect(src)
            n = with_db(upsert_events, events) if events else 0
            # A source that returns nothing is usually blocked or has changed
            # its markup — flag it rather than reporting a clean success.
            step.update(status="ok" if n else "empty", count=n, secs=round(secs),
                        note=None if n else "no events returned")
            gone = with_db(retire_missing, src["id"], started_at, n) if n else 0
            log.info(f"{src['label']}: {n} events upserted, {gone} retired ({secs:.0f}s)")
            with lock:
                total += n
        except SkipSource as e:
            step.update(status="skipped", note=str(e))
            log.info(f"{src['label']}: skipped ({e})")
        except Exception as e:
            step.update(status="error", note=str(e)[:200])
            log.error(f"{src['label']} failed: {e}")
            log.info(traceback.format_exc())
        with lock:
            report()

    report(status="running")
    # Browser sources share one worker (Chromium is heavy); the rest are I/O.
    with ThreadPoolExecutor(1) as browsers, ThreadPoolExecutor(workers) as http:
        futs = [(browsers if s.get("browser") else http).submit(work, s) for s in sources]
        for f in futs:
            f.result()

    # Keyword fixes (classical, stand-up, film…), hiding duplicates, enrichment.
    for name, fn in POST_STEPS:
        try:
            with_db(fn)
        except Exception as e:
            log.warning(f"{name} failed: {e}")
            log.info(traceback.format_exc())

    failed = [s for s in steps if s["status"] == "error"]
    report(status="done", current=None, finished=True,
           error=(f"{len(failed)} source(s) failed" if failed else None))
    log.info(f"Refresh #{run_id} complete — {total} events upserted "
             f"in {time.time() - started:.0f}s")
    try:
        import soldout
        soldout.run(with_db)
    except Exception as e:
        log.warning(f"soldout failed: {e}")
        log.info(traceback.format_exc())
    try:
        import sounds
        sounds.run(with_db)
    except Exception as e:                    # nice to have, never fatal
        log.warning(f"sounds failed: {e}")
    try:
        import people
        people.run(with_db)
    except Exception as e:
        log.warning(f"people failed: {e}")
        log.info(traceback.format_exc())
    try:
        import around
        around.run(with_db)
    except Exception as e:
        log.warning(f"around failed: {e}")
        log.info(traceback.format_exc())
    return run_id, total, steps


def snapshot(path, only=None, workers=6):
    """Scrape everything into a JSON file — no database involved. For testing
    scrapers and for running the app locally (see vite.config.js)."""
    from dedupe import find_duplicates
    sources = [s for s in SOURCES if not only or s["id"] in only]
    rows = []

    def one(src):
        try:
            events, secs = _collect(src)
            log.info(f"{src['label']}: {len(events)} events ({secs:.0f}s)")
            return events
        except Exception as e:
            log.warning(f"{src['label']}: {type(e).__name__} {e}")
            return []

    with ThreadPoolExecutor(1) as browsers, ThreadPoolExecutor(workers) as http:
        futs = [(browsers if s.get("browser") else http).submit(one, s) for s in sources]
        for f in futs:
            rows += f.result()
    for i, e in enumerate(rows, 1):
        e["id"] = i
    dup_of, clusters = find_duplicates(rows)
    kept = [e for e in rows if e["id"] not in dup_of]
    with open(path, "w") as fh:
        json.dump(kept, fh, ensure_ascii=False, default=str)
    log.info(f"snapshot: {len(kept)} events ({len(dup_of)} duplicates dropped) → {path}")
    return kept, clusters


def _rules(conn):
    from refresh_pipeline import apply_category_rules
    apply_category_rules(conn)


def _dedupe(conn):
    from dedupe import dedupe
    dedupe(conn)


POST_STEPS = [("category rules", _rules), ("dedupe", _dedupe)]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--run-id", type=int, default=None)
    p.add_argument("--only", default=None, help="comma-separated source ids")
    p.add_argument("--http-only", action="store_true")
    p.add_argument("--budget", type=float, default=None)
    p.add_argument("--trigger", default="cli")
    p.add_argument("--out", metavar="FILE", help="write a JSON snapshot instead of the database")
    args = p.parse_args()

    if args.out:
        snapshot(args.out, [s.strip() for s in args.only.split(",")] if args.only else None)
        return

    if not os.environ.get("DATABASE_URL"):
        sys.exit("DATABASE_URL not set — run: set -a; source .env.local; set +a; python3 refresh_all.py")

    only = [s.strip() for s in args.only.split(",")] if args.only else None
    _, total, steps = run(run_id=args.run_id, only=only, http_only=args.http_only,
                          budget=args.budget, trigger=args.trigger)
    # Fail loudly (red workflow → GitHub e-mails the owner) when nothing worked.
    if not total:
        sys.exit("no source returned any events")


if __name__ == "__main__":
    main()
