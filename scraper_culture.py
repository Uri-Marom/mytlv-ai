"""
FOMO — plain-HTTP sources added Dec 2026: Levontin 7, Tel Aviv Cinematheque,
Suzanne Dellal Centre, Leaan (ticketing) and Luma (meetups).

Each scrape_*() returns a list of dicts in the shape refresh_all._norm expects.

    python scraper_culture.py                 # all, prints a summary
    python scraper_culture.py levontin7 luma  # some
"""
import html, json, logging, re, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup

log = logging.getLogger("culture")
TZ = ZoneInfo("Asia/Jerusalem")
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
}
KIDS_RE = re.compile(r"לכל המשפחה|לילדים|לגילא|לפעוטות|לקטנטנים|לבני \d|מגיל \d|for kids|children")


def _get(url, **kw):
    for attempt in range(3):
        try:
            r = requests.get(url, headers=HEADERS, timeout=30, **kw)
            r.raise_for_status()
            return r.text
        except requests.RequestException:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def _txt(el):
    return re.sub(r"\s+", " ", el.get_text(" ")).strip() if el else ""


def _strip(s):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(s or ""))).strip()


def synopsis(paras, limit=600):
    """A film's page → what it is about, in whole sentences: without festival credits, running time or door policy."""
    ps = [re.sub(r"\s+([.,!?])", r"\1", re.sub(r"\s+", " ", p.replace("\u200f", "")).strip()) for p in paras]
    text = " ".join(p for p in ps if len(p) >= 60 and not re.match(r"\d+ דקות", p) and " | " not in p)
    if len(text) <= limit:
        return text
    cut = max(m.end() for m in re.finditer(r"[.!?]+(?=\s)|^", text[:limit]))
    return text[:cut] if cut > limit / 3 else text[:limit].rsplit(" ", 1)[0] + "…"


def _slug(url):
    return requests.utils.unquote(url.rstrip("/").split("/")[-1])


def _next_data(text):
    return json.loads(re.search(r'__NEXT_DATA__"[^>]*>(.*?)</script>', text, re.S).group(1))


# ── Levontin 7 ───────────────────────────────────────────────────────────────
# The homepage grid carries every upcoming show with unix start/end times
# (data-s / data-e, holding *local* wall time). Titles are truncated there, so
# the full title and description come from each show's own page.

def scrape_levontin7():
    soup = BeautifulSoup(_get("https://levontin7.com/"), "html.parser")
    shows = {}
    for item in soup.select(".fat-event-item-inner"):
        a = item.select_one("a[data-s]")
        if not a:
            continue
        start = datetime.fromtimestamp(int(a["data-s"]), timezone.utc)
        end = datetime.fromtimestamp(int(a["data-e"]), timezone.utc) if a.get("data-e") else None
        if start.date() < date.today():
            continue
        img = item.select_one(".fat-event-thumb img")
        shows[(a["href"], start)] = {
            "href": a["href"], "start": start, "end": end,
            "title": _txt(item.select_one(".fat-event-title")),
            "image": img.get("src") if img else None,
        }

    def detail(href):
        try:
            s = BeautifulSoup(_get(href), "html.parser")
        except requests.RequestException:
            return href, None, "", None
        og = lambda p: (s.find("meta", property=p) or {}).get("content") or ""
        title = og("og:title") or (s.title.text if s.title else "")
        title = re.sub(r"\s*[–|-]\s*Levontin 7.*$", "", html.unescape(title)).strip()
        m = re.search(r"https://(?:www\.)?eventer\.co\.il/[\w-]+", str(s))
        return href, title, _strip(og("og:description")), m.group(0) if m else None

    with ThreadPoolExecutor(4) as ex:
        details = {h: rest for h, *rest in ex.map(detail, {s["href"] for s in shows.values()})}

    out = []
    for s in shows.values():
        title, desc, tickets = details[s["href"]]
        out.append(dict(
            source="venue_levontin7",
            source_id=f"{_slug(s['href'])}-{s['start']:%Y-%m-%d-%H%M}",
            title=title or s["title"].rstrip("…"), description=desc[:600],
            category="music", subcategory="live",
            venue_name="Levontin 7", neighborhood="Florentin",
            event_date=s["start"].date(), start_time=f"{s['start']:%H:%M}",
            end_time=f"{s['end']:%H:%M}" if s["end"] else None,
            image_url=s["image"], ticket_url=tickets or s["href"], source_url=s["href"],
            tags=["Live Music"],
        ))
    return out


# ── Tel Aviv Cinematheque ────────────────────────────────────────────────────
# /shown/?date=YYYY-MM-DD lists one day. One event per film per day; further
# screenings that day are mentioned in the description.

def scrape_cinematheque(days=45):
    def day(d):
        try:
            return d, BeautifulSoup(_get(f"https://www.cinema.co.il/shown/?date={d}"), "html.parser")
        except requests.RequestException as e:
            log.warning(f"cinematheque {d}: {e}")
            return d, None

    out = []
    with ThreadPoolExecutor(3) as ex:
        pages = list(ex.map(day, [date.today() + timedelta(i) for i in range(days)]))
    for d, soup in pages:
        films = {}
        for box in (soup.select(".shown-content-movie .festival-grid-box") if soup else []):
            a = box.select_one(".title h3 a")
            times = sorted({t for t in re.findall(r"\b\d{1,2}:\d{2}\b", _txt(box.select_one(".text-badge")))})
            if not a or not times:
                continue
            paras = [_txt(p) for p in box.select(".paragraph p")]
            info, heads = _txt(box.select_one(".title p")), [_txt(h) for h in box.select(".paragraph h4")]
            blurb = " ".join(paras)
            if "movie-cat-10" in box.get("class", []) or KIDS_RE.search(_txt(a)):
                continue                               # family screenings
            img = box.select_one(".img-wraper img")
            order = box.select_one("a.cal_link")
            f = films.setdefault(a["href"], dict(
                source="cinematheque", source_id=f"{_slug(a['href'])}-{d}",
                title=_txt(a), category="cultural", subcategory="film",
                venue_name="Tel Aviv Cinematheque", neighborhood="City Center",
                event_date=d, start_time=None, end_time=None,
                image_url=(img.get("data-src") or None) if img else None,
                ticket_url=order["href"] if order else a["href"], source_url=a["href"],
                price_min=None, price_max=None, tags=["Film"], _t=set(),
                description=" · ".join(x for x in [info] + heads[:1] if x) + "\n" + blurb))
            f["_t"].update(t.zfill(5) for t in times)
        for f in films.values():
            ts = sorted(f.pop("_t"), key=lambda t: (t < "17:00", t))   # prefer the evening one
            f["start_time"] = ts[0]
            if len(ts) > 1:
                f["description"] = f"{' / '.join(sorted(ts))}\n{f['description']}"
            f["description"] = f["description"].strip()[:700]
            out.append(f)
    return out


# ── Suzanne Dellal Centre (dance) ────────────────────────────────────────────

HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי",
             "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"]
SD_DATE = re.compile(r"(\d{1,2}) ב(" + "|".join(HE_MONTHS) + r"),?\s*(\d{1,2}:\d{2})")


def scrape_suzanne_dellal():
    soup = BeautifulSoup(_get("https://suzannedellal.org.il/shows/"), "html.parser")
    images = {}
    home = BeautifulSoup(_get("https://suzannedellal.org.il/"), "html.parser")
    for s in home.select(".single-show"):
        m = re.search(r"url\((.*?)\)", str(s.select_one(".show-image") or ""))
        if m and s.select_one("a"):
            images[s.select_one("a")["href"]] = m.group(1).strip("'\"")

    out, today = [], date.today()
    for box in soup.select(".show-details-container"):
        a = box.select_one(".show-details a")
        title = _txt(box.select_one("h2"))
        excerpt = _txt(box.select_one(".show-excerpt"))
        if not a or not title or KIDS_RE.search(title + " " + excerpt):
            continue
        href = a["href"]
        if href not in images:
            m = re.search(r"https://sdc\.smarticket\.co\.il/uploads/[\w.-]+", str(box.parent))
            images[href] = m.group(0) if m else None
        # Lectures rent the small hall; the rest is dance.
        talk = "tarbuta.com" in str(box) or "הרצא" in excerpt
        for dd, mon, hm in SD_DATE.findall(_txt(box.select_one(".dates"))):
            month = HE_MONTHS.index(mon) + 1
            d = date(today.year, month, int(dd))
            if d < today - timedelta(60):              # no year on the page
                d = d.replace(year=today.year + 1)
            if d < today:
                continue
            out.append(dict(
                source="suzanne_dellal", source_id=f"{_slug(href)}-{d}-{hm.replace(':', '')}",
                title=title, description=excerpt[:600],
                category="cultural" if talk else "dance", subcategory="talk" if talk else "show",
                venue_name="Suzanne Dellal", neighborhood="Neve Tzedek",
                event_date=d, start_time=hm.zfill(5), end_time=None,
                image_url=images.get(href), ticket_url=href, source_url=href,
                tags=["Talk"] if talk else ["Dance"]))
    return out


# ── Leaan (national ticket office) ───────────────────────────────────────────

LEAAN_CAT = {
    "מוזיקה":          ("music", "live", "Live Music"),
    "בידור וסטנדאפ":   ("standup", "show", "Stand Up"),
    "הצגות והרצאות":   ("cultural", "theater", "Theater"),
    "תרבות ודעת":      ("cultural", "talk", "Talk"),
}


def scrape_leaan():
    state = _next_data(_get("https://www.leaan.co.il/"))["props"]["pageProps"]["initialState"]
    events = state["search"]["events"]
    now, out = time.time(), []
    for e in events:
        loc = e.get("location") or {}
        place = f"{loc.get('name') or ''} {loc.get('city') or ''}"
        if "תל אביב" not in place:
            continue
        if e.get("is_sport_event") or not e.get("active") or (e.get("event_start") or 0) < now:
            continue
        cats = e.get("categories") or {}
        cats = [c["category_name"] for c in (cats.values() if isinstance(cats, dict) else cats)]
        cat = next((LEAAN_CAT[c] for c in cats if c in LEAAN_CAT), None)
        if not cat:                                     # sport, kids
            continue
        start = datetime.fromtimestamp(e["event_start"], TZ)
        end = datetime.fromtimestamp(e["event_end"], TZ) if e.get("event_end") else None
        venue = re.sub(r"\s*[,-]?\s*(?:ב?תל אביב)\s*", " ", loc.get("name") or "").strip(" ,-")
        img = ((e.get("images") or {}).get("desktop") or {}).get("vivenu_image") or e.get("vivenu_image")
        slug = re.sub(r"\s+", "-", re.sub(r"[/?#&%]", "", e["name"].strip()))
        url = f"https://www.leaan.co.il/events/{requests.utils.quote(slug, safe=',-')}/{e['id']}"
        out.append(dict(
            source="leaan", source_id=str(e["id"]), title=(e.get("name") or "").strip(),
            description=_strip(e.get("description"))[:600],
            category=cat[0], subcategory=cat[1],
            venue_name=venue or None, neighborhood=None,
            event_date=start.date(), start_time=f"{start:%H:%M}",
            end_time=f"{end:%H:%M}" if end else None,
            price_min=e.get("starting_price") or None, price_max=None,
            image_url=img or None, ticket_url=url, source_url=url,
            tags=[cat[2]] + (["Sold Out"] if e.get("is_soldout") else [])))
    return out


# ── Luma (meetups, talks, community) ─────────────────────────────────────────

def scrape_luma():
    data = _next_data(_get("https://luma.com/tel-aviv"))["props"]["pageProps"]["initialData"]["data"]
    out = []
    for item in data.get("events") or []:
        e = item["event"]
        geo = e.get("geo_address_info") or {}
        if not re.search(r"tel aviv|yafo|jaffa|תל אביב", geo.get("city") or "", re.I):
            continue
        start = datetime.fromisoformat(e["start_at"].replace("Z", "+00:00")).astimezone(TZ)
        end = (datetime.fromisoformat(e["end_at"].replace("Z", "+00:00")).astimezone(TZ)
               if e.get("end_at") else None)
        free = (item.get("ticket_info") or {}).get("is_free")
        url = f"https://luma.com/{e['url']}"
        out.append(dict(
            source="luma", source_id=e["api_id"], title=e["name"].strip(),
            description="", category="cultural", subcategory="talk",
            venue_name=(geo.get("address") or None), neighborhood=None,
            event_date=start.date(), start_time=f"{start:%H:%M}",
            end_time=f"{end:%H:%M}" if end else None,
            price_min=0 if free else None, price_max=None,
            image_url=e.get("cover_url"), ticket_url=url, source_url=url,
            tags=["Meetup"]))
    return out


SCRAPERS = {
    "venue_levontin7": scrape_levontin7,
    "cinematheque":    scrape_cinematheque,
    "suzanne_dellal":  scrape_suzanne_dellal,
    "leaan":           scrape_leaan,
    "luma":            scrape_luma,
}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    pick = sys.argv[1:]
    for name, fn in SCRAPERS.items():
        if pick and not any(p in name for p in pick):
            continue
        evs = fn()
        print(f"\n== {name}: {len(evs)}")
        for e in evs[:6]:
            print("  ", e["event_date"], e["start_time"], e["venue_name"], "|", e["title"][:60],
                  "|", bool(e["image_url"]), e["ticket_url"][:60], "|", e["description"][:70].replace("\n", " / "))
