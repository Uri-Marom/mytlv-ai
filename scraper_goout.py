"""
mytlv.ai — go-out.co scraper (Israel's main party / club ticketing platform).

go-out's own web app loads its listings from a public JSON endpoint:
    POST https://www.go-out.co/endOne/getEventsByTypeNew
    {"skip": N, "limit": 100, "Types": [...], "recivedDate": ISO, "location": "IL"}
(without "IL" the server geolocates the caller — US runners get US events)
It returns every upcoming public event (≈600 nationwide, ≈370 in Tel Aviv),
but only a street address. The event page's __NEXT_DATA__ carries the
producer's short venue label ("Hilton Bayz") and ticket prices, so we fetch it
once per event after deduplicating.

Promoters list the same night several times (one copy per promoter, plus
"Copy of …" leftovers), so events are collapsed on date + time + address +
normalised title before the detail fetch.

Usage:
  python scraper_goout.py            # print events (dry run)
"""
import re, json, time, logging
from datetime import date, datetime
from dataclasses import dataclass, field
from typing import Optional

import requests

from venues import canonical_venue

log = logging.getLogger(__name__)

API      = "https://www.go-out.co/endOne/getEventsByTypeNew"
EVENT    = "https://www.go-out.co/event/{}"
IMAGE    = "https://images.go-out.co/events/{}{}_coverImage.jpg"
HEADERS  = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Content-Type": "application/json",
    "Origin": "https://www.go-out.co",
    "Referer": "https://www.go-out.co/tickets/nightlife",
    "x-client-country": "IL",   # else results follow the caller's IP country
}

TLV_RE = re.compile(r"tel[\s-]?aviv|תל[\s-]?אביב|יפו|jaffa|yafo", re.I)

# Personal / private listings that aren't public nights out.
SKIP_RE = re.compile(r"b-?day|birthday|יום הולדת|יומולדת|private party|מסיבה פרטית|bar mitzva|חתונה", re.I)

MUSIC_TAGS = {
    "מיינסטרים": "Mainstream", "טכנו": "Techno", "טראנס": "Trance",
    "היפ הופ": "Hip Hop", "דיסקו": "Disco", "האוס": "House",
    "רגאטון": "Reggaeton", "לטיני": "Latin", "מזרחית": "Mizrahi",
}


@dataclass
class GoOutEvent:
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
    ticket_url:   str
    source_url:   str
    price_min:    Optional[int] = None
    price_max:    Optional[int] = None
    description:  str = ""
    tags:         list = field(default_factory=list)


def _session():
    s = requests.Session()
    s.headers.update(HEADERS)
    return s


def _list_all(sess, max_events=3000):
    out, skip = [], 0
    now = datetime.utcnow().isoformat(timespec="milliseconds") + "Z"
    while skip < max_events:
        r = sess.post(API, json={"skip": skip, "limit": 100,
                                 "Types": ["אירועים", "מועדוני לילה"],
                                 "recivedDate": now, "location": "IL"}, timeout=30)
        r.raise_for_status()
        batch = r.json().get("events") or []
        if not batch:
            break
        out += batch
        skip += len(batch)
    return out


def _clean_title(t):
    t = re.sub(r"^\s*copy of\s+", "", t or "", flags=re.I)
    t = re.sub(r"[^\w\s&'’:|•/+-]", "", t)          # drop emoji / decoration
    return re.sub(r"\s+", " ", t).strip(" -|•/")


def _dedup_key(e):
    t = _clean_title(e.get("Title")).lower()
    t = re.sub(r"\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b", "", t)  # "03.12"
    t = re.sub(r"[^\w]+", "", t)
    addr = (e.get("Adress") or "").split(",")[0].strip().lower()
    return (e.get("StartingDate", "")[:16], addr, t)


def _detail(sess, url_id):
    try:
        r = sess.get(EVENT.format(url_id), timeout=20)
        m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', r.text, re.S)
        if not m:
            return {}
        return json.loads(m.group(1))["props"]["pageProps"].get("event") or {}
    except Exception as e:
        log.debug(f"go-out detail {url_id}: {e}")
        return {}


def _prices(detail):
    # Since Dec 2026 the page carries one untitled ₪200 ticket for every event,
    # whatever it really costs. An unknown price beats a made-up one.
    tickets = detail.get("Tickets") or []
    if len(tickets) == 1 and not tickets[0].get("Title") and tickets[0].get("Price") == 200:
        return None, None
    ps = sorted({int(round(float(t["Price"]))) for t in detail.get("Tickets") or []
                 if t.get("Active", True) and t.get("Price") not in (None, "")})
    ps = [p for p in ps if p >= 0]
    if not ps:
        return None, None
    return ps[0], (ps[-1] if len(ps) > 1 else None)


_GENERIC_PLACE = re.compile(r"^(tel[\s-]?aviv(-yafo)?|תל[\s-]?אביב(-יפו)?|tel aviv district|israel|ישראל)$", re.I)


def _fallback_venue(short, addr):
    """Unregistered venue: the producer's label ("Quest, Shalma Road, …" →
    "Quest"), else the street address. None when it's only the city name."""
    for cand in (short, addr):
        first = (cand or "").split(",")[0].split(" - ")[0].strip()
        if first and not _GENERIC_PLACE.match(first):
            return first
    return None


def _strip_html(s):
    s = re.sub(r"<[^>]+>", " ", s or "").replace("&nbsp;", " ")
    return re.sub(r"\s+", " ", s).strip()


def scrape(sleep=0.25):
    sess = _session()
    raw = _list_all(sess)
    log.info(f"go-out: {len(raw)} listings nationwide")

    today = date.today().isoformat()
    tlv = [e for e in raw
           if TLV_RE.search((e.get("Adress") or "") + " " + (e.get("EnglishAddress") or ""))
           and (e.get("StartingDate") or "")[:10] >= today
           and not SKIP_RE.search(e.get("Title") or "")]

    uniq = {}
    for e in tlv:
        k = _dedup_key(e)
        # Prefer the original over "Copy of …" duplicates.
        if k not in uniq or uniq[k]["Title"].lower().startswith("copy of"):
            uniq[k] = e
    log.info(f"go-out: {len(tlv)} Tel Aviv listings → {len(uniq)} after dedup")

    events = []
    for e in uniq.values():
        d = _detail(sess, e["Url"])
        time.sleep(sleep)

        short = (d.get("Adress") or "").strip()
        addr  = e.get("EnglishAddress") or e.get("Adress") or ""
        v = canonical_venue(short, e.get("Title"), addr)
        if v:
            venue_name, hood = v["name"], v["hood"]
        else:
            venue_name, hood = _fallback_venue(short, addr), None

        start = e.get("StartingDate") or ""
        end   = e.get("EndingDate") or ""
        price_min, price_max = _prices(d)
        tags = sorted({MUSIC_TAGS[m] for m in (e.get("MusicType") or []) if m in MUSIC_TAGS})
        title = _clean_title(e["Title"]) or e["Title"].strip()

        events.append(GoOutEvent(
            source="goout",
            source_id=str(e["Url"]),
            title=title,
            venue_name=venue_name,
            neighborhood=hood,
            category="music",
            subcategory="dj-set",
            event_date=date.fromisoformat(start[:10]),
            start_time=start[11:16] or None,
            end_time=end[11:16] or None,
            image_url=IMAGE.format(e["_id"], e["CoverImageTimestamp"]) if e.get("CoverImageTimestamp") else None,
            ticket_url=EVENT.format(e["Url"]),
            source_url=EVENT.format(e["Url"]),
            price_min=price_min,
            price_max=price_max,
            description=_strip_html(d.get("Description"))[:600],
            tags=["Party"] + tags,
        ))

    log.info(f"go-out: {len(events)} events parsed")
    return events


if __name__ == "__main__":
    import collections
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    evs = scrape()
    for v, n in collections.Counter(e.venue_name for e in evs).most_common():
        print(f"{n:4} {v}")
