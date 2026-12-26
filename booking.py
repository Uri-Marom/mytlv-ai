"""Has a new place started taking bookings? Run by around.py after every refresh.

Ontopo's own list of restaurants is not kept up (ARC opened in December 2026 and was
not in it) and its search is closed to robots, so we look where booking links appear:
  1. Ontopo's food magazine, which writes about new places and links to their page;
  2. the place's own site, when around.json knows it ("sites": name → address);
  3. a link found by hand (around.json "book": name → address).
Pages seen are kept in the table `booking`, so a place is recognised whenever it opens.
"""
import html, json, logging, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger("booking")
MAG = "https://ontopo.com/magazine/"
PAGE = re.compile(r"ontopo\.com/(?:he|en)/il/page/(\w+)")
LINK = re.compile(r"""https?://(?:www\.)?(?:ontopo\.com/\w\w/il/page/\w+|tabitisrael\.co\.il/[^"'\\\s<>]+)""")
# Counter food: there is no table to book.
NO_TABLES = re.compile(r"בורקס|שווארמ|סמאש|המבורגר|פלאפל|פיצרי|גלידרי|מאפי|טראק|דוכן")


def get(u):
    r = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
    return urllib.request.urlopen(r, timeout=20).read().decode("utf-8", "replace")


def key(s):
    s = re.sub(r"^(?:ה?מסעדת|ה?מסעדה|השף|הכשרה|הדגל|the)\s+", "", re.sub(r"\s+", " ", s or "").strip(), flags=re.I)
    s2 = re.sub(r"^(?:השף|הכשרה|הדגל|של)\s+", "", s)
    while s2 != s:
        s, s2 = s2, re.sub(r"^(?:השף|הכשרה|הדגל|של)\s+", "", s2)
    return re.sub(r"[^\wא-ת]", "", s.lower())


def place_name(title):
    """The place in a headline: 'עפריט, השיפודייה החדשה של …, נפתחה בתל אביב' → 'עפריט'."""
    if m := re.search(r'["“״]([^"”״]{2,30})["”״]', title):
        return m[1]
    if m := re.search(r"(?:תפתח|יפתח|פותחת?|פתחה?) את (.+?)(?=,| ב[א-ת]|$)", title):
        return m[1].strip()
    s = re.split(r",| נפתחה?\b| תיפתח| ייפתח| פתחה?\b| פותחת?\b| של (?=[א-ת])", title)[0].strip()
    if re.match(r"מסעדת (?:השף|הדגל)", s) or s in ("מסעדה", "מסעדה חדשה"):
        s = m[0] if (m := re.search(r"[A-Z][A-Za-z0-9&' ]*[A-Za-z0-9]", title)) else s
    return re.sub(r"^מסעדת\s+", "", s)


def read_page(i):
    """(name, city, open for bookings) of one restaurant's Ontopo page."""
    try:
        p = get(f"https://ontopo.com/he/il/page/{i}")
    except Exception:
        return None
    t = re.search(r"<title[^>]*>(.*?):", p, re.S)
    if not t:
        return None
    t = html.unescape(t[1]).strip()
    c = re.search(r"\s(?:-\s*)?(תל אביב(?:[- ]יפו)?)$", t)
    return (t[:c.start()].strip(" -") if c else t), "tlv" if c else "", "הזמינו שולחן ב" in p


def site_link(url):
    try:
        m = LINK.search(html.unescape(get(url)))
        return m and m[0]
    except Exception as e:
        log.warning(f"booking: {url}: {e}")


def discover(known, days=0):
    """Restaurant pages the magazine links to that we have not read. `days`: also look back."""
    text = get(MAG + "feed/")
    if days:
        import datetime as dt
        since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
        posts = []
        for x in get(MAG + "post-sitemap.xml").split("<url>"):
            d = re.search(r"<lastmod>[^\d]*([\d-]{10})", x)
            m = re.search(r"<loc>\s*(?:<!\[CDATA\[)?(https://ontopo\.com/magazine/(?!en/|sr/|ro/)[^\]<]+)", x)
            if d and m and d[1] >= since:
                posts.append(m[1])
        log.info(f"booking: looking back at {len(posts)} posts")
        def one(u):
            try: return get(u)
            except Exception: return ""
        with ThreadPoolExecutor(4) as ex:
            text += " ".join(ex.map(one, posts[-150:]))
    return [i for i in dict.fromkeys(PAGE.findall(text)) if i not in known]


def attach(moves, pages, hand):
    """Give each opening its name, and a booking link once there is one."""
    ours = {}
    for i, (name, city, live) in pages.items():
        if city and live:
            ours.setdefault(key(name), f"https://ontopo.com/he/il/page/{i}")
    book, sites = ({key(k): v for k, v in (hand.get(x) or {}).items()} for x in ("book", "sites"))
    for m in moves:
        if m["type"] == "closing":
            continue
        name = m.get("place") or place_name(m["title"])
        m["name"] = name
        if NO_TABLES.search(m.get("title") or name):
            m["walkin"] = True
            continue
        k = key(name)
        check = {key(n): u for n, u in (hand.get("check") or {}).items()}.get(k)
        link = book.get(k) or ours.get(k) or (sites.get(k) and site_link(sites[k]))
        if link:
            # A Tabit page may exist before bookings open, and we cannot tell: let people look.
            m["check" if "tabitisrael" in link else "book"] = link
        elif check:
            m["check"] = check
    return moves


def run(with_db, moves, hand):
    """Never fails the refresh: without news, what was known still applies."""
    def load(conn):
        cur = conn.cursor()
        cur.execute("CREATE TABLE IF NOT EXISTS booking (id TEXT PRIMARY KEY, name TEXT, city TEXT, live BOOLEAN, seen TIMESTAMPTZ NOT NULL DEFAULT now())")
        conn.commit()
        cur.execute("SELECT id, name, city, live FROM booking")
        return {r[0]: r[1:] for r in cur.fetchall()}
    pages = with_db(load)
    try:
        new = discover(pages, days=0 if pages else 90)
        # A page can exist before bookings start: look again at the ones for our openings.
        want = {key(m.get("place") or place_name(m["title"])) for m in moves if m["type"] != "closing"}
        again = [i for i, p in pages.items() if not p[2] and key(p[0]) in want]
        with ThreadPoolExecutor(4) as ex:
            got = {i: p for i, p in zip(new + again, ex.map(read_page, new + again)) if p}
        pages.update(got)
        def save(conn):
            from psycopg2.extras import execute_values
            if got:
                execute_values(conn.cursor(), "INSERT INTO booking (id, name, city, live) VALUES %s ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, city=EXCLUDED.city, live=EXCLUDED.live, seen=now()",
                               [(i, *p) for i, p in got.items()])
                conn.commit()
        with_db(save)
        log.info(f"booking: {len(new)} new pages, {len(pages)} known")
    except Exception as e:
        log.warning(f"booking: {e}")
    attach(moves, pages, hand)
    log.info("booking: " + ", ".join(f"{m['name']}{' ✓' if m.get('book') else ' (Tabit page)' if m.get('check') else ' (walk in)' if m.get('walkin') else ''}" for m in moves if m.get("name")))
    return moves
