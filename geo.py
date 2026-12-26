#!/usr/bin/env python3
"""
Where venues are, for the map: writes api/_places.js {venue name: [lat, lng]}.

    python3 geo.py                      # production feed
    python3 geo.py --feed FILE          # a saved /api/events response

Downloads Tel Aviv's named places and addresses from OpenStreetMap in one go
(cached in .osm.json for a week) and matches locally. Order: ADDRESS below,
then a street address in the venue's own name, an exact name match, and last the
coordinates on the ticket page.
It never guesses: anything else is printed, stays off the map and is counted there.
Run it after adding venues, check what it prints, commit api/_places.js.
© OpenStreetMap contributors (ODbL), credited on the map.
"""
import argparse, html, json, pathlib, re, time, urllib.parse, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from venues import VENUES

HERE = pathlib.Path(__file__).parent
CACHE = HERE / ".osm.json"
BBOX = "(32.03,34.74,32.15,34.86)"
QUERY = "[out:json][timeout:90];(" + "".join(
    f"nwr[name][{k}]{BBOX};" for k in ("amenity", "tourism", "leisure", "club", "building", "shop", "office", "historic")
) + f'nwr["addr:street"]["addr:housenumber"]{BBOX};);out center tags;'

# Venue → street address (Hebrew, as OpenStreetMap spells it), "=OSM name", or a
# (lat, lng) pair, for venues whose own name doesn't lead to the right spot.
ADDRESS = {
    "Beit Mifal HaPais": "הפטמן 3",
    "Studio Annette": "שביל המרץ 2",
    "Clairmont Hall": "=אוניברסיטת תל אביב",
    "Targ Hall": "=אוניברסיטת תל אביב",
    "Tel Aviv Music Center": "שארית ישראל 10",
    "Jaffa Cinema": "מרזוק ועזר 14",
    "Lev Tel Aviv": "=דיזנגוף סנטר",
    "HaMigdalor Books": "מקווה ישראל 18",
    "Sipur Pashut": "שבזי 36",
    "Beit HaMechulot": "=נמל יפו",
    "Tel Aviv City Museum": "ביאליק 27",
    "Beit Panorama": "=Panorama Building",        # not the café of the same name
    "Reading 3": (32.10182, 34.77604),            # north end of the port, not Reading St
    "Zappa Tel Aviv": "דרך מנחם בגין 144",         # moved from Ramat HaHayal
    "Hateiva": (32.0536, 34.7596),
    "Room 48": "המלך ג'ורג' 48",
    "Alphabet": "אחד העם 54",
    "Suzanne Dellal": "=מרכז סוזן דלל",
    "Inbal Dance Theater": "=מרכז סוזן דלל",       # same complex
    "אולם ירון ירושלמי": "=מרכז סוזן דלל",
    "Tmuna Theater": (32.06662, 34.78759),
    "Radical – HaMartef": "=Beit Radical",
    "Felicja": "=Felicja Blumental Music Center",
    "Rafi": "=התדר",                              # Teder's club
    "Beit HaHayal": (32.09038, 34.79081),
    "CCA Tel Aviv": "צדוק הכהן 2",
    "Yung Yidish": "לוינסקי 108",
    "Beit Haamudim": 'רמב"ם 14',
    "Sputnik": "=sputnik bar",
    "Pasáž": "=Poni@Pasaz",
    "Liebling Haus": "אידלסון 29",
    "Enav Cultural Center": "=מרכז ענב לתרבות",
    "Beit Hamecholot, Jaffa Port": "=Jaffa Port",
    "John Doe": "רוטשילד 19",
    "Israeli Conservatory": "מרשל לואי 25",        # OpenStreetMap writes it backwards
    "Skyriders": "רענן 1",
    "Anan Records": "רענן 36",
    "HaGefen": (32.0518, 34.7575),                # Noam 3, by Cuckoo's Nest
    "4Tres": "משה מאור 3",
    "Hilton Tel Aviv": "הירקון 205",
    "Matmon": "=התדר",                            # both in Beit Romano
    "Amama Jazz": "חצרים 15",                     # its ticket page led to Ramat HaHayal
    "Migdalor": "=מגדלור רידינג",
    "Park HaTachana": "=מתחם התחנה",
    "Hilton Bay'z": (32.09013, 34.76982),
}
# Not a place: a whole street or neighbourhood.
VAGUE = {"תל אביב יפו", "Jaffa", "Yehuda Halevi Street", "הלוחמים", "Tel Aviv"}



def osm():
    if not CACHE.exists() or time.time() - CACHE.stat().st_mtime > 7 * 86400:
        req = urllib.request.Request("https://overpass-api.de/api/interpreter",
                                     urllib.parse.urlencode({"data": QUERY}).encode(),
                                     {"User-Agent": "city-events-map/1.0"})
        CACHE.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    return json.loads(CACHE.read_text())["elements"]


def norm(s):
    s = (s or "").replace("וו", "ו")              # מקווה = מקוה
    return re.sub(r"[^\w]+", " ", re.sub(r"[\"'׳״’`\u200e\u200f]", "", (s or "").lower())).strip()


def street(s):
    return re.sub(r"^(רחוב|שדרות|שד|דרך|סמטת) ", "", norm(s))


def index(elements):
    names, addrs = defaultdict(list), defaultdict(list)
    for e in elements:
        t, c = e.get("tags", {}), e.get("center") or e
        if "lat" not in c:
            continue
        p = (round(c["lat"], 5), round(c["lon"], 5))
        for k in ("name", "name:he", "name:en", "alt_name", "old_name", "short_name"):
            for n in (t.get(k) or "").split(";"):
                if norm(n):
                    names[norm(n)].append(p)
        for n in re.split(r"[;,\-–]", t.get("addr:housenumber", "")):
            if n.strip() and t.get("addr:street"):
                addrs[street(t["addr:street"]), n.strip()].append(p)
    return names, addrs


def one(points):
    """Middle of the matches, or None when they are different places."""
    if not points:
        return None
    lat, lng = (sum(p[i] for p in points) / len(points) for i in (0, 1))
    if any(abs(p[0] - lat) > .0015 or abs(p[1] - lng) > .0018 for p in points):
        return None
    return round(lat, 5), round(lng, 5)


def by_address(s, addrs):
    for m in re.finditer(r"([^\d,]+?)\s+(\d{1,3})(?=\D|$)", s or ""):
        words = street(m[1]).split()
        for i in range(len(words)):          # drop leading words: "תיאטרון גשר ניצנה 3"
            if p := one(addrs.get((street(" ".join(words[i:])), m[2]))):
                return p
    return None


def locate(name, aliases, names, addrs):
    a = ADDRESS.get(name)
    if isinstance(a, tuple):
        return a, "manual"
    if a:
        return (one(names.get(norm(a[1:]))) if a[0] == "=" else by_address(a, addrs)), f"ADDRESS {a}"
    if p := by_address(name, addrs):
        return p, "address"
    for n in [name, *aliases]:
        if p := one(names.get(norm(n))):
            return p, f"name {n}"
        if re.search(r"[א-ת]", n) and (p := by_address(n, addrs)):
            return p, f"address {n}"
    return None, ""


def ticket_page(link):
    """Tickchak, go-out and Luma pages carry the venue's coordinates."""
    try:
        req = urllib.request.Request(link, headers={"User-Agent": "Mozilla/5.0", "x-client-country": "IL"})
        t = html.unescape(urllib.request.urlopen(req, timeout=15).read().decode("utf8", "replace"))
    except Exception:
        return None
    m = re.search(r'"lat(?:itude)?"\s*:\s*"?(\d+\.\d+)"?.{0,40}?"(?:lng|lon|longitude)"\s*:\s*"?(\d+\.\d+)', t, re.S)
    p = m and (round(float(m[1]), 5), round(float(m[2]), 5))
    return p if p and 32.03 < p[0] < 32.15 and 34.74 < p[1] < 34.86 else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--feed")
    args = ap.parse_args()
    raw = (pathlib.Path(args.feed).read_text() if args.feed
           else urllib.request.urlopen("https://tlv-events.vercel.app/api/events", timeout=60).read())
    events = json.loads(raw)["events"]
    seen = defaultdict(int)
    for e in events:
        seen[e["venue"]] += 1
    seen.pop(None, None)
    names, addrs = index(osm())
    alias = {v["name"]: v["aliases"] for v in VENUES}
    out, missing, pages = {}, [], {}
    for e in events:
        if e["source"] in ("tickchak", "goout", "luma") and e["link"]:
            pages[e["venue"]] = e["link"]
    todo = sorted({*alias, *seen} - VAGUE)
    found = {n: locate(n, alias.get(n, []), names, addrs) for n in todo}
    ask = [n for n in todo if not found[n][0] and n in pages]
    with ThreadPoolExecutor(8) as ex:
        for n, p in zip(ask, ex.map(lambda n: ticket_page(pages[n]), ask)):
            found[n] = p, "ticket page"
    for n in todo:
        p, how = found[n]
        if p:
            out[n] = p
            print(f"{n}  {p[0]},{p[1]}  [{how}]")
        else:
            missing.append(n)
    print("\nNOT ON THE MAP:", *(f"  {n} ({seen[n]} events)" for n in sorted(missing, key=lambda n: -seen[n])), sep="\n")
    # A venue with nothing listed right now keeps the spot found for it before.
    before = dict(re.findall(r'^ ("(?:[^"\\]|\\.)*"): (\[[^\]]+\]),$', (HERE / "api" / "_places.js").read_text(), re.M))
    out = {**{json.loads(n): json.loads(p) for n, p in before.items() if json.loads(n) not in seen}, **out}
    (HERE / "api" / "_places.js").write_text(
        "// Generated by `python3 geo.py` — do not edit. © OpenStreetMap contributors (ODbL)\nexport default {\n"
        + "".join(f" {json.dumps(n, ensure_ascii=False)}: [{p[0]}, {p[1]}],\n" for n, p in out.items()) + "};\n")
    print(f"\n{len(out)} places; {sum(seen.get(n, 0) for n in out)} of {len(events)} events on the map")


if __name__ == "__main__":
    main()
