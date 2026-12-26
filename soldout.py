"""What has sold out? Asks each ticket shop after every refresh.

Most listings never say it, so we read the shop's own public record of the show:
  Pres.Global (Cameri, Habima, Beit Lessin, Opera, Cinematheque): "soldout"
  Eventer: tickets left, and each ticket type's availability
  go-out, Luma, HaMeretz 2: the availability in the page's data for search engines
The answer is kept in events.sold_out, which scrapers never write, so it does not
flicker during a refresh. A shop that does not answer leaves the last answer alone.
The seat maps of Pres.Global are behind a bot check: do not read them. A show with
only a few odd seats left is therefore still "on sale" here, as it is in the shop.

    python3 soldout.py --dry-run
"""
import json, logging, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger("soldout")
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36"}
PRES = re.compile(r"https://([\w.-]+)/(?:order|eWeb/event)/(\d+)")
EVENTER = re.compile(r"https://www\.eventer\.co\.il/(?:event/)?([^/?#]+)")
PAGE = re.compile(r"https://(?:www\.)?(?:go-out\.co|luma\.com|hameretz2\.org)/")
DAYS = 75


def get(u):
    with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=20) as r:
        return r.read().decode("utf-8", "replace")


def offers(states):
    """True: nothing left. False: something is on sale. None: it does not say."""
    states = {s.rsplit("/", 1)[-1] for s in states if s}
    return None if not states else states <= {"SoldOut", "OutOfStock"}


def eventer(types):
    if types.get("totalRemaining") == 0:
        return True
    return offers(o.get("availability") for o in types.get("jsonLdData") or [])


def shop(url):
    """The address to ask about a ticket link, or None."""
    return url if url and (PRES.match(url) or EVENTER.match(url) or PAGE.match(url)) else None


def ask(url, get=get):
    try:
        if m := PRES.match(url):
            s = json.loads(get(f"https://{m[1]}/api/presentations/{m[2]}")).get("presentation", {}).get("soldout")
            return None if s is None else bool(int(s))
        if m := EVENTER.match(url):
            e = json.loads(get(f"https://www.eventer.co.il/events/explainNames/{m[1]}.js")).get("event") or {}
            return eventer(json.loads(get(f"https://www.eventer.co.il/events/{e['_id']}/ticketTypes.js"))) if e.get("_id") else None
        return offers(re.findall(r'"availability"\s*:\s*"(https?://schema\.org/\w+)', get(url)))
    except Exception as e:
        log.debug(f"{url}: {type(e).__name__} {e}")
        return None


def _links(conn):
    with conn.cursor() as c:
        c.execute("ALTER TABLE events ADD COLUMN IF NOT EXISTS sold_out boolean")
        c.execute("""SELECT id, ticket_url, title, source FROM events WHERE is_published AND duplicate_of IS NULL
                     AND ticket_url IS NOT NULL AND event_date BETWEEN CURRENT_DATE AND CURRENT_DATE + %s""", (DAYS,))
        rows = c.fetchall()
    conn.commit()
    return rows


def run(with_db, dry=False):
    by = {}
    for i, url, title, source in with_db(_links):
        if u := shop(url):
            by.setdefault(u, []).append((i, title, source))
    with ThreadPoolExecutor(8) as ex:                     # no connection is held while asking
        said = {u: s for u, s in zip(by, ex.map(ask, by)) if s is not None}
    full = [x for u, s in said.items() if s for x in by[u]]
    log.info(f"sold out: {len(full)} of {sum(map(len, by.values()))} shows; {len(by) - len(said)} shop pages did not say")
    if dry:
        return full

    def save(conn):
        with conn.cursor() as c:
            for v in (True, False):
                ids = [x[0] for u, s in said.items() if s is v for x in by[u]]
                c.execute("UPDATE events SET sold_out = %s WHERE id = ANY(%s) AND sold_out IS DISTINCT FROM %s", (v, ids, v))
        conn.commit()
    with_db(save)
    return full


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    from refresh_all import with_db
    for i, title, source in run(with_db, "--dry-run" in sys.argv):
        print(i, source, title)
