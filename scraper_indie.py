"""
FOMO — small indie / jazz / underground rooms that publish their own listings,
plus two party calendars. All plain HTTP. Added 25 Dec 2026.

  venue_shablul   Shablul Jazz          (SmarTicket)
  venue_felicja   Felicja, sound art    (SmarTicket)
  venue_inbal     Inbal: dance + music  (SmarTicket)
  venue_haezor    HaEzor (The Zone)     own site
  venue_epgb      Radio EPGB            schema.org data on the homepage
  venue_foma      FOMA                  its public Google Calendar
  venue_cca       CCA Tel Aviv          own site (sound + performance)
  venue_hateiva   Hateiva               Wix events embedded in the page
  venue_yungyidish  Yung Yidish         event list embedded in its calendar page
  venue_matmon    Matmon, Beit Romano   own programme page: screenings, talks
  handpicked      handpicked.json: nights announced only on Instagram or in the press
  technoairlines  techno calendar       schema.org list; covers Sexy Fish etc.
  zygo            party ticketing       schema.org data on each event page

    python scraper_indie.py               # all, prints a summary
    python scraper_indie.py epgb zygo     # some
"""
import html, json, logging, pathlib, re, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote, urljoin

import requests
from bs4 import BeautifulSoup

from scraper_culture import HE_MONTHS, KIDS_RE, TZ, _get, _slug, _strip, _txt, synopsis
from venues import canonical_venue

log = logging.getLogger("indie")

JAZZ_RE  = re.compile(r"ג['׳’]?אז|\bjazz\b|ביבופ|bebop", re.I)
# What counts as a concert at rooms that also host dance, talks and exhibitions.
MUSIC_RE = re.compile(r"מוזיק|מוסיק|קונצרט|הופעה|אלבום|להקת רוק|\b(?:quartet|trio|quintet|concert|live music|album|"
                      r"dj|sound|listening|music|band)\b|רביעיי|שלישיי|solos", re.I)
CLASSICAL_RE = re.compile(r"קונסורט|בארוק|אופרה|מקהל|קאמרי|קלאסי|baroque|chamber|opera|choir", re.I)
FAMILY_RE = re.compile(KIDS_RE.pattern + r"|for kids|kids lab|לכל המשפחה|משפחות", re.I)

GENRES = [
    ("Techno",     re.compile(r"techno|\brave\b|טכנו|רייב", re.I)),
    ("Trance",     re.compile(r"trance|psy|goa\b|טראנס|גואה", re.I)),
    ("House",      re.compile(r"\bhouse\b|האוס", re.I)),
    ("Disco",      re.compile(r"disco|דיסקו", re.I)),
    ("Mainstream", re.compile(r"mainstream|מיינסטרים|מיינסטרימ", re.I)),
    ("Hip Hop",    re.compile(r"hip[\s-]?hop|היפ[\s-]?הופ", re.I)),
    ("Reggaeton",  re.compile(r"reggaeton|רגאטון|רגטון", re.I)),
    ("Mizrahi",    re.compile(r"מזרחי|ים תיכונ", re.I)),
]

UNDERGROUND = {"Techno", "Trance", "House", "Disco"}


def genre_tags(text):
    return [name for name, rx in GENRES if rx.search(text or "")]


def _ld(text):
    """Every schema.org object on a page, flattened."""
    out = []
    for s in BeautifulSoup(text, "html.parser").find_all("script", type="application/ld+json"):
        try:
            d = json.loads(s.text, strict=False)
        except ValueError:
            continue
        out += d if isinstance(d, list) else [d]
    return out


def _local(iso):
    """ISO time → Israel time. Times without a zone are already local."""
    d = datetime.fromisoformat(re.sub(r"\.\d+", "", iso).replace("Z", "+00:00"))
    return d.astimezone(TZ) if d.tzinfo else d


def _price(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def _next_date(day, month):
    """Day + month with no year on the page → the coming one."""
    today = date.today()
    d = date(today.year, month, day)
    return d if d >= today - timedelta(60) else d.replace(year=today.year + 1)


# ── SmarTicket (one template, many venues) ───────────────────────────────────

TLV_HALLS = re.compile(r"תל[\s-]?אביב|ת[\"״]א|רקנאטי|רקאנטי|סטודיו אנט|קלרמונט|טארג|היכל התרבות(?! ראשון)|בית האופרה|יפו")

SMART = {
    "venue_shablul": dict(host="shablul", venue="Shablul Jazz",
                          default=("music", "jazz", "Jazz")),
    "venue_felicja": dict(host="felicja", venue="Felicja",
                          default=("music", "live", "Live Music")),
    "venue_inbal":   dict(host="inbal", venue="Inbal Dance Theater",
                          default=("dance", "show", "Dance")),
    "venue_tzavta":  dict(host="tzavta", venue="Tzavta", default=("cultural", "theater", "Theater")),
    "venue_tmuna":   dict(host="tmuna", venue="Tmuna Theater", default=("cultural", "theater", "Theater")),
    "venue_comedybar": dict(host="comedybar", venue="Comedy Bar", home=r"קומדי בר|רב בר", default=("standup", "show", "Stand Up")),
    "venue_gesher":  dict(host="gesher", venue="Gesher Theatre", default=("cultural", "theater", "Theater")),
    "venue_clipa":   dict(host="clipa", venue="Clipa Theater", home="קליפה", default=("cultural", "theater", "Theater")),
    "venue_nalagaat": dict(host="nalagaat", venue="Nalaga'at", default=("cultural", "theater", "Theater")),
    "venue_jaffatheatre": dict(host="jaffatheatre", venue="Jaffa Theatre", default=("cultural", "theater", "Theater")),
    "venue_beitariela": dict(host="beitariela", venue="Beit Ariela", default=("cultural", "talk", "Talk")),
    # Orchestras (scraper_classical.py). `only`: keep the dates in these halls, and name the hall.
    "venue_ico":     dict(host="ico", venue="Tel Aviv Museum of Art", only=TLV_HALLS, skip=r"פנטזיה", default=("music", "classical", "Classical")),
    "venue_isorl":   dict(host="isorl", venue="Tel Aviv Opera House", only=TLV_HALLS, default=("music", "classical", "Classical")),
    "venue_jcamerata": dict(host="jcamerata", venue="Tel Aviv Museum of Art", only=TLV_HALLS, default=("music", "classical", "Classical")),
    "venue_jso":     dict(host="jso", venue="Heichal HaTarbut", only=TLV_HALLS, default=("music", "classical", "Classical")),
    "venue_barrocade": dict(host="barrocade", venue="Studio Annette", only=TLV_HALLS, default=("music", "classical", "Classical")),
    "venue_tau":     dict(host="tau", venue="Clairmont Hall", only=TLV_HALLS, skip=r"שיעור|הרצאות|עתודה|כיתת אמן|כיתות אמן", default=("music", "classical", "Classical")),
}
# Season tickets, vouchers, term-long courses, online classes, museum entry.
SKIP_RE = re.compile(r"סמסטר|\b(?:20)?\d\d[/-](?:20)?2?\d\b\s*$|קורס|מקוון|אונליין|\bzoom\b|זום|\bvod\b|מנוי|גיפט|gift ?card|שובר|כרטיס כניסה|כניסה למוזיאון|"
                     r"שכירות|השכרת|תרומה|אירוע סגור|אירוע פרטי|חזרה סגורה", re.I)
# These companies also tour, and sell the tour in the same shop.
NOT_TLV = re.compile(r"ירושלים|חיפה|באר שבע|רמת גן|רמת השרון|גבעתיים|הרצליה|רעננה|כפר סבא|חולון|בת ים|ראשון לציון|ראשל.צ|"
                     r"רחובות|אשדוד|אשקלון|נתניה|פתח תקו?וה|מודיעין|הוד השרון|אילת(?! 11)|נס ציונה|נצרת|עכו|כרמיאל|קיבוץ|אבו גוש|"
                     r"קריית (?!המלאכה|ספר)|קרית (?!המלאכה|ספר)|זכרון|זיכרון יעקב|קיסריה|יקנעם|עפולה|טבריה|לוד|רמלה|יבנה|גדרה|פרדס חנה")
STANDUP_RE = re.compile(r"סטנד[\s-]?אפ|stand[\s-]?up", re.I)
DANCE_RE = re.compile(r"מחול|\bdance\b|כוריאוגרפ", re.I)
SMART_DATE = re.compile(r"(\d{1,2}) ב(" + "|".join(HE_MONTHS) + r") (\d{4})")


def scrape_smarticket(source):
    cfg = SMART[source]
    base = f"https://{cfg['host']}.smarticket.co.il/"
    shows = {}
    for cube in BeautifulSoup(_get(base), "html.parser").select(".show_cube"):
        a, when = cube.select_one("a[href]"), _txt(cube.select_one(".show_datetime"))
        m, t = SMART_DATE.search(when), re.search(r"\d{1,2}:\d{2}", when)
        title = _txt(cube.select_one(".h2"))
        brief = _txt(cube.select_one(".brief"))
        hall = _txt(cube.select_one(".theater_name"))
        if (not a or not m or not title or FAMILY_RE.search(f"{title} {brief}") or SKIP_RE.search(title)
                or NOT_TLV.search(f"{title} {hall}")):
            continue
        if cfg.get("skip") and re.search(cfg["skip"], f"{title} {_txt(cube.select_one('.pages'))}"):
            continue
        if cfg.get("only") and not cube.select_one(".additional_show_dates") and not cfg["only"].search(hall):
            continue
        d = date(int(m[3]), HE_MONTHS.index(m[2]) + 1, int(m[1]))
        if d < date.today():
            continue
        img = cube.select_one(".pic img")
        img = img and (img.get("data-src") or img.get("src"))
        shows[(a["href"], d)] = dict(
            url=urljoin(base, quote(html.unescape(a["href"]), safe="/?=&%")), date=d,
            time=t[0].zfill(5) if t else None, title=title, brief=brief,
            image=urljoin(base, img) if img and "no_pic" not in img else None,
            sold="אזלו" in _txt(cube), section=_txt(cube.select_one(".pages")), hall=hall,
            more=bool(cube.select_one(".additional_show_dates")))

    def detail(s):
        try:
            text = _get(s["url"])
        except requests.RequestException:
            return s
        if s["more"]:                                   # the shop shows a run once, at its first date
            for a in BeautifulSoup(text, "html.parser").select("a[href*='id=']"):
                m, t = SMART_DATE.search(_txt(a)), re.search(r"\d{1,2}:\d{2}", _txt(a))
                if m and t and not NOT_TLV.search(_txt(a.find_parent("tr"))):
                    row = _txt(a.find_parent("tr"))
                    if cfg.get("only") and not cfg["only"].search(row):
                        continue
                    d = date(int(m[3]), HE_MONTHS.index(m[2]) + 1, int(m[1]))
                    s.setdefault("dates", {})[(d, t[0].zfill(5))] = urljoin(
                        base, quote(html.unescape(a["href"]), safe="/?=&%:"))
        ev = next((x for x in _ld(text) if x.get("@type") == "Event"), {})
        s["price"] = _price((ev.get("offers") or {}).get("price"))
        s["end"] = ev.get("endDate")
        s["brief"] = re.sub(r"^פרטים נוספים\s*|\*\s*יש להגיע חצי שעה.*", "", s["brief"] or _strip(ev.get("description")))
        return s

    out = []
    with ThreadPoolExecutor(4) as ex:
        for s in ex.map(detail, shows.values()):
            text = f"{s['title']} {s['brief']}"
            cat, sub, tag = cfg["default"]
            if cat == "dance" and MUSIC_RE.search(s["title"]):
                cat, sub, tag = "music", "live", "Live Music"
            if cat == "music" and JAZZ_RE.search(text):
                sub, tag = "jazz", "Jazz"
            elif cat == "music" and sub != "jazz" and CLASSICAL_RE.search(text):
                sub, tag = "classical", "Classical"
            elif cat == "cultural":
                kind = f"{s['title']} {s['section']}"
                if STANDUP_RE.search(text):
                    cat, sub, tag = "standup", "show", "Stand Up"
                elif DANCE_RE.search(kind):
                    cat, sub, tag = "dance", "show", "Dance"
                elif JAZZ_RE.search(kind):
                    cat, sub, tag = "music", "jazz", "Jazz"
                elif re.search(r"מוזיק|מוסיק|הופע|קונצרט|שירה בציבור|מחווה ל", kind):
                    cat, sub, tag = "music", "live", "Live Music"
                elif re.search(r"סדנ|הרצא|שיחה|מפגש|פודקאסט|עיון", kind):
                    cat, sub, tag = "cultural", "talk", "Talk"
            # Comedy Bar also sells its nights at other venues.
            place = cfg["venue"]
            if cfg.get("home") and s["hall"] and not re.search(cfg["home"], s["hall"]):
                place = re.sub(r"\s*(?:תל אביב|\btlv\b)\s*$", "", s["hall"], flags=re.I)
            if cfg.get("only") and cfg["only"].search(s["hall"]):
                place = s["hall"]
            runs = [(s["date"], s["time"], s["url"])]
            last = date.today() + timedelta(300 if cfg.get("only") else 150)
            runs += [(d, t, u) for (d, t), u in sorted(s.get("dates", {}).items())
                     if (d, t) != (s["date"], s["time"]) and date.today() <= d <= last]
            if cfg.get("only") and not cfg["only"].search(s["hall"]):        # the first date is out of town
                runs = runs[1:]
            for d, t, url in runs:
                sid = re.search(r"id=(\d+)", url)
                out.append(dict(
                    source=source, source_id=f"{sid[1] if sid else _slug(url)[:80]}-{d}",
                    title=s["title"], description=s["brief"][:600], category=cat, subcategory=sub,
                    venue_name=place, event_date=d, start_time=t,
                    end_time=f"{_local(s['end']):%H:%M}" if s.get("end") and d == s["date"] else None,
                    price_min=s.get("price") or None, price_max=None,
                    image_url=s["image"], ticket_url=url, source_url=url,
                    tags=[tag] + (["Sold Out"] if s["sold"] and d == s["date"] else [])))
    return out


# ── HaEzor (The Zone) ────────────────────────────────────────────────────────

def scrape_haezor():
    soup = BeautifulSoup(_get("https://haezor.com/" + quote("לוח-הופעות") + "/"), "html.parser")
    images = {}
    for b in soup.select(".clsEventsBannerItem"):
        href = re.search(r"href='([^']+)'", b.get("onclick") or "")
        img = re.search(r"url\('([^']+)'\)", str(b.select_one(".clsBG") or ""))
        if href and img:
            images[href[1]] = img[1]
    out = []
    for it in soup.select(".clsItem"):
        a, m = it.select_one("h2 a"), re.search(r"(\d{1,2}) ב(\S+)", _txt(it.select_one(".clsDate")))
        if not a or not m or m[2] not in HE_MONTHS or "בוטל" in _txt(a):
            continue
        d = _next_date(int(m[1]), HE_MONTHS.index(m[2]) + 1)
        if d < date.today():
            continue
        t = re.search(r"\d{1,2}:\d{2}", _txt(it.select_one(".clsTime")))
        prices = [int(p) for p in re.findall(r"\d{2,3}", _txt(it.select_one(".clsPrice")))]
        desc = _txt(it.select_one(".clsDesc"))
        out.append(dict(
            source="venue_haezor", source_id=f"{_slug(a['href'])}-{d}", title=_txt(a), description=desc[:600],
            category="music", subcategory="jazz" if JAZZ_RE.search(f"{_txt(a)} {desc}") else "live",
            venue_name="HaEzor (The Zone)", event_date=d, start_time=t[0].zfill(5) if t else None, end_time=None,
            price_min=min(prices) if prices else None, price_max=max(prices) if len(prices) > 1 else None,
            image_url=images.get(a["href"]), ticket_url=a["href"], source_url=a["href"], tags=["Live Music"]))
    return out


# ── Radio EPGB ───────────────────────────────────────────────────────────────

def scrape_epgb():
    out = []
    for e in _ld(_get("https://www.epgb.co.il/")):
        if e.get("@type") != "MusicEvent" or "Cancelled" in (e.get("eventStatus") or ""):
            continue
        start = _local(e["startDate"])
        if start.date() < date.today():
            continue
        acts = e.get("performer") or {}
        acts = " · ".join(p["name"] for p in (acts if isinstance(acts, list) else [acts]) if p.get("name"))
        out.append(dict(
            source="venue_epgb", source_id=e["url"].split("id=")[-1], title=e["name"].strip(),
            description=acts, category="music", subcategory="dj-set", venue_name="Radio EPGB",
            event_date=start.date(), start_time=f"{start:%H:%M}", end_time=None,
            image_url=e.get("image"), ticket_url=e["url"], source_url=e["url"],
            tags=["Party"] + genre_tags(f"{e['name']} {acts}")))
    return out


# ── FOMA ─────────────────────────────────────────────────────────────────────
# The gallery links a public calendar from its homepage. "הגלריה פתוחה" entries
# are opening hours, not events.

FOMA_ICS = ("https://calendar.google.com/calendar/ical/8f4307233c940cd4682aab03f21300d71a4674adb932e225c1a3922bd77f9754"
            "%40group.calendar.google.com/public/basic.ics")


def scrape_foma():
    text = re.sub(r"\r?\n[ \t]", "", _get(FOMA_ICS))            # unfold long lines
    out = []
    for block in text.split("BEGIN:VEVENT")[1:]:
        f = {}
        for line in block.splitlines():
            k, _, v = line.partition(":")
            f.setdefault(k.split(";")[0], v)
        un = lambda s: re.sub(r"\\([,;\\])", r"\1", (s or "").replace("\\n", " "))
        title = re.sub(r"^[^\w\"'״]+", "", un(f.get("SUMMARY"))).strip()
        m = re.match(r"(\d{8})(?:T(\d{4})\d\d(Z?))?", f.get("DTSTART", ""))
        if not title or not m or "הגלריה פתוחה" in title or f.get("STATUS") == "CANCELLED":
            continue
        def when(v):
            x = datetime.strptime(v[:13], "%Y%m%dT%H%M")
            return x.replace(tzinfo=timezone.utc).astimezone(TZ) if v.endswith("Z") else x
        start = when(f["DTSTART"]) if m[2] else None
        d = start.date() if start else datetime.strptime(m[1], "%Y%m%d").date()
        if d < date.today():
            continue
        desc = re.split(r"למידע נוסף|‏?הצטרפות באמצעות", _strip(un(f.get("DESCRIPTION"))))[0].strip()
        music = MUSIC_RE.search(title) or re.search(r"\bMC\b|לייב|\blive\b|מסיב", title, re.I)
        out.append(dict(
            source="venue_foma", source_id=f["UID"].split("@")[0] + f"-{d}", title=title, description=desc[:600],
            category="music" if music else "cultural", subcategory="live" if music else "exhibition",
            venue_name="FOMA", event_date=d, start_time=f"{start:%H:%M}" if start else None,
            end_time=f"{when(f['DTEND']):%H:%M}" if start and "T" in f.get("DTEND", "") else None,
            image_url=None, ticket_url="https://www.foma.co.il/the-events/",
            source_url="https://www.foma.co.il/the-events/",
            tags=["Live Music"] if music else ["Art"]))
    return out


# ── CCA Tel Aviv ─────────────────────────────────────────────────────────────

CCA_DATE = re.compile(r"((?:January|February|March|April|May|June|July|August|September|October|November|December)"
                      r" \d{1,2}, 20\d\d) (\d{1,2}:\d{2}[ap]m)")


def scrape_cca():
    soup = BeautifulSoup(_get("https://www.cca.org.il/events"), "html.parser")
    links = list(dict.fromkeys(a["href"] for a in soup.select('a[href*="/event-en/"]')))

    # The list shows date + title in the same order as its links; past events
    # follow the upcoming ones and are cut off.
    for x in soup(["script", "style"]):
        x.decompose()
    text = _txt(soup).split("UPCOMING EVENTS", 1)[-1].split("PAST EVENTS")[0]
    rows = re.findall(CCA_DATE.pattern + r" (.+?) READ MORE", text)
    out = []
    for (day, hm, title), href in zip(rows, links):
        start = datetime.strptime(f"{day} {hm}", "%B %d, %Y %I:%M%p")
        if start.date() < date.today():
            continue
        if FAMILY_RE.search(title):
            continue
        page = BeautifulSoup(_get(href), "html.parser")
        og = lambda p: (page.find("meta", property=p) or {}).get("content") or ""
        # Never pair a title with someone else's page.
        if title.split("|")[-1].strip()[:12].lower() not in og("og:title").lower():
            log.warning(f"cca: {title!r} does not match {og('og:title')!r}")
            continue
        for x in page(["script", "style"]):
            x.decompose()
        body = _txt(page).split("top of page", 1)[-1].split("bottom of page")[0].strip()
        music = MUSIC_RE.search(title)
        show = re.search(r"performance", title, re.I)
        out.append(dict(
            source="venue_cca", source_id=f"{_slug(href)}-{start:%Y-%m-%d}", title=title.strip(),
            description=body[:600],
            category="music" if music else "dance" if show else "cultural",
            subcategory="live" if music else "show" if show else "talk",
            venue_name="CCA Tel Aviv", event_date=start.date(), start_time=f"{start:%H:%M}", end_time=None,
            image_url=og("og:image") or None, ticket_url=href, source_url=href,
            tags=["Live Music"] if music else ["Performance"] if show else ["Art"]))
    return out


# ── Hateiva (contemporary music, Jaffa) ──────────────────────────────────────

def _wix_events(node):
    """Every event object inside a Wix page's embedded state."""
    if isinstance(node, dict):
        if "scheduling" in node and "title" in node:
            yield node
            return
        node = node.values()
    if isinstance(node, (list, type({}.values()))):
        for x in node:
            yield from _wix_events(x)


def scrape_hateiva():
    found = {}
    for path in ("", quote("התיבה-מציגה"), quote("אירועים-בתיבה")):
        s = BeautifulSoup(_get("https://www.hateiva.com/" + path), "html.parser").find(id="wix-warmup-data")
        for e in _wix_events(json.loads(s.text)) if s else ():
            found[e["id"]] = e
    out = []
    for e in found.values():
        cfg = e["scheduling"].get("config") or {}
        if not cfg.get("startDate") or cfg.get("scheduleTbd"):
            continue
        start, title = _local(cfg["startDate"]), e["title"].strip()
        desc = _strip(e.get("description"))
        text = f"{title} {desc}"
        if start.date() < date.today() or FAMILY_RE.search(text):
            continue
        comedy = re.search(r"סטנד[\s-]?אפ", text)
        sub = "jazz" if JAZZ_RE.search(text) else "classical" if CLASSICAL_RE.search(text) else "live"
        url = f"https://www.hateiva.com/event-details/{quote(e['slug'])}" if e.get("slug") else "https://www.hateiva.com/"
        out.append(dict(
            source="venue_hateiva", source_id=e["id"], title=title, description=desc[:600],
            category="standup" if comedy else "music", subcategory="standup" if comedy else sub,
            venue_name="Hateiva", event_date=start.date(), start_time=f"{start:%H:%M}",
            end_time=f"{_local(cfg['endDate']):%H:%M}" if cfg.get("endDate") else None,
            image_url=(e.get("mainImage") or {}).get("url"), ticket_url=url, source_url=url,
            tags=["Stand Up"] if comedy else [{"jazz": "Jazz", "classical": "Classical"}.get(sub, "Live Music")]))
    return out


# ── Yung Yidish (klezmer, cabaret; Central Bus Station) ──────────────────────

def scrape_yungyidish():
    page = _get("https://yiddish.co.il/events.html")
    rows = json.JSONDecoder().raw_decode(page.split('"events":', 1)[1].lstrip())[0]
    out, seen = [], set()
    for e in rows:
        d = date.fromisoformat(e["d"])
        title = re.sub(r"\s+", " ", _strip(e.get("he"))).strip(" –-")
        # The weekly reading group and the singing lessons are classes, not nights out.
        if (d < date.today() or e.get("where") != "tlv" or not title or (d, title) in seen
                or re.search(r"סידרא|ללמוד|שיעור", title) or FAMILY_RE.search(title)):
            continue
        seen.add((d, title))
        play = "הצגה" in title
        out.append(dict(
            source="venue_yungyidish", source_id=f"{d}-{(e.get('time') or '').replace(':', '')}-{_slug(e['url'])[:80]}",
            title=title, description=_strip(e.get("fhe") or e.get("dhe"))[:600],
            category="cultural" if play else "music", subcategory="theater" if play else "live",
            venue_name="Yung Yidish", event_date=d, start_time=e.get("time") or None, end_time=None,
            image_url=e.get("img") or None, ticket_url=e.get("tickets") or e["url"], source_url=e["url"],
            tags=["Theater"] if play else ["Live Music"]))
    return out


# ── Techno Airlines ──────────────────────────────────────────────────────────

def scrape_technoairlines():
    out = []
    for d in _ld(_get("https://www.technoairlines.com/events/tel-aviv")):
        if d.get("@type") != "ItemList":
            continue
        for item in d["itemListElement"]:
            e = item["item"]
            venue = re.sub(r"^TBA\s*-\s*|,?\s*Tel Aviv$", "", e["location"]["name"]).strip()
            start = _local(e["startDate"])
            if not venue or start.date() < date.today() or "Cancelled" in (e.get("eventStatus") or ""):
                continue                                   # no venue = pride parades, promoter pages
            acts = " · ".join(p["name"] for p in e.get("performer") or [] if p.get("name"))
            out.append(dict(
                source="technoairlines", source_id=_slug(e["url"]), title=e["name"].strip(), description=acts,
                category="music", subcategory="dj-set", venue_name=venue,
                event_date=start.date(), start_time=f"{start:%H:%M}",
                end_time=f"{_local(e['endDate']):%H:%M}" if e.get("endDate") else None,
                image_url=e.get("image") if isinstance(e.get("image"), str) else None,
                ticket_url=(e.get("offers") or {}).get("url") or e["url"], source_url=e["url"],
                tags=["Party", "Techno"]))
    return out


# ── Zygo ─────────────────────────────────────────────────────────────────────

def _in_tel_aviv(geo):
    lat, lon = geo.get("latitude") or 0, geo.get("longitude") or 0
    return 32.03 <= lat <= 32.14 and 34.74 <= lon <= 34.83


def scrape_zygo():
    links = {}
    for path in ("", "/tel-aviv", "/weekend"):
        for a in BeautifulSoup(_get("https://zygo.co.il" + path), "html.parser").select('a[href^="/event/"]'):
            links.setdefault(a["href"].split("?")[0], None)

    def detail(path):
        try:
            return path, next((x for x in _ld(_get("https://zygo.co.il" + path)) if x.get("@type") == "Event"), None)
        except requests.RequestException as e:
            log.warning(f"zygo {path}: {e}")
            return path, None

    out = []
    with ThreadPoolExecutor(5) as ex:
        for path, e in ex.map(detail, links):
            if not e or not _in_tel_aviv((e.get("location") or {}).get("geo") or {}):
                continue
            # Mostly mainstream party lines, which go-out already covers. Keep
            # the electronic nights.
            genres = genre_tags(f"{e['name']} {e.get('description') or ''}")
            club = canonical_venue(e["location"].get("name")) or {}
            if set(genres) - UNDERGROUND or not (genres or club.get("kind") == "underground_club"):
                continue
            start = _local(e["startDate"])
            if start.date() < date.today():
                continue
            loc = e["location"]
            place = loc.get("name") or (loc.get("address") or {}).get("streetAddress")
            if re.fullmatch(r"(?i)\s*(israel|tel aviv(?:-yafo)?(?: district)?|תל אביב)(?:, israel)?\s*", place or ""):
                place = None
            out.append(dict(
                source="zygo", source_id=path.split("/")[-1], title=e["name"].strip(),
                description=_strip(e.get("description"))[:600], category="music", subcategory="dj-set",
                venue_name=place, event_date=start.date(), start_time=f"{start:%H:%M}",
                end_time=f"{_local(e['endDate']):%H:%M}" if e.get("endDate") else None,
                price_min=_price((e.get("offers") or {}).get("price")), price_max=None,
                image_url=e.get("image"), ticket_url="https://zygo.co.il" + path,
                source_url="https://zygo.co.il" + path, tags=["Party"] + genres))
    return out


def _jazz_calendar(page):
    out = []
    for h in BeautifulSoup(page, "html.parser").find_all("h2"):
        m = re.match(r"(\d{1,2}) ב(\S+)", _txt(h))
        if not m or m[2] not in HE_MONTHS or not h.find_parent("section"):
            continue
        d = _next_date(int(m[1]), HE_MONTHS.index(m[2]) + 1)
        for a in h.find_parent("section").find_all("article"):
            place, title, tm = _txt(a.find("p")), _txt(a.h3), re.search(r"\d\d:\d\d", _txt(a))
            venue, _, city = place.rpartition("—")
            if not title or not venue.strip() or not re.search("תל אביב|יפו", city):
                continue
            link = next((x["href"] for x in a.find_all("a", href=True) if x["href"].startswith("http")), None)
            v = canonical_venue(venue)
            out.append(dict(
                source="jazzcalendar", source_id=f"{d}-{_slug(venue)}-{_slug(title)}"[:120], title=title, description="",
                category="music", subcategory="jazz", venue_name=v["name"] if v else venue.strip(), event_date=d, start_time=tm and tm[0],
                end_time=None, image_url=None, ticket_url=link, source_url="https://israeljazzcalendar.com/", tags=["Jazz", "Live Music"]))
    return out


def scrape_jazzcalendar():
    """Gathered by hand and machine for the jazz scene: the odd nights at clubs that only post on Instagram."""
    return _jazz_calendar(_get("https://israeljazzcalendar.com/"))


MATMON = "https://matmon.space"


def scrape_matmon():
    """Its programme page: a section per day. Courses are left out, except one-off workshops."""
    out = []
    for day in BeautifulSoup(_get(MATMON + "/program"), "html.parser").select(".programme__day"):
        dm = re.search(r"(\d{1,2})\.(\d{1,2})", _txt(day.select_one(".programme__dm")))
        for a in day.select(".programme__row > a") if dm else []:
            get = lambda c: _txt(a.select_one(".programme__" + c))
            kind, title, d = get("type"), get("title"), _next_date(int(dm[1]), int(dm[2]))
            subs = [_txt(x) for x in a.select(".programme__sub")]
            if not title or d < date.today() or "קורס" in kind or any("מפגשים" in x for x in subs):
                continue
            film, price = "קולנוע" in kind, re.search(r"(\d+) ?₪", get("price"))
            sold = "סולד" in get("meta") or "אזל" in get("meta")
            img, start = a.select_one("img"), re.match(r"\d\d:\d\d", get("time"))
            category, subcategory, tag = (("cultural", "screening", "Film") if film else ("music", "live", "Live Music") if re.search("מוזיק|הופעה", kind)
                                          else ("cultural", "talk", "Talk") if "הרצא" in kind else ("cultural", "show", "Community"))
            url = MATMON + quote(a["href"], safe="/%")
            out.append(dict(
                source="venue_matmon", source_id=f"{_slug(a['href'].split('/')[-1])}-{d}"[:120], title=title, description=". ".join(subs)[:600],
                category=category, subcategory=subcategory, venue_name="Matmon", event_date=d, start_time=start and start[0], end_time=None,
                price_min=_price(price and price[1]), price_max=None, image_url=img and img.get("src"), ticket_url=url, source_url=url,
                tags=[tag] + (["Sold Out"] if sold else [])))

    def about(url):                                     # the programme has one line; the film's own page says what it is about
        try:
            return url, synopsis([_txt(p) for p in BeautifulSoup(_get(url), "html.parser").select(".event__body p")])
        except requests.RequestException:
            return url, ""
    with ThreadPoolExecutor(3) as ex:
        pages = dict(ex.map(about, {e["source_url"] for e in out if e["tags"][0] == "Film"}))
    for e in out:
        e["description"] = "\n".join(x for x in (e["description"], pages.get(e["source_url"])) if x)
    return out


def scrape_handpicked():
    """Nights nobody publishes in a readable way. Required: title, venue, date."""
    rows = json.loads(pathlib.Path(__file__).with_name("handpicked.json").read_text())
    return [dict(
        source="handpicked", source_id=f"{e['date']}-{_slug(e['venue'])}-{_slug(e['title'])}"[:120],
        title=e["title"], description=e.get("description", ""),
        category=e.get("category", "music"), subcategory=e.get("subcategory", "live"),
        venue_name=e["venue"], event_date=date.fromisoformat(e["date"]),
        start_time=e.get("start"), end_time=e.get("end"), image_url=None,
        ticket_url=e.get("ticket"), source_url=e.get("link"), tags=e.get("tags", []),
    ) for e in rows if date.fromisoformat(e["date"]) >= date.today() - timedelta(120)]      # recent ones stay findable


SCRAPERS = {
    **{sid: (lambda sid=sid: scrape_smarticket(sid)) for sid in SMART},
    "venue_haezor":   scrape_haezor,
    "venue_epgb":     scrape_epgb,
    "venue_foma":     scrape_foma,
    "venue_cca":      scrape_cca,
    "venue_hateiva":  scrape_hateiva,
    "venue_yungyidish": scrape_yungyidish,
    "venue_matmon":   scrape_matmon,
    "jazzcalendar":   scrape_jazzcalendar,
    "handpicked":     scrape_handpicked,
    "technoairlines": scrape_technoairlines,
    "zygo":           scrape_zygo,
}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    names = [n for n in SCRAPERS if not sys.argv[1:] or any(p in n for p in sys.argv[1:])]
    def go(n):
        try:
            return n, SCRAPERS[n]()
        except Exception as e:
            log.exception(n)
            return n, []
    with ThreadPoolExecutor(5) as ex:
        for name, evs in ex.map(go, names):
            print(f"\n== {name}: {len(evs)}")
            for e in evs[:14]:
                print("  ", e["event_date"], e["start_time"], e["venue_name"], "|", e["title"][:50], "|",
                      e["category"], e["subcategory"], e["tags"], e.get("price_min"), bool(e["image_url"]),
                      "|", e["description"][:50])
