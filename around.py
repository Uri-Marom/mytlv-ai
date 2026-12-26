#!/usr/bin/env python3
"""
What is on in the city that isn't a night out: food and drink, and exhibitions.
Stored in `around` (id, kind, data), served by api/around.js, shown on #/around.

    python3 around.py --out x.json     # look, no database
    python3 around.py                  # save (needs DATABASE_URL)

place   bars and restaurants with happy hours, chef restaurants   HappyTLV (credited, as its terms ask)
night   tastings, pop-ups, weekly specials                        around.json, plus food nights already in `events`
move    openings (DelivApp Local), goodbyes and what is coming (around.json)
show    exhibitions: museums, galleries, non-profit spaces        their own sites
A source that fails or comes back empty leaves what it stored last time.
"""
import argparse, datetime as dt, html, json, logging, os, pathlib, re, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger("around")
HERE = pathlib.Path(__file__).parent
UA = {"User-Agent": "Mozilla/5.0 (compatible; events-reader)"}
HAPPY = "https://www.happytlv.com"
EN = {m: i for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)}
HE = {m: i for i, m in enumerate("ינואר פברואר מרץ אפריל מאי יוני יולי אוגוסט ספטמבר אוקטובר נובמבר דצמבר".split(), 1)}


def get(url):
    for left in (1, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25) as r:
                return r.read().decode("utf8", "replace")
        except Exception:
            if not left:
                raise


def text(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or "")).replace("\u200b", "")).strip()


def key(s):
    return re.sub(r"[\W_]+", "", (s or "").lower())


def name_keys(s):
    """'תריסר (Treysar)' answers to both names."""
    return {k for k in map(key, [s, re.sub(r"\(.*?\)", "", s), *re.findall(r"\((.*?)\)", s)]) if k}


# ── Places ───────────────────────────────────────────────────────────────────
KINDS = [("wine", r"יינות|בר יין|ורמוט"), ("cocktail", r"קוקטייל"), ("beer", r"פאב|באר|בירה|בר ספורט"), ("cafe", r"בית קפה|קפה$"), ("bar", r"^בר\b"), ("eat", r".")]
CUISINE = [("italian", r"איטלק|פיצ|פסט"), ("japanese", r"יפנ|סושי|ראמן|איזק"), ("thai", r"תאילנד"), ("asian", r"אסיית|קוריא|סינ|הודית|הודי"), ("french", r"צרפת"), ("fish", r"מאכלי ים|אויסטר|דגים"),
           ("mexican", r"מקסיק"), ("spanish", r"ספרד|טאפאס|ורמוט"), ("greek", r"יוונ|טורק"), ("meat", r"בשר|סטייק|המבורגר"), ("israeli", r"ישראל|ים.?תיכונ|מזרח תיכונ")]
VIBES = {"מוזיקה ודיג׳יי": "music", "מוזיקה חיה": "live", "אינטימי": "intimate", "נמשך עד מאוחר": "late", "ישיבה בחוץ": "outside", "גג / רוף־טופ": "roof", "נוף לים": "sea",
         "דייט": "date", "קבוצה גדולה": "group", "אירועי ספורט": "sport", "כשר": "kosher", "אופציות טבעוניות": "vegan", "בר יין": "wine", "קוקטיילים": "cocktails"}
DAYS = "ראשון שני שלישי רביעי חמישי שישי שבת".split()


def book_link(md):
    """The place's own booking page, as its listing gives it."""
    m = re.search(r"https?://(?:www\.)?(?:ontopo\.co(?:m|\.il)|tabitisrael\.co\.il/(?!gift))/?[^\s)\"'<>]+", md)
    return re.sub(r"^http:", "https:", re.sub(r"\?(?:source|utm_source)=[^&]*$", "", m[0])) if m else None


def tabit(ps, hand):
    """Tabit takes the date, time and party size in the link, given the restaurant's id (tabitisrael.co.il/llms.txt)."""
    ids, links = ({k: v for n, v in (hand.get(x) or {}).items() for k in name_keys(n)} for x in ("tabit", "book"))
    for p in ps:
        ks = name_keys(p["name"])
        p["book"] = next((links[k] for k in ks if k in links), p.get("book"))
        m = re.search(r"tabitisrael.*[?&]orgId=([0-9a-f]{24})", p["book"] or "")
        if i := (m and m[1]) or ((not p["book"] or "tabitisrael" in p["book"]) and next((ids[k] for k in ks if k in ids), None)):
            p["tabit"] = i
            p.pop("book")
        elif not p["book"]:
            p.pop("book")
    return ps


def detail(md):
    """What a place's own page says: address, kind, price, hours."""
    first = lambda rx, s=md: (re.search(rx, s, re.M) or [None, None])[1]
    about = first(r"(?s)^## על [^\n]*\n\n([^\n]+)") or ""
    ll = re.search(r"waze\.com/ul\?ll=([\d.]+),([\d.]+)", md)
    rating = re.search(r"★\s*([\d.]+)|⭐\s*([\d.]+)", md)
    n = re.search(r"\(([\d,]+) ביקורות|· ([\d,]+) ביקורות", md)
    hours = {}
    table = md[md.find("## שעות פתיחה"):] if "## שעות פתיחה" in md else ""
    for i, d in enumerate(DAYS):
        m = re.search(rf"\n{d}\n\n(\d{{1,2}}:\d\d)–(\d{{1,2}}:\d\d)", table[:900])
        if m:
            hours[i] = [m[1].zfill(5), m[2].zfill(5)]
    price = re.findall(r"₪+", " ".join(re.findall(r"מחירים: \*\*(₪+)|בגוגל (₪+)", md)[0]) if re.search(r"מחירים: \*\*₪|בגוגל ₪", md) else "")
    return {"about": about, "summary": first(r"^> ([^\n]+)") or "", "at": [float(ll[1]), float(ll[2])] if ll else None,
            "rating": float(rating[1] or rating[2]) if rating else None, "reviews": int((n[1] or n[2]).replace(",", "")) if n else 0,
            "price": len(price[0]) if price else None, "hours": hours, "ig": first(r"\((https://www\.instagram\.com/[^)]+)\)"),
            "addr": first(r"\nכתובת\n\n([^\n]+)") or first(r"^📍 ([^\n⭐]+\d[^\n⭐]*)$") or first(r"איך מגיעים \*\*([^*]+)\*\*"),
            "book": book_link(md),
            "chef": first(r"## בקצרה[\s\S]*?\nשף\n\n([^\n]+)"), "kitchen": first(r"## בקצרה[\s\S]*?\nמטבח\n\n([^\n]+)"),
            "per": int(x) if (x := first(r"מ?כ?-?(\d{2,4}) ₪ לאדם")) else None}


def kind_of(what):
    return next(k for k, rx in KINDS if re.search(rx, what or "מסעדה"))


def tidy(d, name, what, tags, **more):
    blob = f"{what} {d['kitchen'] or ''} {d['about']} {' '.join(tags)}"
    return {k: v for k, v in {"name": name, "kind": kind_of(what), "what": what, "cuisine": next((c for c, rx in CUISINE if re.search(rx, blob)), None), "vibe": sorted({VIBES[t] for t in tags if t in VIBES}),
            **{k: d[k] for k in ("at", "addr", "rating", "reviews", "price", "hours", "ig", "chef", "per", "book")}, **more}.items() if v not in (None, "", [], {})}


def places():
    page = get(HAPPY + "/tel-aviv-happy-hours")
    cards = re.findall(r'(?s)<article class="vcard"(.*?)</article>', page)
    chef = sorted(set(re.findall(r"\(https://www\.happytlv\.com/fine-dining/([a-z0-9-]+)\)\s*$", get(HAPPY + "/fine-dining.md"), re.M)))
    attr = lambda c, a: html.unescape((re.search(f'data-{a}="([^"]*)"', c) or ["", ""])[1])
    urls = [f"{HAPPY}/tel-aviv-happy-hours/{urllib.parse.quote(attr(c, 'slug'))}" for c in cards] + [f"{HAPPY}/fine-dining/{s}" for s in chef]

    def page_of(u):
        try:
            return get(u + ".md")
        except Exception:
            return ""
    with ThreadPoolExecutor(5) as ex:
        pages = dict(zip(urls, ex.map(page_of, urls)))
    out, seen = [], {}
    for c, u in zip(cards, urls):
        name = text(re.search(r"(?s)<h3[^>]*>(.*?)</h3>", c)[1])
        d, tags = detail(pages[u]), attr(c, "tags").split("|")
        # "name, kind, street in hood: the deal" — the kind is missing when it is just a restaurant.
        parts = [p.strip() for p in d["summary"].split(",")]
        what = parts[1] if len(parts) > 2 and not re.search(r"\d|האפי", parts[1]) else ("בר יינות" if "בר יין" in tags and "קוקטיילים" not in tags else "מסעדה")
        spans = list(dict.fromkeys(re.findall(r"(\d\d:\d\d)–(\d\d:\d\d)", c)))
        happy = {"days": sorted({int(x) for x in attr(c, "days").split(",") if x.isdigit()}), "at": [list(s) for s in spans],
                 "deal": text((re.search(r'(?s)<p class="deal"[^>]*>(.*?)</p>', c) or ["", ""])[1])}
        p = tidy(d, name, what, tags, hood=attr(c, "hood"), happy=happy if spans else None, url=u)
        if attr(c, "lat"):
            p["at"] = [float(attr(c, "lat")), float(attr(c, "lng"))]
        out.append(p)
        for k in name_keys(name):
            seen[k] = p
    for u in urls[len(cards):]:
        md = pages[u]
        t = re.search(r"^# ([^\n]+)", md, re.M)
        if not t or "\n## בקצרה" not in md:                          # neighbourhood lists live under the same address
            continue
        en = re.search(r"\(([A-Za-z&' .0-9]+)\)", t[1])
        name = re.sub(r"\s*\([^)]*\)", "", t[1].split(":")[0]).strip()
        d = detail(md)
        both = next((seen[k] for k in name_keys(name) | ({key(en[1])} if en else set()) if k in seen), None)
        if both:                                                     # known for its happy hour: add the kitchen
            both.update({k: d[k] for k in ("chef", "per") if d[k]})
            continue
        what = "בר יין" if "בר שף ובר יין" in md else d["kitchen"] or "מסעדה"
        p = tidy(d, name, what, [], hood=(re.search(r"📍 ([^⭐\n\d]+?)(?: ⭐|\n)", md) or ["", ""])[1].strip(), en=en and en[1], url=u)
        p["kind"] = "wine" if "בר שף ובר יין" in md and not p.get("cuisine") else "eat"
        out.append(p)
    for p in out:
        p["id"] = "p-" + key(p["name"])[:40]
    return list({p["id"]: p for p in out}.values())


def link_groups(ps, groups):
    """Who is behind each place. A chef with two places is a group too."""
    by = {k: p for p in ps for k in name_keys(p["name"]) | {key(p.get("en"))} if k}
    for g in groups:
        for n in g["places"]:
            for k in name_keys(n):
                if k in by:
                    by[k]["group"] = g["id"]
    chefs = {}
    for p in ps:
        if p.get("chef") and not p.get("group"):
            chefs.setdefault(p["chef"], []).append(p)
    extra = []
    for c, L in chefs.items():
        if len(L) > 1:
            gid = "c-" + key(c)
            extra.append({"id": gid, "he": c, "en": c, "places": [p["name"] for p in L], "src": L[0]["url"]})
            for p in L:
                p["group"] = gid
    return groups + extra


# ── Openings ─────────────────────────────────────────────────────────────────
def openings(today):
    s = re.sub(r"(?s)<(script|style|svg).*?</\1>", " ", get("https://delivapp.com/il/he/local"))
    parts = [x for x in (text(x) for x in re.split(r"<[^>]+>", s)) if x and x != "·"]
    out = []
    for i, x in enumerate(parts[:-2]):
        m = re.fullmatch(r"(\d{1,2}) ב([א-ת]+)", x)
        if not m or m[2] not in HE or "תל אביב" not in parts[i - 1]:
            continue
        d = dt.date(today.year, HE[m[2]], int(m[1]))
        d = d.replace(year=d.year - 1) if d > today else d
        title, body = parts[i + 1], parts[i + 2]
        if (today - d).days > 75:
            continue
        words = {w for w in re.findall(r"[\w'׳]{3,}", title) if not re.search(r"נפתח|פותח|פתח|חדש|מסעד|תל|אביב|סניף|בתל|של|השף", w)}
        if any(len(words & o["w"]) >= 2 for o in out):               # the same place, reported again
            continue
        by = re.search(r"לפי ([^.]{2,30})\.?$", body)
        out.append({"id": "new-" + key(title)[:40], "type": "coming" if re.search(r"\bתפתח|\bייפתח|\bיפתח|עתיד", title) else "opening", "title": title, "date": d.isoformat(), "what": parts[i - 2], "via": by and by[1].strip(),
                    "src": "https://delivapp.com/il/he/local", "w": words})
    return [{k: v for k, v in o.items() if k != "w" and v} for o in out]


# ── Exhibitions ──────────────────────────────────────────────────────────────
MON = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"
ONE = rf"\d{{1,2}}[./]\d{{1,2}}[./]\d{{2,4}}|{MON} \d{{1,2}}(?:, ?20\d\d)?|\d{{1,2}} {MON}(?: 20\d\d)?"
RANGE = re.compile(rf"({ONE})\s*[-–—]\s*({ONE})", re.I)


def day(s, year=None):
    s = s.lower()
    if m := re.fullmatch(r"(\d{1,2})[./](\d{1,2})[./](\d{2,4})", s):
        y = int(m[3])
        return dt.date(y + 2000 if y < 100 else y, int(m[2]), int(m[1]))
    mon = EN[re.search(MON, s)[0][:3]]
    y = re.search(r"20\d\d", s)
    return dt.date(int(y[0]) if y else year, mon, int(re.search(r"\b\d{1,2}\b", s)[0]))


def span(s):
    """Dates of a run, whichever way round it was written (Hebrew pages put the end first)."""
    m = RANGE.search(s)
    if not m:
        return None
    try:
        b = day(m[2])
        a = day(m[1], b.year)
        if a > b and not re.search(r"\d{4}|[./]\d\d$", m[1]):
            a = a.replace(year=a.year - 1)
        return (min(a, b), max(a, b))
    except (ValueError, TypeError, KeyError):
        return None


def runs(url, venue, kind, block, title, artist=None, only=None, img=r'(?:src|data-src)="([^"]+\.(?:jpe?g|png|webp)[^"]*)"'):
    """Exhibitions on a page where each one is a repeating block of HTML with a date range."""
    s, out = get(url), []
    for b in re.split(block, s)[1:]:
        sp = span(text(re.sub(r"</?(?:span|b|i|em|strong)[^>]*>", "", b[:9000])))
        t = re.search(title, b, re.S)
        if not sp or not t or (only and not re.search(only, b[:9000])):
            continue
        a = artist and re.search(artist, b, re.S)
        href, pic = re.search(r'href="([^"#]+)"', b), re.search(img, b)
        out.append({"title": text(t[1]), "artist": text(a[1]) if a else None, "from": sp[0].isoformat(), "to": sp[1].isoformat(), "venue": venue, "kind": kind,
                    "url": urllib.parse.urljoin(url, html.unescape(href[1])) if href else url, "image": urllib.parse.urljoin(url, html.unescape(pic[1])) if pic else None})
    return out


def tama():
    """Tel Aviv Museum of Art: the list is drawn by script, the pages are not."""
    s = get("https://www.tamuseum.org.il/sitemap.xml")
    new = (dt.date.today() - dt.timedelta(days=420)).isoformat()
    urls = [u for u, d in re.findall(r"(?s)<loc>([^<]+/he/exhibition/[^<]+)</loc>.*?<lastmod>([^<]+)</lastmod>", s) if d >= new][:70]

    def one(u):
        try:
            p = get(u)
        except Exception:
            return None
        t = re.search(r'og:title" content="([^"]+?) / ', p)
        sp = span(text((re.search(r"תאריך\s*</div>\s*<div[^>]*>(.*?)</div>", p, re.S) or ["", ""])[1]))
        # Pictures there are signed for a day only, so they are not kept.
        return t and sp and {"title": text(t[1]), "from": sp[0].isoformat(), "to": sp[1].isoformat(), "venue": "Tel Aviv Museum of Art", "kind": "museum", "url": u}
    with ThreadPoolExecutor(6) as ex:
        return [x for x in ex.map(one, urls) if x]


SHOWS = {
    "tama": tama,
    "muza": lambda: runs("https://www.eretzmuseum.org.il/exhibitions/", "MUZA – Eretz Israel Museum", "museum", r"<li><figure>", r"<h3[^>]*>(.*?)(?:<span>|</h3>)", r"<h3[^>]*>.*?<span>(.*?)</span>"),
    "artport": lambda: runs("https://www.artport.art/exhibitions/", "Artport", "indie", r'(?=<a href="https://www\.artport\.art/exhibition/)', r"<h2[^>]*>(.*?)</h2>", r"<h3[^>]*>(.*?)</h3>"),
    "dvir": lambda: runs("https://dvirgallery.com/exhibitions/", "Dvir Gallery", "gallery", r"(?=<li)", r"<h2[^>]*>(.*?)</h2>", r'class="subtitle">(.*?)</span>', only=None),
    "gordon": lambda: runs("https://www.gordongallery.co.il/", "Gordon Gallery", "gallery", r'role="listitem" class="homecmsitem', r'headingbold">(.*?)</div>', r'headingnormal">(.*?)</div>', only="TEL AVIV", img=r"url\(&quot;(.*?)&quot;"),
    "rawart": lambda: runs("http://www.rawart-gallery.com/", "RawArt Gallery", "gallery", r'(?=<a class="exhibition-list-a")', r'exhibition-name">(?:\s*<span.*?</span>)?(.*?)</p>'),
    "braverman": lambda: runs("https://bravermangallery.com/exhibitions/", "Braverman Gallery", "gallery", r'(?=<h\d class="elementor-heading-title)', r"<h\d[^>]*>(.*?)</h\d>", r'elementor-clearfix">(.*?)</div>'),
    "noga": lambda: runs("https://www.nogagallery.com/exhibitions", "Noga Gallery", "gallery", r"On View:", r"<h\d[^>]*>(.*?)</h\d>"),
}


def exhibitions(today):
    out, failed = [], []

    def one(item):
        try:
            return item[0], item[1]()
        except Exception as e:
            log.warning(f"exhibitions {item[0]}: {e}")
            return item[0], []
    with ThreadPoolExecutor(4) as ex:
        for name, L in ex.map(one, SHOWS.items()):
            live = [x for x in L if x["to"] >= today.isoformat() and x["from"] <= (today + dt.timedelta(days=60)).isoformat()
                    and dt.date.fromisoformat(x["to"]) - dt.date.fromisoformat(x["from"]) < dt.timedelta(days=1500)]
            log.info(f"exhibitions {name}: {len(L)} read, {len(live)} on or soon")
            if not L:
                failed.append(name)
            for x in live:
                out.append({k: v for k, v in {**x, "id": f"s-{name}-{key(x['title'])[:40]}", "src": name}.items() if v})
    return list({x["id"]: x for x in out}.values()), failed


# ── Save ─────────────────────────────────────────────────────────────────────
def collect(with_db=None):
    today = dt.date.today()
    hand = json.loads((HERE / "around.json").read_text(encoding="utf8"))
    rows, failed = [], set()

    def safe(fn, name, *a):
        try:
            return fn(*a)
        except Exception as e:
            log.warning(f"{name}: {e}")
            return []
    ps = safe(places, "places")
    if len(ps) < 60:
        failed.add("place")
    else:
        tabit(ps, hand)
        for g in link_groups(ps, hand["groups"]):
            rows.append(("group", "g-" + g["id"], g))
        rows += [("place", p["id"], p) for p in ps]
    new = safe(openings, "openings", today)
    if not new:
        failed.add("opening")
    shows, bad = safe(exhibitions, "exhibitions", today) or ([], list(SHOWS))
    failed |= {"s-" + b for b in bad}
    moves = hand["moves"] + (new or [])
    if with_db:
        import booking
        moves = booking.run(with_db, moves + with_db(lambda c: still_waiting(c, moves)), hand)
    rows += [("move", m["id"], m) for m in moves] + [("night", "n-" + n["id"], n) for n in hand["nights"]]
    rows += [("show", s["id"], s) for s in shows + hand.get("shows", [])]
    return rows, failed


def still_waiting(conn, moves):
    """Places the news page has dropped but that may only now start taking bookings: kept for 200 days."""
    from booking import key as k, place_name
    cur = conn.cursor()
    cur.execute("SELECT to_regclass('around')")
    if not cur.fetchone()[0]:
        return []
    cur.execute("SELECT data FROM around WHERE kind = 'move' AND id LIKE 'new-%%' AND data ? 'title' AND NOT data ? 'book' AND NOT data ? 'walkin' AND (data->>'date')::date > current_date - 200")
    have, ids = {k(m.get("place") or place_name(m["title"])) for m in moves}, {m["id"] for m in moves}
    return [d for (d,) in cur.fetchall() if d["id"] not in ids and k(place_name(d["title"])) not in have]


def run(with_db):
    from psycopg2.extras import execute_values, Json
    rows, failed = collect(with_db)

    def write(conn):
        cur = conn.cursor()
        cur.execute("CREATE TABLE IF NOT EXISTS around (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data JSONB NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())")
        execute_values(cur, "INSERT INTO around (id, kind, data) VALUES %s ON CONFLICT (id) DO UPDATE SET kind=EXCLUDED.kind, data=EXCLUDED.data, at=now()",
                       [(i, k, Json(d)) for k, i, d in dict(((r[1], r) for r in rows)).values()])
        # Gone from a healthy source → gone here. A failed one keeps what it had, for two weeks.
        cur.execute("SELECT id, kind, data->>'src' FROM around WHERE NOT id = ANY(%s)", ([r[1] for r in rows],))
        gone = [i for i, k, src in cur.fetchall() if not ((k in ("place", "group") and "place" in failed) or (k == "move" and i.startswith("new-") and "opening" in failed) or f"s-{src}" in failed)]
        cur.execute("DELETE FROM around WHERE id = ANY(%s) OR at < now() - interval '14 days'", (gone,))
        conn.commit()
        log.info(f"around: {len(rows)} saved, {len(gone)} gone, failed: {sorted(failed) or 'none'}")
    with_db(write)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if a.out:
        rows, failed = collect()
        json.dump([{"kind": k, "id": i, "data": d} for k, i, d in rows], open(a.out, "w"), ensure_ascii=False, indent=1)
        print(len(rows), "rows; failed:", sorted(failed))
    else:
        from refresh_all import with_db
        run(with_db)
