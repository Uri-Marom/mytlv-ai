#!/usr/bin/env python3
"""
FOMO — cinemas, markets, tours and books.

  venue_jaffacinema  Jaffa Cinema        the schedule on its own homepage (with trailers)
  venue_lev          Lev Tel Aviv        its ticket shop's schedule; one event per film per day
  tlv_city           Tel Aviv city hall  the municipal calendar: only markets and fairs, tours,
                                         book events and community screenings, for adults
  bookshops          HaMigdalor, Sipur Pashut   launches, readings, book clubs, their fairs

    python scraper_city.py            # all, prints what it found
    python scraper_city.py lev tlv    # some
"""
import html, json, logging, re, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

from scraper_culture import _get, _slug, _txt, synopsis
from scraper_indie import FAMILY_RE

log = logging.getLogger("city")
UA = {"User-Agent": "Mozilla/5.0"}
AHEAD = 120

# What a listing is, by its own words. Order matters: a book fair is a fair.
SKIP = re.compile(r"זום|\bzoom\b|קורס|סדנ|\d+ מפגשים|סדרת מפגשים|בוטל|נדחה|הרצאת|שירה בציבור|משחק וקריאה|לימוד|רמה \d|מנוי", re.I)
KIDS = re.compile(r"ילד|טף|הורים|הורה|פעוט|תינוק|לגיל|נוער|משפח|שעת סיפור|שעות סיפור|מספרת:|קוראים ספר|מדובב|עגלות|מנשא|לקטנ|בובות|kids|toddler", re.I)
KINDS = [
    ("market", "Market", re.compile(r"(?:^|[\s:|–-])ה?יריד(?:ים|י)?(?![א-ת])|שוק (?:ה?איכרים|ה?פשפשים|ה?חורף|ה?מעצבים|וינטג|חג|יד)|פשפשוק|מכירת (?:חיסול|סטודיו|אמנים)|opshop|flea market|\bfair\b", re.I)),
    ("tour",   "Tour",   re.compile(r"סיור|בתים? פתוח|בתים מבפנים|סטודיו פתוח לקהל|walking tour|guided tour|open house", re.I)),
    ("book",   "Books",  re.compile(r"מועדון ה?קריאה|קבוצת ה?קריאה|מפגש קריאה|סלון ה?ספרות|השקת ה?ספר|השקה|ערב ספרות|ספרותי|ה?סופר(?:ת|ים|ות)?\b|משורר|ערב שירה|מספרי סיפורים|"
                                    r"בספרייה עם|קריאה ב|בוק קלאב|book ?club|book launch|poetry|פואטרי", re.I)),
    ("film",   "Film",   re.compile(r"הקרנ|סינמה|קולנוע|סרט|מועדוקו", re.I)),
]


def kind_of(title):
    return next(((sub, tag) for sub, tag, rx in KINDS if rx.search(title)), None)


def _row(source, sid, title, venue, d, **kw):
    return {**dict(source=source, source_id=str(sid)[:150], title=title, description="", category="cultural", subcategory="film",
                   venue_name=venue, event_date=d, start_time=None, end_time=None, price_min=None, price_max=None,
                   image_url=None, ticket_url=None, source_url=None, tags=[]), **kw}


def _prices(text):
    if re.search(r"לא בתשלום|חינם|חופשית", text or ""):
        return 0, None
    n = [int(x) for x in re.findall(r"\d{2,3}", text or "")]
    return (min(n), max(n) if len(set(n)) > 1 else None) if n else (None, None)


def _by_film_day(shows):
    """[(film key, day, time, row)] → one row per film per day; the evening showing leads."""
    out = {}
    for k, d, t, row in shows:
        out.setdefault((k, d), (row, set()))[1].add((t, row["ticket_url"]))
    for row, times in out.values():
        ts = sorted(times, key=lambda x: (x[0] < "17:00", x[0]))
        row["start_time"], row["ticket_url"] = ts[0]
        if len(ts) > 1:
            row["description"] = f"{' / '.join(sorted(t for t, _ in ts))}\n{row['description']}"
    return [row for row, _ in out.values()]


# ── Jaffa Cinema ─────────────────────────────────────────────────────────────

def jaffa_cards(page=None):
    """{film id: card} from the homepage: title, image, director, blurb, trailer."""
    out = {}
    for c in (page or BeautifulSoup(_get("https://www.jaffacinema.com/"), "html.parser")).select(".jaffa-movie-card[data-movie-id]"):
        img, tr = c.select_one("img.jaffa-movie-card__image"), c.select_one("a.jaffa-movie-card__trailer")
        meta = " · ".join(_txt(m) for m in c.select(".jaffa-movie-card__meta-item"))
        ps = [_txt(p) for p in c.select(".jaffa-movie-card__desc-inner p")]
        out[c["data-movie-id"]] = dict(title=_txt(c.select_one(".jaffa-movie-card__title")), image=img and img.get("src"), trailer=tr and tr.get("href"),
                                       desc="\n".join(x for x in [ps[0] if ps else "", meta, " ".join(ps[1:])] if x))
    return out


def scrape_jaffacinema():
    text = _get("https://www.jaffacinema.com/")
    cards, seen, shows = jaffa_cards(BeautifulSoup(text, "html.parser")), set(), []
    for m in re.finditer(r'\{"calendarId":.*?\}', html.unescape(text)):
        try:
            x = json.loads(m[0])
        except ValueError:
            continue
        d = date.fromisoformat(x["dayKey"])
        if x["calendarId"] in seen or d < date.today():
            continue
        seen.add(x["calendarId"])
        c = cards.get(str(x["movieId"]), {})
        title = x["movieTitle"]
        shows.append((x["movieId"], d, x["time"].zfill(5), _row(
            "venue_jaffacinema", f"{x['movieId']}-{d}", title, "Jaffa Cinema", d, description=c.get("desc", "")[:700],
            image_url=c.get("image"), ticket_url=x["url"], source_url=x["url"], tags=["Film"])))
    return _by_film_day(shows)


# ── Lev Tel Aviv (Dizengoff Center) ──────────────────────────────────────────

def scrape_lev():
    r = requests.get("https://ticket.lev.co.il/api/presentations?locationId=1150&includeSynopsis=1", headers=UA, timeout=30)
    r.raise_for_status()
    P = [p for p in r.json()["presentations"] if not p.get("private") and not KIDS.search(p["featureName"])
         and not FAMILY_RE.search(p["featureName"]) and p.get("dubbedLanguageISO") != "he"]

    def image(f):
        try:
            return f, requests.get(f"https://ticket.lev.co.il/api/features/{f}/image", headers=UA, timeout=15).json()
        except (requests.RequestException, ValueError):
            return f, None
    with ThreadPoolExecutor(4) as ex:
        images = dict(ex.map(image, {p["featureId"] for p in P}))
    shows = []
    for p in P:
        day, t = p["dateTime"].split(" ")
        d = date.fromisoformat(day)
        if d < date.today():
            continue
        name = re.sub(r"\s+", " ", p["featureName"]).strip()
        desc = " | ".join(x for x in [f"{p['durationInMinutes']} דק׳" if p.get("durationInMinutes") else "", p.get("featureAdditionalName")] if x)     # "| English name": what sounds.py looks up
        about = BeautifulSoup(re.sub(r"<br[^>]*>", "</p><p>", p.get("presentationSynopsis") or ""), "html.parser")
        about = synopsis([_txt(x) for x in about.select("p")] or [_txt(about)])
        desc = "\n".join(x for x in (desc, about) if x)
        shows.append((p["featureId"], d, t, _row(
            "venue_lev", f"{p['featureId']}-{d}", name, "Lev Tel Aviv", d, description=desc,
            image_url=images.get(p["featureId"]), ticket_url="https://ticket.lev.co.il/whatson/telaviv",
            source_url="https://ticket.lev.co.il/whatson/telaviv", tags=["Film"])))
    return _by_film_day(shows)


# ── City hall ────────────────────────────────────────────────────────────────

GOV = "https://www.tel-aviv.gov.il"
SITE, LISTS, WEB = "24aa409e-01ed-482e-b0ed-1956972addb1", "0145e0d6-4bae-4831-afcf-b51d66f7ccb3", "3af57d92-807c-43c5-8d5f-6fd455eb2776"


def _city_items():
    a = datetime.combine(date.today(), datetime.min.time())
    q = {"srch_ctAll": ["סוג תוכן לאירועים", "סוג תוכן אירוע WITH"], "srch_orderByFields": ["TlvOrder", "TlvStartDate"],
         "srch_audID": "", "srch_locID": "", "srch_crmIntsID": [], "srch_toIntsID": [], "srch_digiOnly": False, "srch_free": False,
         "srch_tickets": False, "srch_dateStart": f"{a:%Y-%m-%dT00:00:00.000Z}", "srch_dateEnd": f"{a + timedelta(AHEAD):%Y-%m-%dT21:59:59.000Z}",
         "srch_txt": "", "srch_Omp": "", "srch_radius": 500, "srch_myLat": 0, "srch_myLon": 0, "srch_iccID": "", "srch_AcsID": "",
         "srch_specialEvID": [], "srch_exceptions": ["סוג תוכן להטבות", "סוג תוכן הטבות עם רישום", "סוג תוכן הטבות עם בתשלום", "סוג תוכן הטבות עסקיות", "TlvInterestsID:x17o55x"],
         "srch_totalItemsLoad": 3000, "srch_paramsStrForCache": f"fomo{a:%Y%m%d}", "srch_showBoundBenefits": False, "srch_showInLobby": False,
         "srch_delivery": False, "srch_morning": False, "srch_noon": False, "srch_evening": False, "srch_lstTktCtgr": "1,8",
         "srch_isBusiness": False, "srch_bsCtgry": [],
         "srch_BenChldDS": {"Fields": None, "ItemdIds": None, "ListContentTypes": ["פריט", "תיקיה"], "ListId": LISTS, "SiteId": SITE,
                            "ViewId": "b92fc306-15f4-4727-ae6b-24188b1f9376", "WebId": WEB}}
    r = requests.post(f"{GOV}/_vti_bin/TlvSP2013PublicSite/TlvListUtils.svc/GetEvBenList", json=q, timeout=60, headers={
        **UA, "Accept": "application/json; odata=verbose", "Referer": f"{GOV}/Visitors/Events/Pages/Events.aspx"})
    r.raise_for_status()
    data = r.json()
    data = json.loads(data) if isinstance(data, str) else data
    return [{f["InternalName"]: f["Value"] for f in x["Fields"]} for x in data]


def city_event(x, today=None):
    """One municipal listing → rows, [] when it isn't one of ours."""
    today = today or date.today()
    title = re.sub(r"\s+", " ", html.unescape(x.get("Title") or "")).strip(" -")
    kind = kind_of(title)
    aud = set((x.get("TlvAudienceId") or "").split(";")) - {""}
    about = f"{title} {x.get('TlvSummary') or ''}"
    if not kind or SKIP.search(title) or KIDS.search(about) or FAMILY_RE.search(title) or (aud and not aud & {"3", "5", "6"}):
        return []
    a, b = (datetime.strptime(x[k], "%d.%m.%y, %H:%M") if x.get(k) else None for k in ("TlvStartDate", "TlvEndDate"))
    if not a:
        return []
    b = b or a
    days = (b.date() - a.date()).days
    if days > 6 or days < 0:                               # a season, not a date
        return []
    sub, tag = kind
    pic = re.search(r'src="([^"]+)"', x.get("TlvMainPicture") or "")
    venue = next((v for v in (x.get("TlvCityLocation"), x.get("Location"), x.get("TlvInchargeCenterFullVal")) if v and v != "רחבי העיר"), None)
    venue = venue or x.get("TlvAddress1") or None
    lo, hi = _prices(x.get("TlvPaymentCost") or x.get("TlvPaymentRequired"))
    link = f"{GOV}/Pages/MainItemPage.aspx?WebID={x['WebID']}&ListID={x['ListID']}&ItemID={x['ListItemID']}"
    desc = re.sub(r"[\s\u200b]+", " ", html.unescape(x.get("TlvSummary") or "")).strip()
    where = x.get("TlvAddress1")
    out = []
    for i in range(days + 1):
        d = a.date() + timedelta(i)
        if d < today or d > today + timedelta(AHEAD):
            continue
        timed = a.strftime("%H:%M") != "00:00"
        out.append(_row("tlv_city", f"{x['ListItemID']}-{d}", title, venue and venue.strip(), d,
                        description="\n".join(v for v in (desc[:500], where) if v),
                        category="market" if sub == "market" else "cultural", subcategory="fair" if sub == "market" else sub,
                        start_time=a.strftime("%H:%M") if timed else None, end_time=b.strftime("%H:%M") if timed and b > a else None,
                        price_min=lo, price_max=hi, image_url=pic and urljoin(GOV, pic[1]), source_url=link, tags=[tag]))
    return out


def scrape_tlv_city():
    items = _city_items()
    out = [r for x in items for r in city_event(x)]
    log.info(f"tlv_city: {len(items)} listings → {len(out)}")
    if len(items) < 20:
        raise RuntimeError(f"only {len(items)} listings in the municipal calendar")
    return out


# ── Bookshops ────────────────────────────────────────────────────────────────

def _shop_row(venue, url, title, d, start, end, desc, img):
    if KIDS.search(f"{title} {desc[:200]}") or SKIP.search(title) or d < date.today():
        return None
    sub, tag = kind_of(title) or ("book", "Books")
    return _row("bookshops", f"{_slug(url)[-90:]}-{d}", title, venue, d, description=desc[:500], start_time=start, end_time=end,
                category="market" if sub == "market" else "cultural", subcategory="fair" if sub == "market" else sub,
                image_url=img, source_url=url, tags=[tag])


def _migdalor():
    base, out = "https://www.hamigdalor.co.il", []
    for a in BeautifulSoup(_get(base + "/%D7%90%D7%99%D7%A8%D7%95%D7%A2%D7%99%D7%9D/"), "html.parser").select("h3.product-title a[href^='/e/']"):
        card = a.find_parent(class_="card-body")
        when, desc = _txt(card.select_one(".event-meta")), card.select("[title]")
        ds = re.findall(r"(\d\d)-(\d\d)-(\d{4})", when)
        ts = re.findall(r"\b\d{1,2}:\d{2}\b", when)
        if not ds:
            continue
        days = [date(int(y), int(m), int(d)) for d, m, y in ds]
        img = card.parent.select_one("img")
        for i in range(min(6, (days[-1] - days[0]).days) + 1):
            out.append(_shop_row("HaMigdalor Books", base + a["href"], _txt(a), days[0] + timedelta(i), ts[0] if ts else None, ts[1] if len(ts) > 1 else None,
                                 desc[-1]["title"] if len(desc) > 1 else "", img and img.get("src")))
    return out


def _sipur():
    base, blog = "https://www.sipurpashut.com", "/blogs/%D7%90%D7%99%D7%A8%D7%95%D7%A2%D7%99%D7%9D-%D7%95%D7%A1%D7%93%D7%A0%D7%90%D7%95%D7%AA"
    posts = {}
    for a in BeautifulSoup(_get(base + blog), "html.parser").select(f".title a[href^='{blog}/']"):
        posts.setdefault(a["href"], _txt(a))

    def go(p):
        href, title = p
        page = BeautifulSoup(_get(base + href), "html.parser")
        body = _txt(page.select_one("article") or page.select_one(".rte") or page.select_one("main"))
        m = re.search(r"(?<!\d)(\d{1,2})[./](\d{1,2})[./](?:20)?(2\d)(?!\d)", body)
        t = re.search(r"\b\d{1,2}:\d{2}\b", body[m.end():] if m else "")
        img = page.select_one('meta[property="og:image"]')
        return m and _shop_row("Sipur Pashut", base + href, title.replace(" // ", " – "), date(2000 + int(m[3]), int(m[2]), int(m[1])),
                               t[0].zfill(5) if t else None, None, "", img and img.get("content"))
    with ThreadPoolExecutor(3) as ex:
        return list(ex.map(go, list(posts.items())[:14]))


def scrape_bookshops():
    out, bad = [], 0
    for shop in (_migdalor, _sipur):
        try:
            out += [r for r in shop() if r]
        except Exception as e:
            bad += 1
            log.warning(f"{shop.__name__}: {e}")
    if bad == 2:
        raise RuntimeError("no bookshop could be read")
    return out


SCRAPERS = {"venue_jaffacinema": scrape_jaffacinema, "venue_lev": scrape_lev, "tlv_city": scrape_tlv_city, "bookshops": scrape_bookshops}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    for n in SCRAPERS:
        if not sys.argv[1:] or any(a in n for a in sys.argv[1:]):
            rows = SCRAPERS[n]()
            print(f"== {n}: {len(rows)}, {sum(bool(r['image_url']) for r in rows)} with a picture")
            for r in rows[:: max(1, len(rows) // 45)]:
                print(f"  {r['event_date']} {r['start_time'] or '     '} [{r['subcategory']}] {r['title'][:62]} | {r['venue_name']} | {r['price_min']}")
