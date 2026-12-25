"""
FOMO — the city's big stages and one more ticket office. Plain HTTP. 25 Dec 2026.

  venue_cameri   Cameri Theatre        week-by-week calendar on the homepage
  venue_habima   Habima Theatre        repertoire page → each show's dates
  venue_lessin   Beit Lessin           one table of every performance
  venue_opera    Israeli Opera         WordPress list of shows → each show's dates
  venue_ipo      Israel Philharmonic   month calendar
  venue_icm      Israeli Conservatory  concert cards; also "HaMachlaka" jazz club
  eventer        Eventer (ticketing)   the lists on its front page

Children's shows, tours and performances in other cities are left out.

    python scraper_stages.py               # all, prints a summary
    python scraper_stages.py cameri icm    # some
"""
import html, json, logging, re, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from urllib.parse import quote, unquote

import requests
from bs4 import BeautifulSoup

from scraper_culture import HE_MONTHS, TZ, _get, _slug, _strip, _txt
from scraper_indie import FAMILY_RE, JAZZ_RE, NOT_TLV, SKIP_RE, genre_tags
from venues import canonical_venue

log = logging.getLogger("stages")
AHEAD = 150                                             # days


def _soon(d):
    return date.today() <= d <= date.today() + timedelta(AHEAD)


def _event(source, venue, sid, title, d, time_, **kw):
    e = dict(source=source, source_id=str(sid)[:150], title=title, description="", category="cultural",
             subcategory="theater", venue_name=venue, event_date=d, start_time=time_, end_time=None,
             price_min=None, price_max=None, image_url=None, ticket_url=None, source_url=None, tags=["Theater"])
    e.update(kw)
    return e


def _pages(urls, n=4):
    """[(url, html)], leaving out the ones that fail."""
    def go(u):
        try:
            return u, _get(u)
        except requests.RequestException as e:
            log.warning("%s: %s", unquote(u), e)
            return u, None
    with ThreadPoolExecutor(n) as ex:
        return [(u, t) for u, t in ex.map(go, urls) if t]


def _og(soup, prop):
    m = soup.select_one(f'meta[property="og:{prop}"]')
    return (m.get("content") or "").strip() if m else ""


def _https(u):
    return quote(html.unescape(u), safe=":/?&=%#+,;@!()~") if u and u.startswith("http") else None


def _day(dm):
    """"29.12" with no year → the closest one, allowing for the last few days."""
    d, m = map(int, dm.split(".")[:2])
    t = date.today()
    x = date(t.year, m, d)
    return x if x >= t - timedelta(60) else date(t.year + 1, m, d)


# ── Theatres ─────────────────────────────────────────────────────────────────

def scrape_cameri():
    out = []
    for box in BeautifulSoup(_get("https://www.cameri.co.il/"), "html.parser").select(".day-box"):
        dm = _txt(box.select_one(".day-date"))
        if not re.fullmatch(r"\d{1,2}\.\d{1,2}", dm) or not _soon(d := _day(dm)):
            continue
        for show in box.select(".show-item"):
            title, kind = _txt(show.select_one("h3")), _txt(show.select_one(".category"))
            if not title or FAMILY_RE.search(f"{title} {kind}") or "ילדים" in kind or SKIP_RE.search(title):
                continue
            img, page = show.select_one("img"), show.select_one("a.show-img-link")
            for a in show.select(".shows-times a[href]"):
                if m := re.search(r"\d{1,2}:\d{2}", _txt(a)):
                    out.append(_event("venue_cameri", "Cameri Theatre", a["href"].rstrip("/").split("/")[-1],
                                      title, d, m[0].zfill(5), description=kind if kind != "הצגות הקאמרי" else "",
                                      image_url=_https(img and img.get("src")), ticket_url=a["href"],
                                      source_url=_https(page and page.get("href")) or a["href"]))
    return out


def scrape_habima():
    soup = BeautifulSoup(_get("https://www.habima.co.il/" + quote("רפרטואר") + "/"), "html.parser")
    urls = dict.fromkeys(_https(a["href"]) for a in soup.select("a[href*='habima.co.il/shows/']"))
    out = []
    for url, text in _pages(urls):
        page = BeautifulSoup(text, "html.parser")
        title = _txt(page.select_one("main h1")) or re.sub(r"\s*-\s*הבימה$", "", _og(page, "title"))
        blurb = _og(page, "description")
        desc = page.select_one(".show-desc")
        if not title or FAMILY_RE.search(f"{title} {blurb}"):
            continue
        img = _og(page, "image") or next((i.get("src") for i in page.select("main img[src*=uploads]")), None)
        for li in page.select(".presentations li"):
            t, a = li.select_one("time[datetime]"), li.select_one("a[href]")
            if not t or not a:
                continue
            at = datetime.fromisoformat(t["datetime"].strip())
            if _soon(at.date()):
                out.append(_event("venue_habima", "Habima Theatre", a["href"].rstrip("/").split("/")[-1], title,
                                  at.date(), f"{at:%H:%M}", image_url=_https(img), ticket_url=a["href"],
                                  source_url=url, description=blurb or _txt(desc and desc.select_one("p"))[:500]))
    return out


def scrape_lessin():
    soup = BeautifulSoup(_get("https://www.lessin.co.il/" + quote("הצגות") + "/"), "html.parser")
    out, seen, shows = [], set(), {}
    for tr in soup.select("tr[data-date]"):
        a, show = tr.select_one("a[href*='eWeb/event']"), tr.select_one("a[href*='/shows/']")
        m = a and re.search(r"\d{1,2}:\d{2}", _txt(a))
        title = _txt(show)
        if not m or not title or a["href"] in seen or FAMILY_RE.search(title) or SKIP_RE.search(title) or "סיור" in title:
            continue
        seen.add(a["href"])
        d = datetime.strptime(tr["data-date"], "%d-%m-%Y").date()
        if _soon(d):
            url = _https(show["href"])
            shows.setdefault(url, None)
            out.append(_event("venue_lessin", "Beit Lessin", a["href"].rstrip("/").split("/")[-1], title, d,
                              m[0].zfill(5), ticket_url=a["href"], source_url=url))
    for url, text in _pages(shows):
        page = BeautifulSoup(text, "html.parser")
        shows[url] = (_https(_og(page, "image")), _og(page, "description")[:500])
    for e in out:
        e["image_url"], e["description"] = shows.get(e["source_url"]) or (None, "")
    return out


# ── Music ────────────────────────────────────────────────────────────────────

BALLET = re.compile(r"בלט|מחול|\bballet\b|להקת|ריקוד", re.I)


def scrape_opera():
    links = []
    for p in (1, 2):
        r = json.loads(_get(f"https://www.israel-opera.co.il/wp-json/wp/v2/show?per_page=100&page={p}&_fields=link,title"))
        links += [(x["link"], _strip(x["title"]["rendered"])) for x in r]
        if len(r) < 100:
            break
    names = {u: t for u, t in links if not FAMILY_RE.search(t) and not SKIP_RE.search(t) and not re.search("ילדים|סיור|הרצא|במלון|סופ.ש", t)}
    out = []
    for url, text in _pages(names, 5):
        page, title = BeautifulSoup(text, "html.parser"), names[url]
        [x.extract() for x in page(["script", "style", "header", "footer"])]
        body = _txt(page)
        blurb = body.split("עמוד הבית")[0][-400:]
        if re.search(r"לכל המשפחה|לילדים", blurb) or NOT_TLV.search(f"{title} {blurb}"):
            continue
        for tr in page.select("tr.shows-table-row"):
            m, t = re.search(r"(\d\d)/(\d\d)/(20\d\d)", _txt(tr)), re.search(r"\b\d{1,2}:\d{2}\b", _txt(tr))
            if not m or not t or NOT_TLV.search(_txt(tr)):
                continue
            d = date(int(m[3]), int(m[2]), int(m[1]))
            if _soon(d):
                a = tr.select_one("a[href*='order/']")
                dance = BALLET.search(title)
                out.append(_event("venue_opera", "Tel Aviv Opera House", f"{_slug(url)[:90]}-{d}-{t[0]}", title, d,
                                  t[0].zfill(5), image_url=_https(_og(page, "image")), source_url=url,
                                  ticket_url=a["href"] if a else url,
                                  **(dict(category="dance", subcategory="show", tags=["Dance"]) if dance else
                                     dict(category="music", subcategory="classical", tags=["Classical"]))))
    return out


def scrape_ipo(months=5):
    first = date.today().replace(day=1)
    out, seen = [], set()
    ym = [((first.month - 1 + i) % 12 + 1, first.year + (first.month - 1 + i) // 12) for i in range(months)]
    base = "https://www.ipo.co.il/" + quote("לוח-שנה") + "/"
    for url, text in _pages([f"{base}?month={m}&y={y}" for m, y in ym], 2):
        m, y = map(int, re.search(r"month=(\d+)&y=(\d+)", url).groups())
        for day in BeautifulSoup(text, "html.parser").select("li.loop-day[data-day]"):
            for li in day.select("li.event-single-item[data-event-id]"):
                label = _txt(day.select_one(".popup-header .month"))
                if label and label != HE_MONTHS[m - 1]:             # neighbouring month's days
                    continue
                title = _txt(li.select_one(".title"))
                sub, place = _txt(li.select_one(".subtitle")), _txt(li.select_one(".location"))
                t = re.search(r"\d{1,2}:\d{2}", _txt(li.select_one(".time")))
                d = date(y, m, int((_txt(day.select_one(".popup-header .day")) or day["data-day"]).split(".")[0]))
                if (li["data-event-id"] in seen or not title or not t or "תל אביב" not in place or not _soon(d)
                        or FAMILY_RE.search(f"{title} {sub}") or re.search("שעת סיפור|שמוליקיפוד|דירה להשכיר|מפתח סול", f"{title} {sub}")):
                    continue
                seen.add(li["data-event-id"])
                img = re.search(r'url\((https?://[^)]+)\)', str(li))
                link = _https(li.select_one("a[href]")["href"])
                out.append(_event("venue_ipo", "Heichal HaTarbut", li["data-event-id"], title, d, t[0].zfill(5),
                                  description=sub, image_url=_https(img and img[1]), ticket_url=link, source_url=link,
                                  category="music", subcategory="classical", tags=["Classical"]))
    return out


def scrape_icm():
    out = {}
    for card in BeautifulSoup(_get("https://www.icm.org.il/"), "html.parser").select(".uc_carousel_item"):
        when, a = _txt(card.select_one(".event_date")), card.select_one("a[href*='/event/']")
        m, t = re.search(r"(\d\d)\.(\d\d)\.(20\d\d)", when), re.search(r"\d{1,2}:\d{2}", when)
        title, series = _txt(card.select_one(".uc_post_title")), _txt(card.select_one(".label-name"))
        if not m or not t or not a or not title or FAMILY_RE.search(f"{title} {series}"):
            continue
        d = date(int(m[3]), int(m[2]), int(m[1]))
        if not _soon(d):
            continue
        img = card.select_one("img[src]")
        jazz = JAZZ_RE.search(f"{title} {series}")
        out[a["href"]] = _event("venue_icm", "Israeli Conservatory", f"{_slug(a['href'])}-{d}", title, d,
                                t[0].zfill(5), description=series, image_url=_https(img and img["src"]),
                                ticket_url=a["href"], source_url=a["href"], category="music",
                                subcategory="jazz" if jazz else "classical", tags=["Jazz" if jazz else "Classical"])
    return list(out.values())


# ── Eventer ──────────────────────────────────────────────────────────────────
# Its front page lists ~90 events across the country. Each has a small JSON file.

def _find(o, key):
    if isinstance(o, dict):
        if o.get(key):
            return o[key]
        o = list(o.values())
    if isinstance(o, list):
        for x in o:
            if (v := _find(x, key)):
                return v
    return None


def _local_time(s):
    """"2027-01-02 22:00" is already Israel time; "…Z" is not."""
    t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return t.astimezone(TZ) if t.tzinfo else t


def scrape_eventer():
    base, names = "https://www.eventer.co.il", {}
    for s in json.loads(_get(f"{base}/sliders/list.js")):
        for x in s.get("slides") or []:
            if x.get("slideType") == 5 and x.get("linkName"):
                names[x["linkName"]] = x
    out = []
    for url, text in _pages([f"{base}/events/explainNames/{quote(n)}.js" for n in names]):
        try:
            ev = json.loads(text)["event"]
        except (ValueError, KeyError):
            continue
        slide = names[unquote(url.split("/")[-1][:-3])]
        sched, loc = ev.get("schedule") or {}, ev.get("location") or {}
        start, end = sched.get("start") or _find(ev, "startDate"), sched.get("end") or _find(ev, "endDate")
        place = " ".join(str(v) for k, v in loc.items() if isinstance(v, str) and k != "timezone")
        title = _strip(ev.get("name") or slide.get("title"))
        venue = canonical_venue(place, slide.get("subTitle"), title)
        if NOT_TLV.search(f"{place} {slide.get('subTitle') or ''} {title}"):
            continue
        if not start or not title or not (venue or re.search(r"תל[\s-]?אביב|יפו|tel[\s-]?aviv|jaffa", place, re.I)):
            continue
        a, b = _local_time(start), _local_time(end) if end else None
        if not _soon(a.date()) or FAMILY_RE.search(title):
            continue
        about = _strip(ev.get("description") or "")
        genres = genre_tags(f"{title} {about}")
        if re.search(r"סטנד[\s-]?אפ|stand[\s-]?up", title, re.I):
            cat = ("standup", "show", ["Stand Up"])
        elif re.search("הצגה|מחזמר|תיאטרון", title):
            cat = ("cultural", "theater", ["Theater"])
        elif not re.search("מופע|הופעה|להקה|בהופעה|השקה|אלבום", title) and (a.hour >= 22 or a.hour < 5 or genres):
            cat = ("music", "dj-set", ["Party"] + genres)
        else:
            cat = ("music", "live", ["Live Music"])
        link = f"{base}/{quote(slide['linkName'])}"
        out.append(_event("eventer", (venue or {}).get("name") or re.sub(r"[\s,]*תל[\s-]?אביב.*$", "", (slide.get("subTitle") or "").partition("|")[2]).strip() or None,
                          ev.get("_id") or slide["linkName"], title, a.date(), f"{a:%H:%M}",
                          end_time=f"{b:%H:%M}" if b else None, description=about[:600],
                          image_url=_https((slide.get("images") or {}).get("imageDefault")), ticket_url=link, source_url=link,
                          category=cat[0], subcategory=cat[1], tags=cat[2]))
    return out


SCRAPERS = {
    "venue_cameri": scrape_cameri, "venue_habima": scrape_habima, "venue_lessin": scrape_lessin,
    "venue_opera": scrape_opera, "venue_ipo": scrape_ipo, "venue_icm": scrape_icm, "eventer": scrape_eventer,
}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    for name in [n for n in SCRAPERS if not sys.argv[1:] or any(p in n for p in sys.argv[1:])]:
        try:
            evs = SCRAPERS[name]()
        except Exception:
            log.exception(name)
            continue
        print(f"\n== {name}: {len(evs)}")
        for e in evs[:12]:
            print("  ", e["event_date"], e["start_time"], e["venue_name"], "|", e["title"][:55], "|", e["category"],
                  e["subcategory"], e["tags"], bool(e["image_url"]), "|", e["description"][:50])
