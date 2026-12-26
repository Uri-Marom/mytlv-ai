"""
YouTube search for shows that still have nothing to hear or see.

Uses the official Data API (YOUTUBE_API_KEY). The free allowance is about 100 searches
a day, so shows with the most dates go first and the rest wait for the next day.
A video is accepted only if its title names the show AND something else agrees: the
theatre, someone who made it, or, for stand-up, that it is stand-up.
"""
import logging, os, re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher

import requests

from enrich import _skeleton, key_of

log = logging.getLogger("sounds")
API = "https://www.googleapis.com/youtube/v3/"
PER_RUN = 90
STYLES = ["stage", "standup", "dance", "indie", "concerts", "classical", "film"]
HOUSE = {"Habima": "הבימה|habima", "Cameri": "קאמרי|cameri", "Gesher": "גשר|gesher", "Lessin": "לסין|lessin", "Jaffa Theatre": "תיאטרון יפו|הערבי עברי|jaffa theat",
         "Nalaga": "נא לגעת|נלגעת|nalaga", "Tmuna": "תמונע|tmuna", "Tzavta": "צוותא|tzavta", "Hameretz": "המרץ|hameretz", "Dellal": "סוזן דלל|suzanne dellal",
         "Inbal": "ענבל|inbal", "Levontin": "לבונטין|levontin", "Barby": "בארבי|barby", "Ozen": "האוזן|ozen bar"}
ROLE = re.compile(r"(?<!\w)(?:מאת|בימוי|במאי|במאית|ובימוי|כתיבה|כוריאוגרפיה|כוריאוגרף|כוריאוגרפית|יוצר|יוצרת|יוצרים|משחק|מחזה|מחזאי|מחזאית|משתתפים|שחקנים|שחקניות|"
                  r"בביצוע|בבימוי|בהשתתפות|director|directed by|choreography)\s*[:\-–|]?\s*((?:[\w'׳\"״-]+ [\w'׳\"״-]+(?:\s*[,/|&]\s*| ו)?){1,8})", re.I)
# Nights with a changing line-up, lessons and the like: no one clip represents them.
NO_ONE = re.compile(r"מרתון|open mic|במה פתוחה|סדנ|סיור|הרצא|מעבדת|אימפרוב|מארח|כניסה למוזיאון|מפגש|קורס|חזרה פתוחה|סילבסטר|new year|מסיבת|party|פסטיבל|אלטרנתיב|מקצרון|קצר על הבר|קומדי בר|פקטורי - ?\d|מוזיאון|חגיג", re.I)
CHAT = re.compile(r"פודקאסט|podcast|ראיון|interview|מתראיי|(?<!, )פרק \d|episode|הפרק המלא|karaoke|קריוקי|\bcover\b|קאבר|השתחוו|curtain call|וולוג|כרטיסים עכשיו|reaction|ביקורת|review", re.I)
STANDUP = re.compile(r"סטנד[\s-]?אפ|stand[\s-]?up|קומי|קומדי|comedy", re.I)
STAGE = re.compile(r"הצגה|הצגת|ההצגה|תיאטרון|תאטרון|מחזמר|מחזה|theat", re.I)
SHOWY = re.compile(r"טריילר|trailer|טיזר|teaser|promo|פרומו|קדימון|קליפ|מתוך", re.I)
TAIL = re.compile(r"\s*(?:ב?מופע\b.*|סטנד[\s-]?אפ.*|בהופעת.*|- ?בדיקת חומרים.*|בבית (?:ציוני|החייל|האופרה).*|בהיכל .*|בהאנגר .*|- ?השקת.*|- ?בכורה.*|בכורה\b.*|· .*|\d{1,2}[./]\d{1,2}.*)$", re.I)


class Spent(Exception):
    """No searches left today."""


def call(path, **params):
    r = requests.get(API + path, params=params, headers={"X-Goog-Api-Key": os.environ["YOUTUBE_API_KEY"]}, timeout=20)
    if r.status_code in (403, 429):
        raise Spent(((r.json().get("error") or {}).get("message") or "")[:120])
    r.raise_for_status()
    return r.json()["items"]


def raw_name(title):
    t = re.split(r"\s[-–—|·]+|\s?//\s?", re.sub(r"\([^)]*\)", " ", re.sub(r"^סטנד – ביי", "סטנד-ביי", title)).strip())[0]
    return re.sub(r" (?:והלהקה|בבארבי|בזאפה)$", "", TAIL.sub("", t)).strip() or title


def name_of(title):
    """What a video would be called: "דניאל סטיופין – מופע קומי יחיד" → "דניאל סטיופין"."""
    return key_of(raw_name(title))


def style_of(e):
    return "standup" if e["style"] == "stage" and re.search(r"סטנד[\s-]?אפ|קומי יחיד", e["title"]) else e["style"]


def makers(text):
    out = set()
    for m in ROLE.finditer(text or ""):
        for part in re.split(r"[,/|&]| ו", m[1]):
            w = key_of(part).split()
            if len(w) == 2 and all(len(x) > 1 for x in w) and len("".join(w)) > 5:
                out.add(" ".join(w))
    return out


def authors(e):
    return makers(e["title"]) | {key_of(x) for x in re.findall(r"של ([א-ת]+ [א-ת]+)", e["title"])} | makers(e["description"])


def has(text, phrase):
    return bool(phrase) and re.search(r"(?<!\w)[ובהלמ]?" + re.escape(phrase) + r"(?!\w)", text) is not None


def own_channel(name, channel):
    """"שלמה ארצי" on "ShlomoArtziOfficial"."""
    a, b = (_skeleton(re.sub(r"official|music|channel|band|הרשמי|הערוץ|העמוד|\s", "", x)) for x in (name, key_of(channel)))
    return has(key_of(channel), name) or (len(a) > 4 and SequenceMatcher(None, a, b).ratio() >= 0.85)


def query(e):
    house = next((v.split("|")[0] for k, v in HOUSE.items() if k in (e["venue_name"] or "")), "")
    who = next(iter(sorted(authors(e))), "")
    n = raw_name(e["title"])
    return {"stage": f"{n} {house and 'תיאטרון ' + house or 'הצגה ' + who}", "standup": f"{n} סטנדאפ", "dance": f"{n} {who} מחול",
            "film": f"{n} טריילר"}.get(style_of(e), f"{n} {who if len(n.split()) == 1 else ''}").strip()


def seconds(iso):
    d, h, m, s = (int(x or 0) for x in re.match(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "P").groups())
    return ((d * 24 + h) * 60 + m) * 60 + s


def score(e, v):
    """0 = not this show."""
    s, st, name = v["snippet"], v.get("status") or {}, name_of(e["title"])
    region = (v.get("contentDetails") or {}).get("regionRestriction") or {}
    long = seconds((v.get("contentDetails") or {}).get("duration"))
    if not st.get("embeddable", True) or "IL" in region.get("blocked", []) or ("allowed" in region and "IL" not in region["allowed"]):
        return 0
    title, chan = key_of(s["title"]), key_of(s["channelTitle"])
    text = f"{title} {chan} {key_of(s.get('description') or '')}"
    if not 15 <= long <= 15 * 60 or len(name) < 3 or not has(title, name) or CHAT.search(s["title"]):
        return 0
    words, style = len(name.split()), style_of(e)
    house = next((v for k, v in HOUSE.items() if k in (e["venue_name"] or "")), None)
    home = bool(house and re.search(house, text))
    made = any(has(text, m) for m in authors(e) if m != name and m not in name)
    good = {"standup": words >= 2 and bool(STANDUP.search(text)),
            "stage": made or (home and (words >= 2 or bool(STAGE.search(text)))) or (words >= 3 and bool(STAGE.search(text)))
                     or (not house and title.startswith(name) and bool(STAGE.search(s["title"]))),
            "dance": made or (home and words >= 2),
            "film": bool(SHOWY.search(s["title"])) and (made or words >= 3)}.get(style, made or home or (words >= 2 and own_channel(name, s["channelTitle"])))
    return good and 1 + 2 * made + 2 * home + 2 * bool(SHOWY.search(s["title"])) + (20 <= long <= 300) + own_channel(name, s["channelTitle"])


def search(events, limit=PER_RUN):
    """events: silent shows with "dates" (how many). → {title: clip or None}; what was not searched is left out."""
    groups = defaultdict(list)
    for e in events:
        if e["style"] in STYLES and not NO_ONE.search(e["title"]) and len(name_of(e["title"])) > 2:
            groups[(name_of(e["title"]), style_of(e))].append(e)
    order = sorted(groups.values(), key=lambda g: (-min(sum(e["dates"] for e in g), 3) - (STYLES.index(style_of(g[0])) < 3), g[0]["first"]))[:limit]

    stop = []

    def ids(g):
        if stop:
            return None
        try:
            return [i["id"]["videoId"] for i in call("search", part="snippet", type="video", videoEmbeddable="true", maxResults=8, regionCode="IL",
                                                     q=query(max(g, key=lambda e: len(e["description"] or ""))))]
        except Spent as x:
            stop.append(str(x))
        except (requests.RequestException, KeyError, ValueError):
            pass
        return None
    with ThreadPoolExecutor(4) as ex:
        hits = list(ex.map(ids, order))
    try:
        info = videos({v for h in hits if h for v in h})
    except (Spent, requests.RequestException, KeyError, ValueError) as x:
        log.warning(f"youtube: details failed: {type(x).__name__}")
        return {}
    out = {}
    for g, h in zip(order, hits):
        if h is None:
            continue
        for e in g:
            best = max(((score(e, info[v]), -i, v) for i, v in enumerate(h) if v in info), default=(0, 0, None))
            out[e["title"]] = best[0] and clip(best[2], info[best[2]]) or None
    if stop:
        log.info(f"youtube: {stop[0]}")
    log.info(f"youtube: {sum(h is not None for h in hits)} searches, {sum(map(bool, out.values()))} shows found")
    return out


def clip(vid, v):
    return dict(kind="clip", site="yt", id=vid, track=v["snippet"]["title"][:120], url=f"https://www.youtube.com/watch?v={vid}", note="found", via="search")


def videos(ids):
    """Details, 50 per call; these cost almost nothing."""
    ids, out = sorted(ids), {}
    for i in range(0, len(ids), 50):
        out.update({v["id"]: v for v in call("videos", part="snippet,contentDetails,status", id=",".join(ids[i:i + 50]))})
    return out


def recheck(clips):
    """{title: stored clip} → the same with today's titles, or None where the video is gone."""
    info = videos({c["id"] for c in clips.values()})
    return {t: clip(c["id"], info[c["id"]]) if info.get(c["id"], {}).get("status", {}).get("embeddable") else None for t, c in clips.items()}
