"""
Classical music in Tel Aviv, beyond the Philharmonic, the Opera and the Conservatory
(those are in scraper_stages.py). Added 26 Dec 2026.

  venue_ico, venue_isorl, venue_jcamerata, venue_jso, venue_barrocade, venue_tau
                  orchestras and Tel Aviv University's music school (SmarTicket;
                  settings in scraper_indie.SMART). They play all over the country:
                  only dates in a Tel Aviv hall are kept.
  venue_annette   Studio Annette, the Felicja Blumental centre: chamber music most nights
  kupatbravo      ticket agency; its classical shelf has visiting orchestras and festivals

    python scraper_classical.py           # all, prints a summary
"""
import html, logging, re, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from urllib.parse import quote

from scraper_culture import _get, _strip
from scraper_indie import CLASSICAL_RE, FAMILY_RE, JAZZ_RE, SKIP_RE, scrape_smarticket

log = logging.getLogger("classical")
WORKS = re.compile(r"באך|מוצ[א]?רט|בטהובן|ברהמס|שופן|שוברט|שומאן|ויואלדי|שוסטקוביץ|מנדלסון|היידן|דבוז|צ'?ייקובסקי|פורה|בולאנז|פסנתר|כינור|צ['׳]?לו|חליל|רביעיי?ת|שלישיי?ת|חמישיי?ת|"
                   r"אנסמבל|תזמורת|סונט|רסיטל|אריות|לידר|quartet|recital|sonata", re.I)


def _t(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def _meta(page, prop):
    m = re.search(rf'<meta[^>]+(?:property|name)="{prop}"[^>]+content="([^"]*)"', page)
    return html.unescape(m[1]).strip() if m else None


COMPOSERS = re.compile(WORKS.pattern.split("|פסנתר")[0] + r"|סונט|לידר|קונצ'?רטו", re.I)       # an instrument in a blurb proves nothing


def _music(title, about=""):
    """(subcategory, tag) of a night at a mostly classical place."""
    if JAZZ_RE.search(title) or (JAZZ_RE.search(about) and not WORKS.search(title)):
        return "jazz", "Jazz"
    ok = WORKS.search(title) or CLASSICAL_RE.search(title) or COMPOSERS.search(about)
    return ("classical", "Classical") if ok else ("live", "Live Music")


def annette_card(block, today):
    """One card of the calendar → (title, date, page, tickets, image), None when it is not for us."""
    a = re.search(r'<a href="([^"]+)"[^>]*title="([^"]*)"', block)
    d = re.search(r'show-date">\s*(\d{1,2})\.(\d{1,2})(?:\.(\d\d))?', block)
    if not a or not d:
        return None
    day = date(2000 + int(d[3]) if d[3] else today.year, int(d[2]), int(d[1]))
    title = html.unescape(a[2]).strip()
    if day < today or FAMILY_RE.search(title) or SKIP_RE.search(title):
        return None
    tickets, img = re.search(r'tickets-link"\s*href="([^"]+)"', block), re.search(r"url\('([^']+)'\)", block)
    return title, day, a[1], tickets and tickets[1], img and img[1]


def scrape_annette():
    cards = [c for b in re.split(r'<div class="show-thumb"', _get("https://fbmc.co.il/"))[1:] if (c := annette_card(b, date.today()))]

    def one(c):
        title, day, url, tickets, img = c
        try:
            body = re.split(r"<footer|class=\"show-thumb\"", re.sub(r"(?s)<(script|style).*?</\1>", " ", _get(url)))[0]
        except Exception as e:
            log.warning(f"annette: {title}: {e}")
            body = ""
        text = _t(body)
        at = re.search(r"\d{1,2} ב[א-ת]+, 20\d\d\s+(\d{1,2}:\d\d)", text)
        here = not at or "שביל המרץ" in text[at.end():at.end() + 60]
        about = re.sub(r"^\s*(?:שביל המרץ 2)?\s*(?:תל אביב)?\s*(?:להזמנת כרטיסים)?\s*", "", text[at.end():]) if at else ""
        sub, tag = _music(title, about[:400])
        return here and dict(
            source="venue_annette", source_id=f"{re.sub(r'[^0-9a-z%-]', '', url.rstrip('/').split('/')[-1].lower())[:80]}-{day}", title=title, description=about[:600],
            category="music", subcategory=sub, venue_name="Studio Annette", event_date=day, start_time=at[1].zfill(5) if at else None,
            image_url=img, ticket_url=tickets or url, source_url=url, tags=[tag])
    with ThreadPoolExecutor(4) as ex:
        return [e for e in ex.map(one, cards) if e]


SESSION = re.compile(r'data-seance-id="(\d+)"\s+data-city="([^"]*)"\s+data-date-day="(20\d\d-\d\d-\d\d)"(.*?)(?=data-seance-id=|</section>|$)', re.S)


def bravo_sessions(page):
    """Tel Aviv dates of one production: [(id, date, time, hall, price)]."""
    out = []
    for sid, city, day, rest in SESSION.findall(page):
        t = re.search(r"(?:&middot;|·)\s*(\d{1,2}:\d\d)", rest)
        hall, price = re.search(r'data-hall="([^"]*)"', rest), re.search(r'session-price">\s*(\d+)', rest)
        if "תל אביב" in city:
            out.append((sid, date.fromisoformat(day), t and t[1].zfill(5), html.unescape(hall[1]) if hall else None, int(price[1]) if price else None))
    return out


def scrape_bravo():
    base = "https://kupatbravo.co.il"
    shows = dict(re.findall(r'<h2><a href="(/announce/[\w-]+)">(.*?)</a></h2>', _get(base + "/list/section:5/city:1/"), re.S))

    def one(x):
        path, title = x[0], _t(x[1])
        if FAMILY_RE.search(title) or SKIP_RE.search(title):
            return []
        try:
            page = _get(base + path)
        except Exception as e:
            log.warning(f"bravo: {title}: {e}")
            return []
        about, img = _meta(page, "og:description") or _meta(page, "description") or "", _meta(page, "og:image")
        return [dict(source="kupatbravo", source_id=sid, title=title, description=_strip(about)[:600], category="music", subcategory="classical", venue_name=hall, event_date=d,
                     start_time=t, price_min=p, image_url=img, ticket_url=base + path, source_url=base + path, tags=["Classical"])
                for sid, d, t, hall, p in bravo_sessions(page) if date.today() <= d <= date.today() + timedelta(300)]
    with ThreadPoolExecutor(4) as ex:
        return [e for L in ex.map(one, shows.items()) for e in L]


SHOPS = ["venue_ico", "venue_isorl", "venue_jcamerata", "venue_jso", "venue_barrocade", "venue_tau"]
SCRAPERS = {"venue_annette": scrape_annette, "kupatbravo": scrape_bravo, **{s: (lambda s=s: scrape_smarticket(s)) for s in SHOPS}}

if __name__ == "__main__":
    from venues import canonical_venue
    for name in sys.argv[1:] or SCRAPERS:
        rows = SCRAPERS[name]()
        print(f"\n{name}: {len(rows)}")
        for e in rows:
            v = canonical_venue(e["venue_name"])
            print(f"  {e['event_date']} {e['start_time']} {e['title'][:50]} | {v['name'] if v else '?? ' + str(e['venue_name'])} | {e['subcategory']} | {e.get('price_min')}")
