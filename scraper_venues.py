"""
mytlv.ai — Direct venue scraper
Scrapes Barby and Levontin 7 using Playwright (both are JS-rendered).
Hangar 11 uses plain requests.

Usage:
  set -a; source .env.local; set +a; python3 scraper_venues.py            # scrape + upsert
  python scraper_venues.py --dry-run                       # print only
  python scraper_venues.py --venue barby                   # single venue
"""
import os, re, sys, time, logging, argparse
from datetime import date, datetime, timezone, timedelta

# Israel Daylight Time (UTC+3, Jun–Oct). Standard time is UTC+2.
_IDT = timezone(timedelta(hours=3))
from dataclasses import dataclass, field
from typing import Optional
import psycopg2
from psycopg2.extras import execute_values

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# ── Venue config ─────────────────────────────────────────────────────────────

VENUES = {
    "barby": {
        "label":        "Barby",
        "url":          "https://www.barby.co.il",
        "events_url":   "https://www.barby.co.il",
        "neighborhood": "Jaffa Port",
        "category":     "music",
        "subcategory":  "live",
        "strategy":     "playwright",
    },
    "levontin7": {
        "label":        "Levontin 7",
        "url":          "https://levontin7.com",
        "events_url":   "https://levontin7.com/events/",
        "neighborhood": "Florentin",
        "category":     "music",
        "subcategory":  "live",
        "strategy":     "playwright",
    },
    "hangar11": {
        "label":        "Hangar 11",
        "url":          "https://hangar11.co.il",
        "events_url":   "https://hangar11.co.il/events/",
        "neighborhood": "Tel Aviv Port",
        "category":     "music",
        "subcategory":  "live",
        "strategy":     "html",
    },
    "beit_radical": {
        "label":        "Beit Radical",
        "url":          "https://radical.org.il",
        "events_url":   "https://radical.org.il/events/",
        "neighborhood": "Herzl Hill",
        "category":     "cultural",
        "subcategory":  "talk",
        "strategy":     "html",
    },
    "hameretz2": {
        "label":        "Hameretz 2",
        "url":          "https://hameretz2.org",
        "events_url":   "https://hameretz2.org",
        "neighborhood": "South TLV",
        "category":     "cultural",
        "subcategory":  "general",
        "strategy":     "html",
    },
    "audiophil": {
        # Tickets on partiq.co, which has a public JSON API per brand.
        "label":        "Audiophil",
        "url":          "https://audiophil.co.il",
        "events_url":   "https://partiq.co/?brand=audiophil",
        "partiq_brand": "audiophil",
        "neighborhood": "Florentin",
        "category":     "music",
        "subcategory":  "dj-set",
        "strategy":     "html",
    },
    "ozen": {
        "label":        "Ozen Bar",
        "url":          "https://ozentelaviv.com",
        "events_url":   "https://ozentelaviv.com/",
        "neighborhood": "City Center",
        "category":     "music",
        "subcategory":  "live",
        "strategy":     "html",
    },
    "teder": {
        "label":        "Teder.fm",
        "url":          "https://www.teder.fm",
        "events_url":   "https://www.teder.fm/",
        "neighborhood": "Tel Aviv Port",
        "category":     "music",
        "subcategory":  "live",
        "strategy":     "html",
    },
    "gagarin": {
        # WordPress + The Events Calendar → public REST API, no HTML parsing.
        "label":        "Gagarin",
        "url":          "https://gagarin.co.il",
        "events_url":   "https://gagarin.co.il/wp-json/tribe/events/v1/events",
        "neighborhood": "Florentin",
        "category":     "music",
        "subcategory":  "dj-set",
        "strategy":     "html",
    },
    "tmuna": {
        # tmuna.co.il's hosting lapsed (dead domain); moved to tmu-na.org.il.
        "label":        "Tmuna Theater",
        "url":          "https://www.tmu-na.org.il",
        "events_url":   "https://www.tmu-na.org.il/",
        "neighborhood": "Jaffa",
        "category":     "cultural",
        "subcategory":  "general",
        "strategy":     "playwright",
    },
}

# ── Data model ────────────────────────────────────────────────────────────────

@dataclass
class VenueEvent:
    source:      str
    source_id:   str
    title:       str
    venue_name:  str
    neighborhood: Optional[str]
    category:    str
    subcategory: str
    event_date:  Optional[date]
    start_time:  Optional[str]
    end_time:    Optional[str]
    image_url:   Optional[str]
    ticket_url:  Optional[str]
    source_url:  str
    price_min:   Optional[int] = None
    price_max:   Optional[int] = None
    description: str = ""
    tags:        list = field(default_factory=list)

# ── Helpers ───────────────────────────────────────────────────────────────────

HE_MONTHS = {"ינואר":1,"פברואר":2,"מרץ":3,"אפריל":4,"מאי":5,"יוני":6,
              "יולי":7,"אוגוסט":8,"ספטמבר":9,"אוקטובר":10,"נובמבר":11,"דצמבר":12}

def _slugify(s: str) -> str:
    s = re.sub(r"[^\w\s-]", "", s.lower())
    return re.sub(r"[\s_]+", "-", s.strip())[:60]

def _parse_price(text: str):
    """Returns (min, max). Returns (None, None) when price is unknown/unlisted."""
    if not text: return None, None
    if "חינ" in text or "free" in text.lower(): return 0, None
    nums = [int(n) for n in re.findall(r"\d+", text) if 5 < int(n) < 5000]
    if not nums: return None, None
    return min(nums), (max(nums) if len(set(nums)) > 1 else None)

_HE_MONTHS = {
    "ינואר": 1, "פברואר": 2, "מרץ": 3, "אפריל": 4, "מאי": 5, "יוני": 6,
    "יולי": 7, "אוגוסט": 8, "ספטמבר": 9, "אוקטובר": 10, "נובמבר": 11, "דצמבר": 12,
}

def _parse_hebrew_full_date(text: str):
    """'רביעי, 26 באוגוסט 2026 22:00' → (date, 'HH:MM'). Unlike
    _parse_hebrew_date this expects an explicit year, as eventer.co.il's
    widget gives (no rollover guessing needed)."""
    if not text: return None, None
    m = re.search(r"(\d{1,2})\s+ב?([א-ת]+)\s+(\d{4})", text)
    if not m: return None, None
    day, year = int(m.group(1)), int(m.group(3))
    month = next((v for k, v in _HE_MONTHS.items() if m.group(2).startswith(k) or k in m.group(2)), None)
    if not month: return None, None
    try:
        d = date(year, month, day)
    except ValueError:
        return None, None
    tm = re.search(r"(\d{1,2}):(\d{2})", text[m.end():])
    start_time = f"{tm.group(1).zfill(2)}:{tm.group(2)}" if tm else None
    return d, start_time


def _parse_hebrew_date(text: str):
    """'יום שישי, 24 ביולי ב- 09:00' → (date, 'HH:MM'). Rolls over to next year
    if the parsed date has already passed (the site omits the year)."""
    if not text: return None, None
    m = re.search(r"(\d{1,2})\s+ב?([א-ת]+)", text)
    if not m: return None, None
    day = int(m.group(1))
    month = next((v for k, v in _HE_MONTHS.items() if m.group(2).startswith(k) or k in m.group(2)), None)
    if not month: return None, None

    year = date.today().year
    try:
        d = date(year, month, day)
    except ValueError:
        return None, None
    if d < date.today() - timedelta(days=30):
        d = date(year + 1, month, day)

    tm = re.search(r"(\d{1,2}):(\d{2})", text)
    start_time = f"{tm.group(1).zfill(2)}:{tm.group(2)}" if tm else None
    return d, start_time


def _derive_categories(category, subcategory):
    if category == "cultural" and subcategory == "exhibition": return ["art"]
    if category == "market" and subcategory == "food": return ["food"]
    return [category]

# ── Barby scraper ─────────────────────────────────────────────────────────────

def _scrape_barby(page, cfg) -> list[VenueEvent]:
    log.info("Barby: loading page...")
    page.goto(cfg["events_url"], timeout=30000, wait_until="domcontentloaded")
    time.sleep(6)  # wait for React hydration

    cards = page.evaluate("""() => {
        const results = [];
        document.querySelectorAll('.card-home').forEach(card => {
            const lines = (card.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean);
            const imgEl = card.querySelector('img');
            const linkEl = card.closest('a') || card.querySelector('a');
            results.push({
                lines,
                img: imgEl ? imgEl.src : null,
                href: linkEl ? linkEl.href : null,
            });
        });
        return results;
    }""")

    log.info(f"Barby: found {len(cards)} cards")
    events = []
    detail_page = page.context.new_page()

    def _fetch_barby_price(show_url):
        """Fetch price from a barby.co.il/show/NNNN page."""
        if not show_url or "/show/" not in show_url:
            return None, None
        try:
            detail_page.goto(show_url, timeout=12000, wait_until="domcontentloaded")
            time.sleep(1.5)
            txt = detail_page.inner_text("body")
            # Look for "NNN ₪" or "₪NNN" or "NNN ILS" patterns
            prices = []
            for m in re.findall(r"(\d{2,4})\s*[₪]", txt):
                n = int(m)
                if 10 <= n <= 2000: prices.append(n)
            for m in re.findall(r"[₪]\s*(\d{2,4})", txt):
                n = int(m)
                if 10 <= n <= 2000: prices.append(n)
            for m in re.findall(r"(\d{2,4})\s*ILS", txt, re.I):
                n = int(m)
                if 10 <= n <= 2000: prices.append(n)
            if not prices:
                return None, None
            prices = sorted(set(prices))
            return prices[0], (prices[-1] if len(prices) > 1 else None)
        except Exception as e:
            log.debug(f"Barby price fetch error {show_url}: {e}")
            return None, None

    for card in cards:
        lines = card.get("lines", [])
        if not lines: continue

        # Find the date line: "דלתות: HH:MM | DD/MM יום"
        date_line = next((l for l in lines if "דלתות" in l and "|" in l), None)
        if not date_line: continue

        # Parse date + time from "דלתות: 21:00 | 15/06 שני"
        m = re.search(r"דלתות:\s*(\d{1,2}:\d{2})\s*\|\s*(\d{1,2})/(\d{2})", date_line)
        if not m: continue
        start_time = m.group(1)
        day, month = int(m.group(2)), int(m.group(3))
        year = date.today().year
        # Handle year rollover
        if month < date.today().month - 1:
            year += 1
        try:
            ev_date = date(year, month, day)
        except ValueError:
            continue

        # Title: longest non-status line before the date line
        status_words = {"כרטיסים", "לרכישת", "בודדים", "אזלו", "מחיר", "דלתות"}
        title_candidates = []
        for l in lines:
            if l == date_line: break
            if not any(w in l for w in status_words) and len(l) > 2:
                title_candidates.append(l)
        if not title_candidates: continue
        title = title_candidates[0].strip()
        if not title: continue

        # Ticket availability
        sold_out = any("אזלו" in l for l in lines)
        show_url = card.get("href") or cfg["url"]
        ticket_url = show_url if not sold_out else None

        # Fetch price from detail page; fallback to card text
        price_min, price_max = _fetch_barby_price(show_url)
        if price_min is None:
            price_line = next((l for l in lines if "מחיר" in l or "₪" in l), None)
            price_min, price_max = _parse_price(price_line or "")

        source_id = f"barby-{ev_date.isoformat()}-{_slugify(title)}"

        tags = ["Live Music"]
        if sold_out: tags.append("Sold Out")

        events.append(VenueEvent(
            source="venue_barby",
            source_id=source_id,
            title=title,
            venue_name=cfg["label"],
            neighborhood=cfg["neighborhood"],
            category=cfg["category"],
            subcategory=cfg["subcategory"],
            event_date=ev_date,
            start_time=start_time,
            end_time=None,
            image_url=card.get("img"),
            ticket_url=ticket_url,
            source_url=show_url,
            price_min=price_min,
            price_max=price_max,
            tags=tags,
        ))

    detail_page.close()
    log.info(f"Barby: {len(events)} events parsed")
    return events

# ── Levontin 7 scraper ────────────────────────────────────────────────────────

def _scrape_levontin7(page, cfg) -> list[VenueEvent]:
    log.info("Levontin 7: loading page...")
    page.goto(cfg["events_url"], timeout=30000, wait_until="domcontentloaded")
    time.sleep(4)

    # The site dropped the old ?sd=<timestamp> listing links; event cards are
    # now <article class="type-fat-event"> with no date on the listing page
    # at all — date, time and price all live on the eventer.co.il ticket
    # widget linked from each event's detail page.
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(page.content(), "html.parser")

    cards = []
    for art in soup.select("article.type-fat-event"):
        a = art.select_one("h2.entry-title a")
        if not a: continue
        href = a.get("href", "")
        title = a.get_text(strip=True)
        if not href or not title: continue
        img = art.select_one("img")
        img_url = (img.get("data-src") or img.get("src")) if img else None
        cards.append({"href": href, "title": title, "image_url": img_url})

    log.info(f"Levontin 7: found {len(cards)} event links")

    events = []
    detail_page = page.context.new_page()

    def _fetch_levontin_details(slug_url):
        """Visit a Levontin event page, find the eventer.co.il iframe, fetch it
        directly, and pull ticket prices + the show's date/time from its text."""
        try:
            detail_page.goto(slug_url, timeout=12000, wait_until="domcontentloaded")
            time.sleep(1.5)

            eventer_src = detail_page.evaluate("""() => {
                const iframe = document.querySelector('iframe[src*="eventer.co.il"]');
                return iframe ? iframe.src : null;
            }""")
            if not eventer_src:
                return None, None, None, None

            detail_page.goto(eventer_src, timeout=12000, wait_until="domcontentloaded")
            time.sleep(3)  # eventer ticket widget needs time to render
            txt = detail_page.inner_text("body")

            prices = []
            for m in re.findall(r"[₪]\s*(\d{2,4})", txt) + re.findall(r"(\d{2,4})\s*[₪]", txt):
                n = int(m)
                if 10 <= n <= 2000:
                    prices.append(n)
            price_min, price_max = (None, None)
            if prices:
                unique = sorted(set(prices))
                price_min, price_max = unique[0], (unique[-1] if len(unique) > 1 else None)

            date_m = re.search(r"מועד התחלה:\s*([^\n]+\n[^\n]+)", txt)
            ev_date, start_time = _parse_hebrew_full_date(date_m.group(1) if date_m else txt)

            return price_min, price_max, ev_date, start_time
        except Exception as e:
            log.debug(f"Levontin details fetch error {slug_url}: {e}")
            return None, None, None, None

    for card in cards:
        slug_url = card["href"].split("?")[0]
        slug_m = re.search(r"/events/([^/?]+)", slug_url)
        slug = slug_m.group(1) if slug_m else _slugify(card["title"])

        price_min, price_max, ev_date, start_time = _fetch_levontin_details(slug_url)
        if not ev_date: continue

        source_id = f"{slug}-{ev_date.isoformat()}"

        events.append(VenueEvent(
            source="venue_levontin7",
            source_id=source_id,
            title=card["title"],
            venue_name=cfg["label"],
            neighborhood=cfg["neighborhood"],
            category=cfg["category"],
            subcategory=cfg["subcategory"],
            event_date=ev_date,
            start_time=start_time,
            end_time=None,
            image_url=card["image_url"],
            ticket_url=slug_url,
            source_url=card["href"],
            price_min=price_min,
            price_max=price_max,
            tags=["Live Music"],
        ))

    detail_page.close()
    log.info(f"Levontin 7: {len(events)} events parsed")
    return events

# ── Hangar 11 scraper (static HTML) ──────────────────────────────────────────

def _scrape_hangar11(cfg) -> list[VenueEvent]:
    import requests
    from bs4 import BeautifulSoup

    log.info("Hangar 11: fetching...")
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"}
    try:
        r = requests.get(cfg["events_url"], headers=headers, timeout=20)
        r.raise_for_status()
    except Exception as e:
        log.warning(f"Hangar 11 fetch failed: {e}")
        return []

    soup = BeautifulSoup(r.text, "html.parser")
    events = []

    # Site runs the Avada "Fusion Events" shortcode now (no <article> tags,
    # Hebrew relative dates like "יום שישי, 24 ביולי ב- 09:00").
    for post in soup.select(".fusion-events-post"):
        title_el = post.select_one(".fusion-events-meta h2 a, h2 a")
        if not title_el: continue
        title = title_el.get_text(strip=True)
        url   = title_el.get("href", "")

        date_el = post.select_one(".tribe-event-date-start")
        ev_date, start_time = _parse_hebrew_date(date_el.get_text(strip=True) if date_el else None)

        img_el = post.select_one(".tribe-events-event-image, img")
        img_url = None
        if img_el:
            style = img_el.get("style", "")
            m = re.search(r"url\(([^)]+)\)", style)
            img_url = m.group(1) if m else img_el.get("src")

        if not title or not ev_date: continue
        source_id = f"hangar11-{ev_date.isoformat()}-{_slugify(title)}"

        events.append(VenueEvent(
            source="venue_hangar11",
            source_id=source_id,
            title=title,
            venue_name=cfg["label"],
            neighborhood=cfg["neighborhood"],
            category=cfg["category"],
            subcategory=cfg["subcategory"],
            event_date=ev_date,
            start_time=start_time,
            end_time=None,
            image_url=img_url,
            ticket_url=url or cfg["url"],
            source_url=url or cfg["url"],
            tags=["Live Music"],
        ))

    log.info(f"Hangar 11: {len(events)} events parsed")
    return events

# ── Shared HTTP helpers ──────────────────────────────────────────────────────

_UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"}


def _ld_events(html_text):
    """All schema.org Event-like objects in a page's JSON-LD blocks."""
    import json
    out = []
    for raw in re.findall(r'<script type="application/ld\+json"[^>]*>(.*?)</script>', html_text, re.S):
        try:
            j = json.loads(raw)
        except ValueError:
            continue
        stack = j if isinstance(j, list) else [j]
        while stack:
            o = stack.pop()
            if isinstance(o, list):
                stack.extend(o)
                continue
            if not isinstance(o, dict):
                continue
            stack.extend(o.get("@graph") or [])
            stack.extend(o.get("subEvent") or [])
            t = o.get("@type")
            t = t if isinstance(t, list) else [t]
            if any(isinstance(x, str) and x.endswith("Event") for x in t) and o.get("startDate"):
                out.append(o)
    return out


def _local_dt(iso):
    """'2026-12-11T22:00:00+02:00' → (date, 'HH:MM') in Israel time."""
    from zoneinfo import ZoneInfo
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    if dt.tzinfo:
        dt = dt.astimezone(ZoneInfo("Asia/Jerusalem"))
    return dt.date(), dt.strftime("%H:%M")


# ── Hameretz 2 (static HTML + JSON-LD) ───────────────────────────────────────
# 2026 redesign: every show has its own /e/<slug>/ page with a schema.org Event
# (start/end, price, image). Section pages tell us the kind of show.

_H2_DEPT = {
    "dept-music":   ("music",    "live"),
    "dept-night":   ("music",    "dj-set"),
    "dept-theatre": ("cultural", "theater"),
    "dept-cinema":  ("cultural", "film"),
}
_H2_KW = [
    (re.compile(r"מסיב|party|rave|רייב|דיג'?יי|dj", re.I),        ("music",    "dj-set")),
    (re.compile(r"הצג|תיאטר|theat|שייקספיר|מחזה", re.I),          ("cultural", "theater")),
    (re.compile(r"סרט|הקרנ|קולנוע|screening|film|לימבו", re.I),   ("cultural", "film")),
    (re.compile(r"מחול|dance", re.I),                             ("dance",    "show")),
    (re.compile(r"סטנד.?אפ|stand.?up|קומדי", re.I),               ("standup",  "show")),
]


def _h2_key(name):
    return re.sub(r"[^\w]+", "", (name or "").lower())


def _scrape_hameretz2(cfg) -> list[VenueEvent]:
    import html, requests
    s = requests.Session(); s.headers.update(_UA)
    base = cfg["url"].rstrip("/")

    # Every show page is linked from the site-wide footer list.
    try:
        home = s.get(f"{base}/schedule/", timeout=25).text
    except Exception as e:
        log.warning(f"Hameretz 2: {e}")
        return []
    links = sorted(set(re.findall(r'https://hameretz2\.org/e/[^"\'/?#]+/', home)))

    # Store products carry the department (music / night / theatre / cinema).
    dept, dept_by_id = {}, {}
    for page in range(1, 6):
        try:
            batch = s.get(f"{base}/wp-json/wc/store/v1/products",
                          params={"per_page": 100, "page": page}, timeout=25).json()
        except Exception:
            break
        for prod in batch or []:
            cats = [c["slug"] for c in prod.get("categories") or [] if c["slug"] in _H2_DEPT]
            if cats:
                dept.setdefault(_h2_key(html.unescape(prod.get("name") or "")), _H2_DEPT[cats[0]])
                dept_by_id[prod["id"]] = _H2_DEPT[cats[0]]
        if len(batch or []) < 100:
            break
    log.info(f"Hameretz 2: {len(links)} show pages, {len(dept)} categorised products")

    events, today = [], date.today()
    for url in links:
        try:
            page = s.get(url, timeout=20).text
        except Exception as e:
            log.debug(f"Hameretz 2 {url}: {e}")
            continue
        for o in _ld_events(page):
            d, t = _local_dt(o["startDate"])
            if d < today:
                continue
            name = html.unescape(o.get("name") or "").strip()
            desc = re.sub(r"\s+", " ", html.unescape(o.get("description") or ""))
            cat = dept.get(_h2_key(name))
            if not cat:
                k = _h2_key(name)
                cat = next((v for pk, v in dept.items() if k and (k in pk or pk in k)), None)
            if not cat:
                cat = next((v for rx, v in _H2_KW if rx.search(name + " " + desc[:300])), ("music", "live"))
            offers = o.get("offers") or {}
            offers = offers[0] if isinstance(offers, list) and offers else offers
            try:
                price = int(float(offers.get("price"))) if offers.get("price") not in (None, "") else None
            except (TypeError, ValueError):
                price = None
            img = o.get("image")
            img = img[0] if isinstance(img, list) and img else img
            img = img.get("url") if isinstance(img, dict) else img
            end = _local_dt(o["endDate"])[1] if o.get("endDate") else None
            slug = url.rstrip("/").rsplit("/", 1)[-1]
            events.append(VenueEvent(
                source="venue_hameretz2",
                source_id=f"hameretz2-{slug}-{d.isoformat()}-{t.replace(':', '')}",
                title=name or slug,
                venue_name=cfg["label"], neighborhood=cfg["neighborhood"],
                category=cat[0], subcategory=cat[1],
                event_date=d, start_time=t, end_time=end,
                image_url=img, ticket_url=offers.get("url") or url, source_url=url,
                price_min=price, price_max=None,
                description=desc[:600],
                tags=[],
            ))
        time.sleep(0.3)

    # Festival lineups list repeat sessions the /e/ pages don't.
    have = {(_h2_key(e.title), e.event_date, e.start_time) for e in events}
    try:
        fests = s.get(f"{base}/wp-json/hm2/v1/festivals", timeout=20).json()
        fests = fests.get("festivals", fests) if isinstance(fests, dict) else fests
        for f in fests or []:
            if not isinstance(f, dict) or f.get("state") != "live":
                continue
            members = s.get(f"{base}/wp-json/hm2/v1/festivals/events",
                            params={"slug": f["slug"]}, timeout=20).json().get("members") or []
            for m in members:
                if not m.get("start"):
                    continue
                d, t = date.fromisoformat(m["start"][:10]), m["start"][11:16]
                name = html.unescape(m.get("name") or "").strip()
                if d < today or (_h2_key(name), d, t) in have:
                    continue
                have.add((_h2_key(name), d, t))
                cat = dept_by_id.get(m.get("product_id")) or dept.get(_h2_key(name)) or ("music", "live")
                events.append(VenueEvent(
                    source="venue_hameretz2",
                    source_id=f"hameretz2-{m.get('event_code') or _h2_key(name)}-{d.isoformat()}-{t.replace(':', '')}",
                    title=name, venue_name=cfg["label"], neighborhood=cfg["neighborhood"],
                    category=cat[0], subcategory=cat[1],
                    event_date=d, start_time=t, end_time=None,
                    image_url=None, ticket_url=f"{base}/special/{f.get('path') or 'festival2'}/",
                    source_url=f"{base}/special/{f.get('path') or 'festival2'}/",
                    tags=[f.get("tag") or f.get("name") or "Festival"],
                ))
    except Exception as e:
        log.warning(f"Hameretz 2 festivals: {e}")

    log.info(f"Hameretz 2: {len(events)} events parsed")
    return events


# ── Beit Radical + HaMartef (WooCommerce) ────────────────────────────────────
# Events are WooCommerce products. The /calendar/ cards carry date + time and
# the product categories (basement = HaMartef, auditorium = main hall); the
# public Store API adds price and image.

_RADICAL_TYPE = [
    ("party",          ("music",    "dj-set")),
    ("concert",        ("music",    "live")),
    ("film-screening", ("cultural", "film")),
    ("workshop",       ("cultural", "general")),
    ("lecture",        ("cultural", "talk")),
    ("speaker-panel",  ("cultural", "talk")),
    ("book-club",      ("cultural", "talk")),
    ("social-evening", ("cultural", "meetup")),
]


def _scrape_beit_radical(cfg) -> list[VenueEvent]:
    import html, requests
    s = requests.Session(); s.headers.update(_UA)
    base = cfg["url"].rstrip("/")

    cards = {}
    for path in ("calendar/", "calendar/hamartef/", "calendar/auditorium/"):
        try:
            t = s.get(f"{base}/{path}", timeout=25).text
        except Exception as e:
            log.warning(f"Radical /{path}: {e}")
            continue
        for item in re.split(r'(?=<div data-elementor-type="loop-item")', t)[1:]:
            pid = re.search(r"e-loop-item-(\d+)", item)
            href = re.search(r'href="(https://radical\.org\.il/product/[^"]+)"', item)
            title = re.search(r"<h3[^>]*>(.*?)</h3>", item, re.S)
            when = re.search(r"(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\s*<", item)
            hhmm = re.search(r">\s*(\d{1,2}:\d{2})\s*<", item)
            if not (pid and href and title and when):
                continue
            cats = set(re.findall(r"product_cat-([\w-]+)", item[:2000]))
            cls = re.search(rf'class="([^"]*e-loop-item-{pid.group(1)}\b[^"]*)"', item)
            cards[pid.group(1)] = dict(
                url=href.group(1), cats=cats, sold=bool(cls and re.search(r"\boutofstock\b", cls.group(1))),
                title=html.unescape(re.sub(r"<[^>]+>", "", title.group(1))).strip(),
                day=int(when.group(1)), month=int(when.group(2)),
                year=int(when.group(3)) if when.group(3) else None,
                time=hhmm.group(1).zfill(5) if hhmm else None,
            )
    log.info(f"Radical: {len(cards)} calendar cards")

    store = {}
    try:
        for p in range(1, 6):
            r = s.get(f"{base}/wp-json/wc/store/v1/products",
                      params={"per_page": 100, "page": p, "category": "events"}, timeout=25)
            batch = r.json() if r.ok else []
            for prod in batch:
                store[str(prod["id"])] = prod
            if len(batch) < 100:
                break
    except Exception as e:
        log.warning(f"Radical store API: {e}")

    today, events = date.today(), []
    for pid, c in cards.items():
        year = c["year"] or today.year
        if year < 100: year += 2000
        try:
            d = date(year, c["month"], c["day"])
        except ValueError:
            continue
        if not c["year"] and d < today - timedelta(days=30):
            d = date(year + 1, c["month"], c["day"])
        if d < today:
            continue
        category, subcategory = cfg["category"], cfg["subcategory"]
        for key, cat in _RADICAL_TYPE:
            if any(x == key or x.startswith(key + "-") for x in c["cats"]):
                category, subcategory = cat
                break
        basement = "basement" in c["cats"]
        prod = store.get(pid) or {}
        pr = (prod.get("prices") or {})
        rng = pr.get("price_range") or {}
        def _p(v):
            try: return int(float(v)) if v not in (None, "") else None
            except (TypeError, ValueError): return None
        pmin = _p(rng.get("min_amount")) if rng else _p(pr.get("price"))
        pmax = _p(rng.get("max_amount")) if rng else None
        imgs = prod.get("images") or []
        desc = re.sub(r"<[^>]+>", " ", html.unescape(prod.get("short_description") or prod.get("description") or ""))
        events.append(VenueEvent(
            source="venue_beit_radical",
            source_id=f"radical-{pid}-{d.isoformat()}",
            title=c["title"],
            venue_name="Radical – HaMartef" if basement else cfg["label"],
            neighborhood=cfg["neighborhood"],
            category=category, subcategory=subcategory,
            event_date=d, start_time=c["time"], end_time=None,
            image_url=imgs[0]["src"] if imgs else None,
            ticket_url=c["url"], source_url=c["url"],
            price_min=pmin, price_max=pmax if pmax and pmax != pmin else None,
            description=re.sub(r"\s+", " ", desc).strip()[:600],
            tags=(["HaMartef"] if basement else []) + (["Sold Out"] if c["sold"] else []),
        ))
    log.info(f"Radical: {len(events)} events parsed "
             f"({sum(e.venue_name != cfg['label'] for e in events)} in HaMartef)")
    return events


# ── partiq.co brands (Audiophil) ─────────────────────────────────────────────

def _scrape_partiq(cfg, vid) -> list[VenueEvent]:
    import html, requests
    from zoneinfo import ZoneInfo
    s = requests.Session()
    s.headers.update({**_UA, "Origin": "https://partiq.co", "Referer": "https://partiq.co/"})
    api = "https://api.partiq.co/api/brands"
    try:
        bid = s.get(f"{api}/slug/{cfg['partiq_brand']}", timeout=20).json()["brand"]["id"]
    except Exception as e:
        log.warning(f"{cfg['label']}: partiq brand lookup failed: {e}")
        return []
    parties, page = [], 1
    while page <= 10:
        try:
            d = s.get(f"{api}/{bid}/parties/published", params={"page": page}, timeout=20).json()["data"]
        except Exception as e:
            log.warning(f"{cfg['label']}: partiq page {page}: {e}")
            break
        parties += d.get("parties") or []
        pg = d.get("pagination") or {}
        if not pg or page >= (pg.get("totalPages") or pg.get("total_pages") or 1):
            break
        page += 1

    tz, today, events = ZoneInfo("Asia/Jerusalem"), date.today(), []
    for p in parties:
        if not p.get("event_date"):
            continue
        start = datetime.fromisoformat(p["event_date"].replace("Z", "+00:00")).astimezone(tz)
        if start.date() < today:
            continue
        end = (datetime.fromisoformat(p["end_date"].replace("Z", "+00:00")).astimezone(tz).strftime("%H:%M")
               if p.get("end_date") else None)
        pr = p.get("ticket_price_range") or {}
        nums = sorted(int(float(v)) for v in (pr.values() if isinstance(pr, dict) else [])
                      if isinstance(v, (int, float, str)) and re.fullmatch(r"\d+(\.\d+)?", str(v)))
        url = f"https://partiq.co/e/{p.get('slug_id') or p['id']}"
        desc = re.sub(r"<[^>]+>", " ", html.unescape(p.get("description") or ""))
        events.append(VenueEvent(
            source=f"venue_{vid}", source_id=f"{vid}-{p['id']}",
            title=html.unescape(p.get("name") or "").strip(),
            venue_name=cfg["label"], neighborhood=cfg["neighborhood"],
            category=cfg["category"], subcategory=cfg["subcategory"],
            event_date=start.date(), start_time=start.strftime("%H:%M"), end_time=end,
            image_url=p.get("cover_image_url"), ticket_url=url, source_url=url,
            price_min=nums[0] if nums else None,
            price_max=nums[-1] if len(nums) > 1 else None,
            description=re.sub(r"\s+", " ", desc).strip()[:600],
            tags=["Party"],
        ))
    log.info(f"{cfg['label']}: {len(events)} events parsed")
    return events

# ── Ozen Bar scraper (static HTML) ──────────────────────────────────────────

_OZEN_CAT = {
    "הופעות":  ("music",    "live"),
    "סטנד-אפ": ("standup",  "standup"),
    "מסיבות":  ("music",    "dj-set"),
    "קולנוע":  ("cultural", "film"),
    "הרצאות":  ("cultural", "talk"),
    "תיאטרון": ("cultural", "theater"),
    "ג'אז":    ("music",    "jazz"),
}

def _scrape_ozen(cfg) -> list[VenueEvent]:
    import requests
    from bs4 import BeautifulSoup
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"}
    log.info("Ozen Bar: fetching listing...")
    try:
        r = requests.get(cfg["events_url"], headers=headers, timeout=20)
        r.raise_for_status()
    except Exception as e:
        log.warning(f"Ozen Bar fetch failed: {e}")
        return []

    soup = BeautifulSoup(r.text, "html.parser")
    items = soup.select(".event-item")
    log.info(f"Ozen Bar: {len(items)} event items found")
    events, seen = [], set()

    for item in items:
        a_el = item.find("a", href=True)
        href = a_el["href"] if a_el else cfg["url"]
        title_el = item.select_one("h3, h2, strong")
        if not title_el: continue
        title = title_el.get_text(strip=True)
        if not title: continue

        # Category
        cat_el = item.select_one(".categories, [class*='cat'], [class*='genre'], [class*='type']")
        cat_txt = cat_el.get_text(strip=True) if cat_el else ""
        category, subcategory = _OZEN_CAT.get(cat_txt, ("music", "live"))

        # Date: first td is "DD-MM-YYYY"
        tds = item.select("td")
        ev_date, start_time = None, None
        if tds:
            m_date = re.search(r"(\d{1,2})-(\d{2})-(\d{4})", tds[0].get_text())
            if m_date:
                try:
                    ev_date = date(int(m_date.group(3)), int(m_date.group(2)), int(m_date.group(1)))
                except ValueError:
                    pass
        if len(tds) > 1:
            m_time = re.search(r"(\d{1,2}:\d{2})", tds[1].get_text())
            if m_time: start_time = m_time.group(1)

        if not ev_date: continue
        if ev_date < date.today(): continue

        # Image from grid card (same events, parallel list)
        img_el = item.select_one("img")
        image_url = img_el.get("src") if img_el else None

        # Fetch detail page for price + ticket link
        price_min, price_max, ticket_url = None, None, href
        try:
            r2 = requests.get(href, headers=headers, timeout=12)
            soup2 = BeautifulSoup(r2.text, "html.parser")
            txt2 = soup2.get_text("\n")
            # Price: "מחיר: NN" or "NN ₪"
            prices = []
            for m in re.findall(r"מחיר[:\s]+(\d+)", txt2):
                n = int(m)
                if 10 <= n <= 1000: prices.append(n)
            for m in re.findall(r"(\d+)\s*[₪]", txt2):
                n = int(m)
                if 10 <= n <= 1000: prices.append(n)
            if prices:
                prices = sorted(set(prices))
                price_min, price_max = prices[0], (prices[-1] if len(prices) > 1 else None)
            # Ticket link (go-out.co or other)
            for a2 in soup2.find_all("a", href=True):
                if any(d in a2["href"] for d in ["go-out.co", "entrio", "eventbrite", "ticketmaster"]):
                    ticket_url = a2["href"]
                    break
        except Exception as e:
            log.debug(f"Ozen detail fetch error {href}: {e}")

        source_id = f"ozen-{ev_date.isoformat()}-{_slugify(title)}"
        if source_id in seen: continue
        seen.add(source_id)

        events.append(VenueEvent(
            source="venue_ozen",
            source_id=source_id,
            title=title,
            venue_name=cfg["label"],
            neighborhood=cfg["neighborhood"],
            category=category,
            subcategory=subcategory,
            event_date=ev_date,
            start_time=start_time,
            end_time=None,
            image_url=image_url,
            ticket_url=ticket_url,
            source_url=href,
            price_min=price_min,
            price_max=price_max,
            tags=[],
        ))
        time.sleep(0.5)

    log.info(f"Ozen Bar: {len(events)} events parsed")
    return events


# ── Teder.fm scraper (static HTML) ────────────────────────────────────────────

def _teder_when(lines):
    """The page header reads: date / time / room ("24.12.26", "22:00", "רפי").
    Anything before it is the radio player, whose clock says 00:00."""
    from venues import canonical_venue
    for i, line in enumerate(lines):
        m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})", line)
        if not m:
            continue
        try:
            d = date(int(m[3]) % 100 + 2000, int(m[2]), int(m[1]))
        except ValueError:
            continue
        rest = lines[i + 1:i + 3]
        start = rest[0] if rest and re.fullmatch(r"\d{1,2}:\d{2}", rest[0]) else None
        room = rest[1] if start and len(rest) > 1 else rest[0] if rest else ""
        v = canonical_venue(room, f"מועדון {room}") if len(room) < 40 else None
        return d, start, v["name"] if v else None
    return None, None, None


def _scrape_teder(cfg) -> list[VenueEvent]:
    import requests
    from bs4 import BeautifulSoup
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"}
    log.info("Teder.fm: fetching listing...")
    try:
        r = requests.get(cfg["events_url"], headers=headers, timeout=20)
        r.raise_for_status()
    except Exception as e:
        log.warning(f"Teder.fm fetch failed: {e}")
        return []

    soup = BeautifulSoup(r.text, "html.parser")
    # Find all /events/NNNN links and their enclosing blocks
    event_links = {}
    for a in soup.find_all("a", href=re.compile(r"/events/\d+")):
        eid = re.search(r"/events/(\d+)", a["href"]).group(1)
        if eid not in event_links:
            event_links[eid] = {"href": a["href"], "text": a.get_text(separator="|")}

    log.info(f"Teder.fm: {len(event_links)} event links found")
    events, today = [], date.today()

    for eid, info in event_links.items():
        # Fetch detail page (same data, cleaner format)
        try:
            r2 = requests.get(f"https://www.teder.fm/events/{eid}", headers=headers, timeout=12)
            soup2 = BeautifulSoup(r2.text, "html.parser")
            lines = [l.strip() for l in soup2.get_text("\n").splitlines() if l.strip()]
        except Exception as e:
            log.debug(f"Teder detail {eid} error: {e}")
            continue

        # Title: first heading or large text before date
        title = soup2.title.string.split("|")[0].strip() if soup2.title else ""
        title = re.sub(r"^\d+\.\d+\s*[•·]\s*!?", "", title).strip()  # strip "12.6 • "
        if not title: continue

        ev_date, start_time, venue = _teder_when(lines)
        description = next((l[:400] for l in lines if len(l) > 80), "")

        if not ev_date or ev_date < today: continue

        source_id = f"teder-{eid}"
        events.append(VenueEvent(
            source="venue_teder",
            source_id=source_id,
            title=title,
            venue_name=venue or cfg["label"],
            neighborhood=cfg["neighborhood"],
            category="music",
            subcategory="live",
            event_date=ev_date,
            start_time=start_time,
            end_time=None,
            image_url=None,
            ticket_url=f"https://www.teder.fm/events/{eid}",
            source_url=f"https://www.teder.fm/events/{eid}",
            description=description,
            tags=["Live Music"],
        ))
        time.sleep(0.4)

    log.info(f"Teder.fm: {len(events)} events parsed")
    return events


# ── The Events Calendar (WordPress) REST API — Gagarin ───────────────────────

def _scrape_tribe(cfg, vid) -> list[VenueEvent]:
    import html, requests
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"}
    events, url = [], cfg["events_url"]
    params = {"per_page": 50, "start_date": date.today().isoformat()}
    for _ in range(10):  # page cap
        try:
            r = requests.get(url, params=params, headers=headers, timeout=20)
            r.raise_for_status()
            j = r.json()
        except Exception as e:
            log.warning(f"{cfg['label']} API failed: {e}")
            break
        for e in j.get("events", []):
            title = html.unescape(e.get("title") or "")
            title = re.sub(r"^\s*\d{1,2}/\d{1,2}(?:/\d{2,4})?\s*[–-]\s*", "", title).strip()  # "03/12/26 – "
            start = e.get("start_date") or ""
            if not title or len(start) < 16:
                continue
            img = e.get("image")
            costs = [int(float(c)) for c in (e.get("cost_details") or {}).get("values") or []
                     if re.fullmatch(r"\d+(\.\d+)?", str(c))]
            desc = re.sub(r"<[^>]+>", " ", html.unescape(e.get("description") or ""))
            events.append(VenueEvent(
                source=f"venue_{vid}",
                source_id=f"{vid}-{e['id']}",
                title=title,
                venue_name=cfg["label"],
                neighborhood=cfg["neighborhood"],
                category=cfg["category"],
                subcategory=cfg["subcategory"],
                event_date=date.fromisoformat(start[:10]),
                start_time=start[11:16],
                end_time=(e.get("end_date") or "")[11:16] or None,
                image_url=img.get("url") if isinstance(img, dict) else None,
                ticket_url=e.get("website") or e.get("url"),
                source_url=e.get("url"),
                price_min=min(costs) if costs else None,
                price_max=max(costs) if len(costs) > 1 else None,
                description=re.sub(r"\s+", " ", desc).strip()[:600],
                tags=["Party"],
            ))
        url, params = j.get("next_rest_url"), None
        if not url:
            break
    log.info(f"{cfg['label']}: {len(events)} events parsed")
    return events


# ── Tmuna Theater scraper (Playwright) ────────────────────────────────────────
# New site is a legacy CMS: the homepage carousels list every upcoming show —
# title, date(s), time and price — right there, no detail page visit needed.
# CategoryID in each card's link tells us the section.

_TMUNA_CATS = {
    "102": ("music",    "live",    "Live Music"),  # מוסיקה
    "220": ("cultural", "theater", "Theater"),      # תיאטרון
    "221": ("cultural", "dance",   "Dance"),         # מחול
    "76":  ("cultural", "general", "Kids"),          # ילדים
}
_TMUNA_LINE_RE = re.compile(
    r"^(\d{1,2}(?:\+\d{1,2})*)/(\d{1,2})\s+.+?\s+(\d{1,2}):(\d{2})\s+(\d{1,3})(?:/(\d{1,3}))?\s*₪"
)

def _parse_tmuna_card(summary_text):
    """One card's summary can list several dates (e.g. '12+13/08 ... 20:00
    120 ₪'); yields (date, start_time, price_min, price_max) per date."""
    today = date.today()
    for line in summary_text.split("\n"):
        m = _TMUNA_LINE_RE.match(line.strip())
        if not m: continue
        days_str, month_str, hh, mm, p1, p2 = m.groups()
        month = int(month_str)
        start_time = f"{hh.zfill(2)}:{mm}"
        price_min, price_max = int(p1), (int(p2) if p2 else None)
        for day_str in days_str.split("+"):
            try:
                d = date(today.year, month, int(day_str))
            except ValueError:
                continue
            if d < today - timedelta(days=30):
                d = date(today.year + 1, month, int(day_str))
            yield d, start_time, price_min, price_max


def _scrape_tmuna(page, cfg) -> list[VenueEvent]:
    log.info("Tmuna: loading page...")
    try:
        page.goto(cfg["events_url"], timeout=25000, wait_until="domcontentloaded")
        time.sleep(2)
    except Exception as e:
        log.warning(f"Tmuna load error: {e}")
        return []

    from bs4 import BeautifulSoup
    soup = BeautifulSoup(page.content(), "html.parser")

    events = []
    for card in soup.select(".HpGalleryContainer"):
        a = card.select_one("h4 a")
        if not a: continue
        href = a.get("href", "")
        title = a.get_text(strip=True)
        summary = card.select_one(".HpGallerySummary")
        if not href or not title or not summary: continue

        cat_m = re.search(r"CategoryID=(\d+)", href)
        category, subcategory, tag = _TMUNA_CATS.get(cat_m.group(1) if cat_m else "", ("cultural", "general", "Cultural"))

        img = card.select_one("img")
        img_url = img.get("src") if img else None
        if img_url and not img_url.startswith("http"):
            img_url = cfg["url"].rstrip("/") + "/" + img_url.lstrip("/")

        full_url = cfg["url"].rstrip("/") + "/" + href.lstrip("/")

        for ev_date, start_time, price_min, price_max in _parse_tmuna_card(summary.get_text("\n", strip=True)):
            source_id = f"tmuna-{ev_date.isoformat()}-{_slugify(title)}"
            events.append(VenueEvent(
                source="venue_tmuna",
                source_id=source_id,
                title=title,
                venue_name=cfg["label"],
                neighborhood=cfg["neighborhood"],
                category=category,
                subcategory=subcategory,
                event_date=ev_date,
                start_time=start_time,
                end_time=None,
                image_url=img_url,
                ticket_url=full_url,
                source_url=full_url,
                price_min=price_min,
                price_max=price_max,
                tags=[tag],
            ))

    log.info(f"Tmuna: {len(events)} events parsed")
    return events


PW_SCRAPERS = {
    "barby":        _scrape_barby,
    "levontin7":    _scrape_levontin7,
    "tmuna":        _scrape_tmuna,
}

def scrape_playwright_venues(venue_ids) -> list[VenueEvent]:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        log.error("playwright not installed: pip install playwright && playwright install chromium")
        return []

    all_events = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=[
            "--disable-blink-features=AutomationControlled",
            "--no-sandbox",
        ])
        ctx = browser.new_context(
            user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
            locale="he-IL",
            ignore_https_errors=True,  # needed for Tmuna (expired cert)
        )
        for vid in venue_ids:
            if vid not in PW_SCRAPERS: continue
            cfg = VENUES[vid]
            page = ctx.new_page()
            try:
                events = PW_SCRAPERS[vid](page, cfg)
                all_events.extend(events)
            except Exception as e:
                log.error(f"{vid}: scrape error: {e}")
            finally:
                page.close()
        browser.close()
    return all_events

# ── DB upsert ────────────────────────────────────────────────────────────────

def upsert_venue_events(events: list[VenueEvent], conn):
    rows = [(
        e.source, e.source_id, e.title, e.description,
        e.category, e.subcategory,
        e.venue_name, e.neighborhood,
        str(e.event_date), e.start_time, e.end_time,
        e.price_min, e.price_max,
        e.image_url, e.ticket_url, e.source_url,
        e.tags,
        _derive_categories(e.category, e.subcategory),
    ) for e in events]

    with conn.cursor() as cur:
        execute_values(cur, """
            INSERT INTO events (
                source, source_id, title, description,
                category, subcategory,
                venue_name, neighborhood,
                event_date, start_time, end_time,
                price_min, price_max,
                image_url, ticket_url, source_url,
                tags, categories
            ) VALUES %s
            ON CONFLICT (source, source_id) DO UPDATE SET
                title        = EXCLUDED.title,
                venue_name   = EXCLUDED.venue_name,
                event_date   = EXCLUDED.event_date,
                start_time   = EXCLUDED.start_time,
                end_time     = EXCLUDED.end_time,
                price_min    = EXCLUDED.price_min,
                price_max    = EXCLUDED.price_max,
                image_url    = EXCLUDED.image_url,
                ticket_url   = EXCLUDED.ticket_url,
                tags         = EXCLUDED.tags,
                categories   = EXCLUDED.categories,
                updated_at   = NOW()
        """, rows)
    conn.commit()

# ── Main ─────────────────────────────────────────────────────────────────────

def scrape_all_venues(venue_filter=None) -> list[VenueEvent]:
    targets = [v for v in VENUES if venue_filter is None or v == venue_filter]
    all_events = []

    # Playwright venues
    pw_targets = [v for v in targets if VENUES[v]["strategy"] == "playwright"]
    if pw_targets:
        all_events.extend(scrape_playwright_venues(pw_targets))

    # HTML venues
    _HTML_SCRAPERS = {
        "hangar11": _scrape_hangar11,
        "ozen":     _scrape_ozen,
        "teder":    _scrape_teder,
        "gagarin":  lambda cfg: _scrape_tribe(cfg, "gagarin"),
        "hameretz2":    _scrape_hameretz2,
        "beit_radical": _scrape_beit_radical,
        "audiophil":    lambda cfg: _scrape_partiq(cfg, "audiophil"),
    }
    for vid in targets:
        if VENUES[vid]["strategy"] != "html": continue
        if vid in _HTML_SCRAPERS:
            all_events.extend(_HTML_SCRAPERS[vid](VENUES[vid]))

    return all_events


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--venue", choices=list(VENUES.keys()), default=None)
    parser.add_argument("--since", default="2026-06-12")
    args = parser.parse_args()

    since = date.fromisoformat(args.since)
    events = scrape_all_venues(venue_filter=args.venue)
    events = [e for e in events if e.event_date and e.event_date >= since]
    events.sort(key=lambda e: (e.event_date, e.start_time or ""))

    log.info(f"Total venue events: {len(events)}")
    for e in events:
        log.info(f"  {e.source:15} {e.event_date} {e.start_time or '?':5} | {e.title[:50]}")

    if args.dry_run:
        log.info("Dry run — not writing to DB")
        return

    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL not set")

    conn = psycopg2.connect(db_url)
    upsert_venue_events(events, conn)
    conn.close()
    log.info(f"Done — {len(events)} venue events upserted")


if __name__ == "__main__":
    main()
