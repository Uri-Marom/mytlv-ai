"""
Secret Tel Aviv scraper
Strategy: the Events Manager table on /tickets (all its pages) and the sitemap name the
event pages; each page is read once, remembered in `sta_pages`, and listed on every day it is on.
"""
import json, os, re, time, logging
from datetime import datetime, date, timedelta
from typing import Optional
from dataclasses import asdict, dataclass, replace

import requests
from bs4 import BeautifulSoup

log = logging.getLogger(__name__)

BASE   = "https://www.secrettelaviv.com"
API    = f"{BASE}/wp-json/tribe/events/v1"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,*/*;q=0.9",
    "Accept-Language": "en-US,en;q=0.9",
}

CATEGORY_MAP = {
    "parties":            ("music",    "dj-set"),
    "live-music":         ("music",    "live"),
    "music-festivals":    ("music",    "festival"),
    "culture-highlights": ("cultural", "general"),
    "exhibitions":        ("cultural", "exhibition"),
    "meetups":            ("cultural", "meetup"),
    "shopping":           ("market",   "crafts"),
    "food-events":        ("market",   "food"),
    "pride":              ("cultural", "pride"),
}

TICKET_DOMAINS = ["entrio.co.il","eventbrite.com","ticketmaster.co.il","tickets.co.il"]

@dataclass
class Event:
    source_id:    str
    title:        str
    description:  str
    category:     str
    subcategory:  str
    sta_category: str
    event_date:   Optional[date]
    start_time:   Optional[str]
    end_time:     Optional[str]
    venue_name:   Optional[str]
    venue_address:Optional[str]
    image_url:    Optional[str]
    ticket_url:   Optional[str]
    source_url:   str
    price_min:    Optional[int] = None
    price_max:    Optional[int] = None


from proxy_util import requests_proxies, playwright_proxy

session = requests.Session()
session.headers.update(HEADERS)
if requests_proxies():
    session.proxies = requests_proxies()

def _get(url, params=None, retries=3):
    for i in range(retries):
        try:
            r = session.get(url, params=params, timeout=15)
            r.raise_for_status()
            time.sleep(1.2)
            return r
        except requests.exceptions.ProxyError as e:
            # A broken SCRAPER_PROXY (e.g. 407 auth) shouldn't sink the whole
            # source — drop it and go direct for the rest of the run.
            if session.proxies:
                log.warning(f"  proxy failed ({e.__class__.__name__}) — retrying without SCRAPER_PROXY")
                session.proxies = {}
                continue
            log.warning(f"  attempt {i+1}: {e}")
        except Exception as e:
            log.warning(f"  attempt {i+1}: {e}")
            time.sleep(2 * (i+1))
    return None

def _parse_dt(s):
    if not s: return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try: return datetime.strptime(s[:19], fmt)
        except: pass
    return None

def _og(soup, prop):
    t = soup.find("meta", property=prop)
    return t["content"].strip() if t and t.get("content") else None

EXTERNAL_EVENT_DOMAINS = ["livenation.co.il","ticketmaster.co.il","eventim.co.il","leaan.co.il"]

def _ticket_url(soup):
    for a in soup.find_all("a", href=True):
        if any(d in a["href"] for d in TICKET_DOMAINS):
            return a["href"]
    return None

def _extract_prices_from_text(text: str):
    """Extract price_min, price_max from page text. Returns (None, None) if not found."""
    all_prices = []

    def _add(n):
        if 10 <= n <= 2000:
            all_prices.append(n)

    # Match NN/MM₪ or NN₪/MM₪ slash-range patterns (e.g. "36/50₪")
    for lo, hi in re.findall(r"(\d+)\s*/\s*(\d+)\s*[₪]", text):
        _add(int(lo)); _add(int(hi))
    for lo, hi in re.findall(r"[₪]\s*(\d+)\s*/\s*(\d+)", text):
        _add(int(lo)); _add(int(hi))
    # "Tickets: 36 presale/50 at the door": a number right after the word. Not a date, an hour, an age or a count.
    for m in re.finditer(r"(?:\btickets?|\bprice|\badmission|\bentry|\bdonation|מחיר|כרטיס(?:ים)?|כניסה)\b[^\d\n]{0,14}(\d{2,4})(?![\d+.:/]|\s*(?:%|am\b|pm\b|seats|people|minutes|[A-Z][a-z]{2,} ))", text, re.I):
        _add(int(m[1]))

    # Match plain ₪NN or NN₪ patterns
    for m in re.findall(r"(\d+(?:\.\d+)?)\s*[₪]", text):
        _add(int(float(m)))
    for m in re.findall(r"[₪]\s*(\d+(?:\.\d+)?)", text):
        _add(int(float(m)))
    # Match "ILS NN" or "NN ILS"
    for m in re.findall(r"(\d+)\s*ILS\b", text, re.I):
        _add(int(float(m)))
    for m in re.findall(r"\bILS\s*(\d+)", text, re.I):
        _add(int(float(m)))

    all_prices = sorted(set(all_prices))
    if not all_prices:
        return None, None
    return all_prices[0], (all_prices[-1] if len(all_prices) > 1 else None)

_SKIP_PRICE_DOMAINS = {"facebook.com", "instagram.com", "youtube.com", "t.me", "twitter.com"}

def _fetch_external_price(url: str):
    """Follow an external ticket URL (e.g. LiveNation) and try to extract price."""
    if any(d in url for d in _SKIP_PRICE_DOMAINS):
        return None, None
    try:
        r = _get(url)
        if not r: return None, None
        text = BeautifulSoup(r.text, "html.parser").get_text(" ")
        return _extract_prices_from_text(text)
    except Exception:
        return None, None

def _prices_from_soup(soup, follow=True) -> tuple:
    """Extract prices from an STA detail page soup. Follows 'Original Event' external links."""
    # Try direct text extraction first
    text = soup.get_text(" ")
    pmin, pmax = _extract_prices_from_text(text)
    if pmin is not None:
        return pmin, pmax
    if not follow:
        return None, None
    # Follow "Original Event" or external domain links
    for a in soup.find_all("a", href=True):
        href = a["href"]
        text_lower = (a.get_text(strip=True) or "").lower()
        is_original = "original event" in text_lower or "לאירוע המקורי" in text_lower
        is_external = any(d in href for d in EXTERNAL_EVENT_DOMAINS + TICKET_DOMAINS)
        if (is_original or is_external) and href.startswith("http") and not any(d in href for d in _SKIP_PRICE_DOMAINS):
            pmin, pmax = _fetch_external_price(href)
            if pmin is not None:
                return pmin, pmax
    return None, None

def _venue_from_html(soup):
    v = soup.find(class_=re.compile(r"tribe-venue"))
    if v:
        lines = [l.strip() for l in v.get_text("\n").splitlines() if l.strip()]
        return (lines[0] if lines else None), (", ".join(lines[1:]) or None)
    h1 = soup.find("h1")
    if h1:
        m = re.search(r"@\s+(.+)$", h1.get_text(strip=True))
        if m: return m.group(1).strip(), None
    return None, None

def _dates_from_html(soup):
    times = [t for t in soup.find_all("time") if t.get("datetime")]
    parsed = []
    for t in times:
        dt = _parse_dt(t["datetime"].replace("Z",""))
        if dt: parsed.append(dt)
    if parsed: return parsed[0], (parsed[1] if len(parsed)>1 else None)

    txt = soup.get_text(" ")
    m = re.search(r"(\d{1,2}/\d{2}/\d{4})\s+[*_]?(\d{1,2}:\d{2}\s*[ap]m)", txt, re.I)
    if m:
        try:
            dt = datetime.strptime(f"{m.group(1)} {m.group(2).strip()}", "%d/%m/%Y %I:%M %p")
            return dt, None
        except: pass
    return None, None

# ── API path ────────────────────────────────────────────────────────────────

def _fetch_api(sta_cat, our_cat):
    cat, sub = our_cat
    events, page = [], 1
    today = date.today().isoformat()
    while True:
        r = _get(f"{API}/events", {"per_page":50,"page":page,"start_date":today,"categories":sta_cat})
        if not r: break
        try: data = r.json()
        except: break
        raw = data.get("events",[])
        if not raw: break
        for ev in raw:
            slug = ev.get("slug", str(ev.get("id","")))
            venue = ev.get("venue",{})
            sdt = _parse_dt(ev.get("start_date",""))
            edt = _parse_dt(ev.get("end_date",""))
            ticket = ev.get("website") or None
            desc_soup = BeautifulSoup(ev.get("description",""), "html.parser")
            if not ticket:
                ticket = _ticket_url(desc_soup)
            # Try to extract price from description HTML first
            pmin, pmax = _prices_from_soup(desc_soup)
            # If no price in description, fetch the detail page
            if pmin is None:
                detail_url = ev.get("url", f"{BASE}/tickets/{slug}")
                detail_r = _get(detail_url)
                if detail_r:
                    detail_soup = BeautifulSoup(detail_r.text, "html.parser")
                    pmin, pmax = _prices_from_soup(detail_soup)
                    if not ticket:
                        ticket = _ticket_url(detail_soup)
            events.append(Event(
                source_id    = str(ev.get("id", slug)),
                title        = ev.get("title","").strip(),
                description  = desc_soup.get_text(" ",strip=True)[:400],
                category     = cat, subcategory=sub, sta_category=sta_cat,
                event_date   = sdt.date() if sdt else None,
                start_time   = sdt.strftime("%H:%M") if sdt else None,
                end_time     = edt.strftime("%H:%M") if edt else None,
                venue_name   = venue.get("venue"),
                venue_address= ", ".join(filter(None,[venue.get("address"),venue.get("city")])) or None,
                image_url    = (ev.get("image") or {}).get("url"),
                ticket_url   = ticket,
                source_url   = ev.get("url", f"{BASE}/tickets/{slug}"),
                price_min    = pmin,
                price_max    = pmax,
            ))
        if page >= data.get("total_pages",1): break
        page += 1
    return events

# ── Playwright path (STA pages are JS-rendered, requests gets no event data) ─

def _fetch_playwright(sta_cat, our_cat):
    """Scrape a STA category using Playwright to handle JS rendering."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        log.warning("playwright not installed; skipping Playwright path for STA")
        return []

    cat, sub = our_cat
    events, seen = [], set()
    today_str = date.today().isoformat()

    with sync_playwright() as p:
        launch_kwargs = {"headless": True, "args": ["--no-sandbox"]}
        if playwright_proxy():
            launch_kwargs["proxy"] = playwright_proxy()
        browser = p.chromium.launch(**launch_kwargs)
        ctx = browser.new_context(
            user_agent=HEADERS["User-Agent"],
            locale="en-US",
        )
        page = ctx.new_page()
        detail = ctx.new_page()

        try:
            cat_url = f"{BASE}/tickets/categories/{sta_cat}"
            log.info(f"  Playwright: loading {cat_url}")
            page.goto(cat_url, timeout=25000, wait_until="domcontentloaded")
            page.wait_for_timeout(3000)

            # Collect event links from rendered DOM
            links = page.eval_on_selector_all(
                f"a[href*='/tickets/']",
                """els => [...new Set(els
                    .map(e => e.href)
                    .filter(h => /secrettelaviv\.com\/tickets\/[^/]+\/?$/.test(h) && !h.includes('/categories/'))
                )]"""
            )
            log.info(f"  Playwright: {len(links)} links for {sta_cat}")

            for url in links:
                slug = url.rstrip("/").rsplit("/", 1)[-1]
                if slug in seen: continue
                seen.add(slug)

                try:
                    detail.goto(url, timeout=20000, wait_until="domcontentloaded")
                    detail.wait_for_timeout(2000)

                    # Extract via page evaluate (works on JS-rendered content)
                    data = detail.evaluate("""() => {
                        const getText = sel => (document.querySelector(sel) || {}).innerText || '';
                        const getMeta = prop => {
                            const m = document.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`);
                            return m ? m.content : '';
                        };
                        // Dates from <time> or tribe-events elements
                        const times = [...document.querySelectorAll('time[datetime], .tribe-events-start-datetime, .tribe-event-date-start, abbr.tribe-events-abbr')];
                        const datetimes = times.map(t => t.getAttribute('datetime') || t.getAttribute('title') || t.innerText).filter(Boolean);
                        // Venue
                        const venueEl = document.querySelector('.tribe-venue, [class*="venue"]');
                        const venueLines = venueEl ? venueEl.innerText.trim().split('\\n').filter(Boolean) : [];
                        return {
                            title: getMeta('og:title'),
                            description: getMeta('og:description'),
                            image: getMeta('og:image'),
                            datetimes,
                            venueName: venueLines[0] || '',
                            bodyText: document.body.innerText,
                        };
                    }""")

                    title = re.sub(r"\s*\|\s*Secret Tel Aviv.*$", "", data.get("title","")).strip()
                    if not title: continue

                    # Parse date/time from datetimes list or body text
                    sdt = edt = None
                    for dt_str in data.get("datetimes", []):
                        dt = _parse_dt(dt_str.replace("Z",""))
                        if dt:
                            if not sdt: sdt = dt
                            elif not edt: edt = dt

                    # Fallback: search body text for ISO date
                    if not sdt:
                        body = data.get("bodyText", "")
                        for m in re.finditer(r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})", body):
                            dt = _parse_dt(m.group(1))
                            if dt:
                                if not sdt: sdt = dt
                                elif not edt: edt = dt

                    if not sdt or sdt.date().isoformat() < today_str: continue

                    # Price from body text
                    body = data.get("bodyText","")
                    soup_body = BeautifulSoup(detail.content(), "html.parser")
                    pmin, pmax = _prices_from_soup(soup_body)

                    # Ticket URL
                    ticket = detail.evaluate("""() => {
                        const domains = ['entrio.co.il','eventbrite.com','ticketmaster.co.il','tickets.co.il'];
                        for (const a of document.querySelectorAll('a[href]')) {
                            if (domains.some(d => a.href.includes(d))) return a.href;
                        }
                        return null;
                    }""")

                    venue_name = data.get("venueName") or None
                    events.append(Event(
                        source_id=slug, title=title,
                        description=data.get("description","")[:400],
                        category=cat, subcategory=sub, sta_category=sta_cat,
                        event_date=sdt.date(),
                        start_time=sdt.strftime("%H:%M"),
                        end_time=edt.strftime("%H:%M") if edt else None,
                        venue_name=venue_name, venue_address=None,
                        image_url=data.get("image"),
                        ticket_url=ticket,
                        source_url=url,
                        price_min=pmin,
                        price_max=pmax,
                    ))
                    time.sleep(0.5)
                except Exception as e:
                    log.debug(f"  STA detail {url}: {e}")
        finally:
            detail.close()
            page.close()
            browser.close()

    log.info(f"  Playwright path: {len(events)} events for {sta_cat}")
    return events

# ── Listing-table scraper (primary path) ────────────────────────────────────

# Keyword → (category, subcategory) inference from title
_MUSIC_KW    = re.compile(r"\blive\b|concert|band|להקה|הופעה|מופע", re.I)
_DJ_KW       = re.compile(r"\bparty\b|dj\b|rave|techno|trance|house|electronic|מסיבה", re.I)
_STANDUP_KW  = re.compile(r"stand.?up|סטנד.?אפ|comedy|קומדי", re.I)
_FILM_KW     = re.compile(r"\bfilm\b|cinema|screening|הקרנה", re.I)
_MARKET_KW   = re.compile(r"market|fair|שוק|יריד", re.I)
_FOOD_KW     = re.compile(r"food|dinner|tasting|wine|אוכל|טעימות|יין", re.I)
_CULTURAL_KW = re.compile(r"tour|exhibit|lecture|talk|book|reading|workshop|סיור|תערוכה|הרצאה", re.I)

def _infer_sta_cat(title, desc=""):
    combined = f"{title} {desc}"
    if _STANDUP_KW.search(combined):   return "standup",  "standup"
    if _FILM_KW.search(combined):      return "cultural", "film"
    if _FOOD_KW.search(combined):      return "market",   "food"
    if _MARKET_KW.search(combined):    return "market",   "crafts"
    if _CULTURAL_KW.search(combined):  return "cultural", "general"
    if _DJ_KW.search(combined):        return "music",    "dj-set"
    if _MUSIC_KW.search(combined):     return "music",    "live"
    return "cultural", "general"

# The kinds STA itself gives a page (classes "event-categories-…" on its article), most telling first.
_OWN = [(r"stand-?up|comedy", ("standup", "standup")), (r"sc?r?eening|film|cinema|movie", ("cultural", "film")), (r"exhibition", ("cultural", "exhibition")),
        (r"theat", ("cultural", "theater")), (r"dance", ("cultural", "dance")), (r"live-music|concert|music-festival", ("music", "live")),
        (r"part(?:y|ies)", ("music", "dj-set")), (r"food|wine|culinary", ("market", "food")), (r"shopping|market|fair", ("market", "crafts"))]
_TALK = re.compile(r"\blecture|\btalk\b|meditation|panel|book launch|\bquiz\b|trivia|language exchange", re.I)

def _own_cats(soup):
    m = re.search(r"\bpostid-(\d+)", " ".join(soup.body.get("class", [])) if soup.body else "")
    art = soup.find(class_=f"post-{m[1]}") if m else None
    return sorted({c[len("event-categories-"):] for c in (art.get("class", []) if art else []) if c.startswith("event-categories-")})

def _kind_of(cats, title, desc=""):
    """STA's own kinds first; words in the title when they say nothing or too much."""
    if _TALK.search(title):
        return "cultural", "general"
    own, words = " ".join(cats), _infer_sta_cat(title)
    if words[1] in ("standup", "film") or (words == ("market", "crafts")):
        return words
    for pattern, kind in _OWN:
        if re.search(pattern, own):
            return ("music", "dj-set") if kind[1] == "live" and "part" in own and words[1] == "dj-set" else kind
    return words if words != ("cultural", "general") else _infer_sta_cat(title, desc)

def _parse_sta_time(time_str):
    """Convert '6:00 pm' → '18:00'"""
    m = re.search(r"(\d{1,2}):(\d{2})\s*(am|pm)", time_str, re.I)
    if not m: return None
    hh, mm, ampm = int(m.group(1)), int(m.group(2)), m.group(3).lower()
    if ampm == "pm" and hh != 12: hh += 12
    if ampm == "am" and hh == 12: hh = 0
    return f"{hh:02d}:{mm:02d}"

MAX_LIST = 15          # pages of 50; there were 8 on 26 Dec 2026


def _listing():
    """Every page of the /tickets table → {slug: (address, date)}. Until 26 Dec 2026 only the first page was read."""
    out = {}
    for n in range(1, MAX_LIST + 1):
        r = _get(f"{BASE}/tickets" + (f"?pno={n}" if n > 1 else ""))
        table = BeautifulSoup(r.text, "html.parser").find("table", class_="events-table") if r else None
        before = len(out)
        for row in table.find_all("tr")[1:] if table else []:
            tds = row.find_all("td")
            link = tds[2].find("a", href=True) if len(tds) > 2 else None
            m = re.search(r"(\d{1,2})/(\d{2})/(\d{4})", tds[1].get_text(" ")) if link else None
            if m:
                slug = link["href"].rstrip("/").rsplit("/", 1)[-1]
                day = f"{m[3]}-{m[2]}-{int(m[1]):02d}"
                if day < (date.today() - timedelta(150)).isoformat():       # the same wrong year, see _sta_date
                    day = f"{int(m[3]) + 1}{day[4:]}"
                out.setdefault(slug, (link["href"], day))
        if len(out) == before:
            break
    log.info(f"STA table: {len(out)} events")
    return out

# ── Event pages ─────────────────────────────────────────────────────────────
# STA republishes venues' Instagram posts as /tickets/ pages: pop-ups, fairs, film
# nights, DJs in cafés. Many never reach the /tickets table, but its page index
# (sitemap.xml) lists every page with the day it last changed. Each page is read
# once and kept in `sta_pages`; again only when it changes.

_STA_DATE = re.compile(r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})")
_STA_TIME = re.compile(r"(\d{1,2}:\d{2}\s*[ap]m)(?:\s*-\s*(\d{1,2}:\d{2}\s*[ap]m))?", re.I)


def _sta_date(m, today=None):
    """STA prints every day with this year's number: "Wed 31 December 2026" was in 2025, and in December
    "Fri 1 January 2026" is next week. The weekday tells which year is meant; one that fits neither is an old page."""
    try:
        d = datetime.strptime(" ".join(m.groups()[1:]), "%d %B %Y").date() if m else None
        if d and f"{d:%a}" != m[1]:
            d = d.replace(year=d.year + 1)
            d = d if f"{d:%a}" == m[1] and (d - (today or date.today())).days < 200 else None
    except ValueError:
        return None
    return d


def _nights(first, last, start, end, most=14):
    """Every day an event is on. "Thu 31 - Fri 1, 10 pm - 6 am" is one night, not two. A run of months has its first day only."""
    n = (last - first).days if last else 0
    if n > 0 and start and end and end < start:
        n -= 1
    return [first + timedelta(i) for i in range(n + 1)] if 0 <= n < most else [first]


KIDS = re.compile(r"\bkids?\b|\bchildren|\btoddler|\bbab(?:y|ies)\b|story ?time|puppet|for families|family (?:show|day|fun)", re.I)
SKIP = re.compile(r"shabbat (?:dinner|lunch)|synagogue|kabbalat|\byoga\b|pilates|breathwork|bootcamp|hebrew (?:class|course|lesson)|ulpan|\bwebinar", re.I)
AWAY = re.compile(r"haifa|jerusalem|herzl?iy?ya|ra.?anana|netanya|ramat gan|givatayim|petah|petach|rishon|holon|bat yam|be.?er sheva|eilat|caesarea|"
                  r"glilot|national park|kibbutz (?!galuyot)|modi.?in|ashdod|rehovot|kfar (?:saba|blum|hanokdim)|mitzpe gvulot|around israel|hod hasharon|\bgalilee?\b|golan|dead sea|yehud|binyamina|zichron", re.I)


class Busy(Exception):
    """STA asks for fewer requests."""


def _detail_event(url):
    """An STA page → (event, last day), or None: no date, last year's page, or an address that leaves STA."""
    r = session.get(url, timeout=20)
    if r.status_code == 429:
        raise Busy(r.headers.get("retry-after"))
    if r.status_code in (404, 410):
        return None
    r.raise_for_status()
    if BASE not in r.url:
        return None
    soup = BeautifulSoup(r.text, "html.parser")
    txt = soup.get_text("\n")
    m = _STA_DATE.search(txt)
    ev_date = _sta_date(m)
    if not ev_date:
        return None
    until = _STA_DATE.search(txt, m.end(), m.end() + 45)       # "Fri 25 December 2026 - Sat 26 December 2026 | 10:00 am"
    last = _sta_date(until) if until and re.fullmatch(r"\s*[-–]\s*", txt[m.end():until.start()]) else None
    m = until if last else m
    tm = _STA_TIME.search(txt, m.end(), m.end() + 80)
    start_time = _parse_sta_time(tm.group(1)) if tm else None
    end_time = _parse_sta_time(tm.group(2)) if tm and tm.group(2) else None

    title = _og(soup, "og:title") or (soup.h1.get_text(strip=True) if soup.h1 else "")
    title = re.sub(r"\s*[|–-]\s*Secret Tel Aviv.*$", "", title)
    venue_name, venue_address = _venue_from_html(soup)
    m_at = re.search(r"\s@\s+(.+)$", title)
    if m_at:
        venue_name = venue_name or m_at.group(1).strip()
        title = title[:m_at.start()].strip()
    if not venue_name:
        loc = re.search(r"Location:\s*\n\s*([^\n]+)", txt)
        venue_name = loc.group(1).strip() if loc else None

    description = (_og(soup, "og:description") or "")[:400]
    original = soup.find("a", string=re.compile("Original Event", re.I))
    pmin, pmax = _prices_from_soup(soup, follow=False)      # shops are read elsewhere; following links stalled the run
    return Event(
        source_id=url.rstrip("/").rsplit("/", 1)[-1], title=title, description=description,
        category="", subcategory="", sta_category=" ".join(_own_cats(soup)),
        event_date=ev_date, start_time=start_time, end_time=end_time,
        venue_name=venue_name, venue_address=venue_address,
        image_url=_og(soup, "og:image"),
        ticket_url=_ticket_url(soup) or (original.get("href") if original else None),
        source_url=url, price_min=pmin, price_max=pmax,
    ), last


def _index(days):
    """Pages added or changed in the last `days`, from the sitemap → {slug: (address, when it changed)}."""
    index = _get(f"{BASE}/sitemap.xml")
    parts = re.findall(r"<loc>([^<]+/event-sitemap(\d*)\.xml)</loc>", index.text) if index else []
    since, out = (date.today() - timedelta(days)).isoformat(), {}
    for url, _ in sorted(parts, key=lambda p: int(p[1] or 1))[-3:]:          # 1,000 pages each, oldest first
        r = _get(url)
        for loc, mod in re.findall(r"<loc>([^<]+)</loc>\s*<lastmod>([^<]+)", r.text if r else ""):
            if mod >= since and "/tickets/" in loc:
                out[loc.rstrip("/").rsplit("/", 1)[-1]] = (loc, mod)
    return out


def _known(conn):
    with conn.cursor() as cur:
        cur.execute("CREATE TABLE IF NOT EXISTS sta_pages (slug TEXT PRIMARY KEY, version TEXT NOT NULL, event JSONB, read_at TIMESTAMPTZ NOT NULL DEFAULT NOW())")
        cur.execute("SELECT slug, version, event FROM sta_pages")
        rows = cur.fetchall()
    conn.commit()
    return {s: (v, e) for s, v, e in rows}


def _save(conn, rows):
    with conn.cursor() as cur:
        cur.executemany("""INSERT INTO sta_pages (slug, version, event) VALUES (%s, %s, %s)
                           ON CONFLICT (slug) DO UPDATE SET version = EXCLUDED.version, event = EXCLUDED.event, read_at = NOW()""",
                        [(s, v, json.dumps(e, ensure_ascii=False) if e else None) for s, v, e in rows])
    conn.commit()


def _read(job):
    slug, url, version = job
    try:
        got = _detail_event(url)
    except Busy:
        raise
    except Exception as e:
        log.warning(f"STA {slug}: {e}")
        return None
    if not got:
        return slug, version, None
    ev, last = got
    return slug, version, {**asdict(ev), "event_date": ev.event_date.isoformat(), "last": last.isoformat() if last else None}


def _expand(d, today=None):
    """A stored page → one Event for each day still ahead. The first day keeps the plain id, so old likes still fit."""
    today = today or date.today()
    ev = Event(**{k: v for k, v in d.items() if k != "last"})
    first, last = date.fromisoformat(d["event_date"]), date.fromisoformat(d["last"]) if d.get("last") else None
    cats = ev.sta_category.split()
    ev.category, ev.subcategory = _kind_of(cats, ev.title, ev.description)       # decided here, so a better rule needs no new reading
    if ev.price_min is None and "free-events" in cats:
        ev.price_min = 0
    if set(cats) & {"workshop", "family-fun", "outside-of-tel-aviv", "sport"} or ("religious" in cats and "live-music" not in cats):
        return []
    if any(x.search(f"{ev.title} {ev.source_id.replace('-', ' ')}") for x in (KIDS, SKIP)) or AWAY.search(ev.venue_name or ""):      # the venue only: "Liam Golan", "HaYehudim"
        return []
    return [replace(ev, event_date=day, source_id=ev.source_id if day == first else f"{ev.source_id}-{day}")
            for day in _nights(first, last, ev.start_time, ev.end_time) if day >= today]


def scrape_pages(days=35, most=90):
    """Everything STA has ahead. At most `most` pages are read in one run (the table's first, then the newest); the rest wait."""
    listed, index = _listing(), _index(days)
    if not listed and not index:
        raise RuntimeError("STA: neither the table nor the sitemap could be read")
    try:
        from refresh_all import with_db
        known = with_db(_known)
    except Exception as e:                       # no database here (--out)
        log.warning(f"STA: no page memory ({type(e).__name__})")
        with_db = None
        known = {}
    version = lambda s: f"{index[s][1] if s in index else ''}|{listed[s][1] if s in listed else ''}"
    order = sorted(listed, key=lambda s: listed[s][1]) + sorted(set(index) - set(listed), key=lambda s: index[s][1], reverse=True)
    todo = [(s, (listed.get(s) or index[s])[0], version(s)) for s in order if s not in known or known[s][0] != version(s)]
    new, unsaved, busy = [], [], 0
    for job in todo[:most]:                      # one at a time and slowly: three at once got "too many requests"
        try:
            got = _read(job)
        except Busy as e:
            busy += 1
            if busy > 3:
                log.warning("STA: asked to slow down, the rest waits for the next run")
                break
            time.sleep(min(int(e.args[0]) if str(e.args[0]).isdigit() else 20 * busy, 60))
            continue
        busy = 0
        if got:
            new.append(got), unsaved.append(got)
        if with_db and len(unsaved) >= 20:       # saved as it goes
            with_db(_save, unsaved)
            unsaved = []
        time.sleep(1.5)
    if with_db and unsaved:
        with_db(_save, unsaved)
    known.update({s: (v, e) for s, v, e in new})
    out = [ev for s in order if known.get(s) and known[s][1] for ev in _expand(known[s][1])]
    log.info(f"STA: {len(order)} pages, {len(new)} read now, {len(todo) - len(new)} waiting, {len(out)} events ahead")
    return out


# ── Public entry point ──────────────────────────────────────────────────────

def scrape(use_api=True):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    # Try API first (fast, structured); fall back to the event pages
    if use_api:
        probe = _get(f"{API}/events", {"per_page":1})
        use_api = probe is not None
    log.info(f"STA API available: {use_api}")

    if use_api:
        all_events, seen = [], set()
        for sta_cat, our_cat in CATEGORY_MAP.items():
            log.info(f"Category: {sta_cat}")
            evs = _fetch_api(sta_cat, our_cat)
            for ev in evs:
                if ev.source_id not in seen:
                    seen.add(ev.source_id)
                    all_events.append(ev)
            log.info(f"  -> {len(evs)} events ({len(all_events)} total)")
        return all_events
    return scrape_pages()

if __name__ == "__main__":
    evs = scrape()
    print(f"\nTotal: {len(evs)}")
    for e in evs[:10]:
        print(f"  {e.event_date} {e.start_time} | {e.title[:50]:<50} | {e.venue_name}")
