"""
Duplicate-event detection — runs at the end of every refresh (refresh_all.py).

The same night shows up several times because:
  • several sources list it (STA in English, the venue's own site in Hebrew,
    Tickchak, go-out…), often with doors vs. show time 30–75 min apart;
  • go-out lets every promoter list the same party separately, sometimes
    without a venue, with a slightly different time or title.

Nothing is deleted: each duplicate gets `duplicate_of = <id of the kept row>`
and api/events.js serves only rows where duplicate_of IS NULL. The column is
recomputed from scratch on every run, so improving the rules is fully
reversible.

    set -a; source .env.local; set +a; python3 dedupe.py           # recompute + print clusters
    set -a; source .env.local; set +a; python3 dedupe.py --dry-run # print only
    set -a; source .env.local; set +a; python3 dedupe.py --all     # include past events
"""
import os, re, sys, logging
from collections import defaultdict
from difflib import SequenceMatcher

from venues import venue_meta, canonical_venue

log = logging.getLogger("dedupe")

# ── Title normalisation ──────────────────────────────────────────────────────

_DATE_TOKENS = re.compile(
    r"\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b"   # 04.12, 4/12, 28.11.26
    r"|\b\d{3,4}\b"                               # go-out style 0312, 712, 2027
)
_GENERIC = {
    # days / time-of-day / place filler that every party title shares
    "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
    "night", "party", "tlv", "tel", "aviv", "telaviv", "israel", "the", "and",
    "of", "at", "in", "x", "vs", "live", "show", "presents", "prs", "edition",
    "event", "free", "alcohol", "new", "year", "years", "eve", "nye",
    "silvester", "hanukkah", "hannukah", "purim", "festival", "special",
    "מופע", "הופעה", "בהופעה", "מסיבת", "מסיבה", "ערב", "את", "של", "עם",
    "hamishi", "shishi", "motzash", "חמישי", "שישי", "שבת", "תל", "אביב",
}


def _norm_title(t):
    t = (t or "").lower()
    t = _DATE_TOKENS.sub(" ", t)
    t = re.sub(r"[^\w֐-׿]+", " ", t)   # keep Latin, digits, Hebrew
    return re.sub(r"\s+", " ", t).strip()


def _words(nt):
    return [w for w in nt.split() if len(w) > 1 and w not in _GENERIC]


def _script(nt):
    heb = len(re.findall(r"[֐-׿]", nt))
    lat = len(re.findall(r"[a-z]", nt))
    return "he" if heb > lat else "en" if lat else None


def title_sim(a, b):
    """0..1 — how likely two titles name the same event."""
    na, nb = _norm_title(a), _norm_title(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    wa, wb = _words(na), _words(nb)
    ratio = SequenceMatcher(None, na, nb).ratio()
    # One title is the other plus a suffix ("BUBBLES x ASHER SWISSA x KINO TODO"
    # vs "… | FOREVER IN MOONCHILD") — only meaningful for longer titles.
    short, long_ = (wa, wb) if len(wa) <= len(wb) else (wb, wa)
    if len(short) >= 3 and set(short) <= set(long_):
        ratio = max(ratio, 0.9)
    # Distinctive word overlap
    if wa and wb:
        jac = len(set(wa) & set(wb)) / len(set(wa) | set(wb))
        ratio = max(ratio, jac)
    return ratio


def shares_word(a, b):
    wa, wb = set(_words(_norm_title(a))), set(_words(_norm_title(b)))
    return bool(wa & wb)


# Several halls run at the same hour here, so a Hebrew and an English title at
# the same time are more likely two events than one.
MULTI_HALL = {"felicja", "tel aviv cinematheque", "suzanne dellal", "tzavta", "beit zioni america",
              "heichal hatarbut", "tel aviv museum of art", "expo tel aviv", "tmuna theater", "gesher theatre",
              "cameri theatre", "habima theatre", "beit lessin", "jaffa theatre", "beit ariela", "comedy bar",
              "israeli conservatory"}


def titles_conflict(a, b):
    """Same language, clearly different names → two different events, even at
    the same venue and time (multi-hall venues, two parties in two rooms)."""
    na, nb = _norm_title(a), _norm_title(b)
    sa, sb = _script(na), _script(nb)
    if not sa or sa != sb:
        return False          # Hebrew vs English title — can't tell, trust venue+time
    return title_sim(a, b) < 0.35 and not shares_word(a, b)


# ── Event helpers ────────────────────────────────────────────────────────────

def _mins(t):
    if not t:
        return None
    h, m = str(t).split(":")[:2]
    return int(h) * 60 + int(m)


def _tdiff(a, b):
    x, y = _mins(a["start_time"]), _mins(b["start_time"])
    if x is None or y is None:
        return None
    d = abs(x - y)
    return min(d, 1440 - d)


def _venue_key(e):
    return re.sub(r"\s+", " ", (e["venue_name"] or "").lower()).strip()


def _nightlife(e):
    return (e["subcategory"] == "dj-set" or "Party" in (e["tags"] or []))


def _priority(src):
    # The venue's own site is authoritative (category, time, price, image);
    # STA next for its editorial descriptions; then the aggregators.
    return 0 if src.startswith("venue_") else 1 if src == "secret_tel_aviv" else 2


def _quality(e):
    return ((2 if e["image_url"] else 0) + (1 if e["ticket_url"] else 0) +
            (1 if len(e["description"] or "") > 80 else 0) +
            (1 if e["price_max"] else 0) +
            (1 if e["venue_name"] else 0) +
            (2 if e["venue_name"] and venue_meta(e["venue_name"]) else 0))


def _rank(e):
    return (_priority(e["source"]), -_quality(e), e["id"])


# ── Matching ─────────────────────────────────────────────────────────────────

def is_duplicate(a, b):
    # The same film at two cinemas is two choices, not one listing twice.
    if a["subcategory"] == b["subcategory"] == "film" and _venue_key(a) and _venue_key(b) and _venue_key(a) != _venue_key(b):
        return False
    d = _tdiff(a, b)
    va, vb = _venue_key(a), _venue_key(b)
    cross = a["source"] != b["source"]
    sim = title_sim(a["title"], b["title"])

    if va and va == vb:
        if cross:
            # doors vs. show time, or Hebrew vs. English title
            if va in MULTI_HALL:
                return (d is None or d <= 45) and (sim >= 0.5 or shares_word(a["title"], b["title"]))
            if (d is None or d <= 45) and not titles_conflict(a["title"], b["title"]):
                return True
            # same show, bigger time gap (e.g. festival gates vs. show start)
            return d is not None and d <= 120 and sim >= 0.6
        # Same source, same venue, same night.
        if a["source"] == "goout" and _nightlife(a) and _nightlife(b):
            # go-out lets each promoter list the club's one party of the night
            # with their own door time and title variant.
            return sim >= 0.7 or shares_word(a["title"], b["title"])
        # Shows/theatre/comedy can have several showings — only an exact
        # time and a compatible title is a duplicate.
        return d == 0 and (sim >= 0.6 or shares_word(a["title"], b["title"]))

    # Venue missing on one side, or spelled as an address on one source and
    # as a club name on another: need a strong title match.
    if d is not None and d > 90:
        return False
    both_known = va and vb and venue_meta(a["venue_name"]) and venue_meta(b["venue_name"])
    return sim >= (0.9 if both_known else 0.8)


def find_duplicates(events):
    """events: list of dicts. Returns {dup_id: kept_id}."""
    parent = {e["id"]: e["id"] for e in events}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    by_day = defaultdict(list)
    for e in events:
        by_day[str(e["event_date"])].append(e)

    for day_events in by_day.values():
        n = len(day_events)
        for i in range(n):
            for j in range(i + 1, n):
                a, b = day_events[i], day_events[j]
                if find(a["id"]) != find(b["id"]) and is_duplicate(a, b):
                    parent[find(a["id"])] = find(b["id"])
        # Heichal HaTarbut only (a cinema runs different films at the same minute): Secret Tel Aviv's English title and the hall's Hebrew one share no word. When exactly one
        # Hebrew listing starts there at that very minute, it is the same show.
        for e in day_events:
            if e["source"] == "secret_tel_aviv" and e["start_time"] and _venue_key(e) == "heichal hatarbut" and _script(_norm_title(e["title"])) == "en":
                same = {find(o["id"]) for o in day_events if o["source"] != "secret_tel_aviv" and _venue_key(o) == _venue_key(e)
                        and _tdiff(e, o) == 0 and _script(_norm_title(o["title"])) == "he"}
                if len(same) == 1:
                    parent[find(e["id"])] = same.pop()

    clusters = defaultdict(list)
    for e in events:
        clusters[find(e["id"])].append(e)

    dup_of = {}
    for members in clusters.values():
        if len(members) < 2:
            continue
        members.sort(key=_rank)
        keep = members[0]["id"]
        for m in members[1:]:
            dup_of[m["id"]] = keep
    return dup_of, [sorted(c, key=_rank) for c in clusters.values() if len(c) > 1]


# ── DB step ──────────────────────────────────────────────────────────────────

COLS = ("id, source, title, description, category, subcategory, venue_name, "
        "event_date, start_time, price_max, image_url, ticket_url, tags")


def recanonicalize(conn, since="CURRENT_DATE - 1"):
    """Apply the current venues.py registry to rows already in the DB, so a new
    alias takes effect without waiting for every source to re-scrape."""
    with conn.cursor() as cur:
        cur.execute(f"""SELECT DISTINCT venue_name FROM events
                        WHERE venue_name IS NOT NULL AND event_date >= {since}""")
        fixes = []
        for (raw,) in cur.fetchall():
            v = canonical_venue(raw)
            if v and v["name"] != raw:
                fixes.append((raw, v["name"], v["hood"]))
        for raw, name, hood in fixes:
            cur.execute(f"""UPDATE events SET venue_name = %s,
                                neighborhood = COALESCE(neighborhood, %s)
                            WHERE venue_name = %s AND event_date >= {since}""",
                        (name, hood, raw))
    conn.commit()
    if fixes:
        log.info(f"recanonicalize: {len(fixes)} raw venue names mapped")
    return len(fixes)


def dedupe(conn, dry_run=False, since="CURRENT_DATE - 1"):
    """Recompute events.duplicate_of for events from `since` on (an SQL date
    expression). Returns ({dup_id: kept_id}, clusters)."""
    if not dry_run:
        recanonicalize(conn, since)
    with conn.cursor() as cur:
        cur.execute("ALTER TABLE events ADD COLUMN IF NOT EXISTS duplicate_of INTEGER")
        cur.execute(f"""SELECT {COLS} FROM events
                        WHERE is_published AND event_date >= {since}""")
        names = [c.name for c in cur.description]
        events = [dict(zip(names, r)) for r in cur.fetchall()]
    conn.commit()

    dup_of, clusters = find_duplicates(events)
    if dry_run:
        return dup_of, clusters

    with conn.cursor() as cur:
        cur.execute(f"""UPDATE events SET duplicate_of = NULL
                        WHERE duplicate_of IS NOT NULL AND event_date >= {since}""")
        if dup_of:
            from psycopg2.extras import execute_values
            execute_values(cur, """
                UPDATE events SET duplicate_of = v.keep
                FROM (VALUES %s) AS v(id, keep) WHERE events.id = v.id
            """, list(dup_of.items()))
    conn.commit()
    log.info(f"dedupe: {len(dup_of)} duplicates hidden in {len(clusters)} clusters "
             f"({len(events)} events checked)")
    return dup_of, clusters


if __name__ == "__main__":
    import psycopg2
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    dup_of, clusters = dedupe(conn, dry_run="--dry-run" in sys.argv,
                              since="'1900-01-01'" if "--all" in sys.argv else "CURRENT_DATE - 1")
    for c in sorted(clusters, key=lambda c: str(c[0]["event_date"])):
        print(f"\n{c[0]['event_date']}")
        for i, e in enumerate(c):
            print(f"  {'KEEP' if i == 0 else 'dup '} {e['source']:<18} "
                  f"{str(e['venue_name'])[:22]:<22} {str(e['start_time'])[:5]}  "
                  f"{e['title'][:60]}")
    print(f"\n{len(dup_of)} duplicates in {len(clusters)} clusters")
