"""
mytlv.ai — Tickchak LIVE scraper (live.tickchak.co.il).

Tickchak LIVE aggregates shows from most Israeli ticketing systems (Smarticket,
Eventim, Kupat Tel Aviv, Eventer, go-out, venue box offices…) and server-renders
them into each page's __NEXT_DATA__ (`initialState.data.event.all`) with venue,
city, price range, image and the direct ticket link.

We read the Tel Aviv city pages plus a curated list of Tel Aviv venue pages
(each venue page carries that venue's own upcoming shows) and keep everything
whose venue city is Tel Aviv.

Usage:
  python scraper_tickchak.py          # print per-venue counts (dry run)
"""
import re, json, time, logging
from datetime import date, datetime, timezone
from dataclasses import dataclass, field
from typing import Optional
from zoneinfo import ZoneInfo

import requests

from venues import canonical_venue

log = logging.getLogger(__name__)

BASE = "https://live.tickchak.co.il"
TZ   = ZoneInfo("Asia/Jerusalem")
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
}

CITY_PAGES = ["tel-aviv", "tel-aviv/today", "tel-aviv/tomorrow",
              "tel-aviv/thisWeek", "tel-aviv/weekend"]

# Venue pages with upcoming Tel Aviv listings (checked Nov 2026). Venues we
# also scrape directly (Barby, Levontin 7, Hangar 11, Ozen) are included as a
# fallback — api/events.js dedups by date + canonical venue.
VENUE_PAGES = [
    "zappaclub", "shablul-jazz", "gray-tel-aviv", "duplex-club-tlv", "reading3",
    "mojo-studios", "tzavta-tel-aviv", "cappellatlv", "tel-aviv-port",
    "tel-aviv-menorah-hall", "the-tel-aviv-culture-hall", "2expo-tel-aviv-pavilion",
    "tel-aviv-opera-house", "comedy-bar-tel-aviv", "stand-up-factory-tel-aviv",
    "barby-tlv", "levontin7", "hangar-11-tel-aviv", "ozen-tlv",
    # Listed on Tickchak but quiet right now — cheap to keep polling.
    "haezor-club-tel%20Aviv", "gagarin-club-tlv", "sputnik-bar", "collabo_tlv",
    "teder-club", "yarkon-park-tel-aviv-ganey-yehoshua",
    "tel-aviv-amphitheater-ganei-yehoshua", "pavilion-1-expo-tel-aviv",
    "zappa-at-pavilion-1-expo-tel-aviv",
    # Found by reading all 1,187 venue pages on 25 Dec 2026 (87 more events).
    "american-zionist-house", "beit-hahayal", "eretz-israel",
    "the-performing-arts-center-tel-aviv", "beit-ariela", "chamber-theatre",
    "vBLZDvYjX", "museon-talaviv-leamnut", "tzavta-theater-tel-aviv-tzavta-2",
    "eretz-israel-museum-telaviv", "bar-giyora", "ozen-bar-tel-aviv-yafo",
    "nahum-gutman-museum-of-art", "musica", "mahsantwo", "gesher-taviv",
    "susan-dellal-center-telaviv", "smolarsh-auditorium-tel-aviv-university",
    "tel-aviv-cinematheque", "habait-theatre-tel-aviv",
    "london-ministore-ibn-gabirol-30-tel-aviv", "dohl-center-tel-aviv-yafo",
    "alpha-theater", "hashachar-theater", "ethnic-center-inbal", "vqLzRJoLr",
    "movileland-tel-aviv",
]

TLV_CITY = re.compile(r"תל[\s-]?אביב|יפו|tel[\s-]?aviv|jaffa", re.I)

# Tickchak's mainCategory → (category, subcategory, tag). None = skip.
MAIN_CAT = {
    0:  ("music",    "live",      "Live Music"),   # tributes / mixed concerts
    1:  ("music",    "live",      "Live Music"),
    2:  ("music",    "live",      "Live Music"),   # Israeli artists
    3:  ("music",    "dj-set",    "Party"),
    4:  ("cultural", "talk",      "Talk"),
    10: ("cultural", "theater",   "Theater"),
    13: ("music",    "jazz",      "Jazz"),
    14: ("dance",    "show",      "Dance"),
    20: ("cultural", "talk",      "Talk"),
    24: None,                                      # kids
    25: ("music",    "classical", "Classical"),
}


@dataclass
class TickchakEvent:
    source:       str
    source_id:    str
    title:        str
    venue_name:   Optional[str]
    neighborhood: Optional[str]
    category:     str
    subcategory:  str
    event_date:   date
    start_time:   Optional[str]
    end_time:     Optional[str]
    image_url:    Optional[str]
    ticket_url:   Optional[str]
    source_url:   str
    price_min:    Optional[int] = None
    price_max:    Optional[int] = None
    description:  str = ""
    tags:         list = field(default_factory=list)


def _page_events(sess, path):
    r = sess.get(f"{BASE}/{path}", timeout=30)
    r.raise_for_status()
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', r.text, re.S)
    if not m:
        return []
    st = json.loads(m.group(1))["props"]["pageProps"].get("initialState") or {}
    return list(((st.get("data") or {}).get("event") or {}).get("all", {}).values())


def _price(v):
    try:
        n = int(round(float(v)))
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def _is_standup(e):
    for a in e.get("artists") or []:
        for c in ((a.get("categories") or {}).get("all") or []):
            if c.get("friendlyUrl") == "standup":
                return True
    return False


def _strip_city(name):
    # "שוקן 27, תל אביב-יפו, ישראל" → "שוקן 27";  "מוזיאון תל אביב לאומנות" stays.
    return re.sub(r"\s*(?:[-,–]|\()\s*תל[\s-]?אביב.*$", "", name).strip() or name


def _to_event(e):
    venue = e.get("venue") or {}
    city = (venue.get("city") or {}).get("title") or ""
    if not TLV_CITY.search(city):
        return None
    if e.get("isPastEvent") or not e.get("date"):
        return None

    if _is_standup(e):
        cat = ("standup", "show", "Stand Up")
    else:
        cat = MAIN_CAT.get(e.get("mainCategory"), ("music", "live", "Live Music"))
    if cat is None:
        return None
    category, subcategory, tag = cat

    dt = datetime.fromtimestamp(int(e["date"]), tz=timezone.utc).astimezone(TZ)
    end = None
    if e.get("endDate"):
        end = datetime.fromtimestamp(int(e["endDate"]), tz=timezone.utc).astimezone(TZ).strftime("%H:%M")

    raw_venue = (venue.get("title") or "").strip()
    v = canonical_venue(raw_venue)
    venue_name = v["name"] if v else _strip_city(raw_venue)
    img = e.get("image")
    image_url = img.get("image") if isinstance(img, dict) else (img if isinstance(img, str) else None)

    pmin, pmax = _price(e.get("minPrice")), _price(e.get("maxPrice"))
    tags = [tag] + (["Sold Out"] if e.get("soldOut") else [])

    return TickchakEvent(
        source="tickchak",
        source_id=str(e.get("entityId") or e.get("id")),
        title=(e.get("title") or "").strip(),
        venue_name=venue_name or None,
        neighborhood=v["hood"] if v else None,
        category=category,
        subcategory=subcategory,
        event_date=dt.date(),
        start_time=dt.strftime("%H:%M"),
        end_time=end,
        image_url=image_url,
        ticket_url=e.get("link") or e.get("pageUrl"),
        source_url=BASE + (e.get("url") or ""),
        price_min=pmin,
        price_max=pmax if pmax and pmax != pmin else None,
        description=(e.get("description") or "")[:600],
        tags=tags,
    )


def scrape(sleep=0.4):
    sess = requests.Session()
    sess.headers.update(HEADERS)
    raw, failed = {}, 0
    for path in CITY_PAGES + VENUE_PAGES:
        try:
            for e in _page_events(sess, path):
                raw.setdefault(e.get("entityId") or e.get("id"), e)
        except Exception as ex:
            failed += 1
            log.warning(f"tickchak {path}: {ex}")
        time.sleep(sleep)
    if failed == len(CITY_PAGES) + len(VENUE_PAGES):
        raise RuntimeError("every Tickchak page failed")

    events = [ev for ev in (_to_event(e) for e in raw.values()) if ev and ev.title]
    log.info(f"tickchak: {len(raw)} listings → {len(events)} Tel Aviv events")
    return events


if __name__ == "__main__":
    import collections
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    evs = scrape()
    for v, n in collections.Counter(e.venue_name for e in evs).most_common():
        print(f"{n:4} {v}")
    print(collections.Counter(e.category + "/" + e.subcategory for e in evs))
