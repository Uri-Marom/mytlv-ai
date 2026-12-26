"""
FOMO — something to hear for every show.

For each upcoming title, the most truthful sound we can find, in this order:
  artist  the act itself (iTunes, 30 s)           — api/_artists.js, then new acts here
  clip    a video on the show's own page (YouTube, Vimeo, the Cameri's player), the same
          play's clip from another theatre's page, or a film's trailer on Dailymotion
  music   what the night is made of: the film's soundtrack, the composer, the band
          a tribute is about
  vibe    a sample of the genre, only where the genre is certain. Always labelled as
          "not these performers"; never used for a band we simply could not find.
Talks, stand-up and plays without a clip stay silent: any music would be made up.

Results, misses included, live in the `sounds` table (key = raw title, or "q:…"
for a shared sample). refresh_all.py runs this after every refresh, inside a time
budget, so what doesn't fit today is found tomorrow.

    set -a; source .env.local; set +a
    python3 sounds.py --budget 900            # fill what is missing
    python3 sounds.py --redo cinematheque     # look again for one source
    python3 sounds.py --dry-run --out x.json  # look, don't write
"""
import argparse, html, json, logging, os, pathlib, re, subprocess, threading, time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher
from urllib.parse import urlparse

import requests

from enrich import API, _skeleton, candidates, key_of, load as load_artists, same_artist

log = logging.getLogger("sounds")
HEADERS = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36",
           "Accept-Language": "he,en;q=0.8"}
SCHEMA = """CREATE TABLE IF NOT EXISTS sounds (
    key   TEXT PRIMARY KEY,
    sound JSONB,                      -- NULL: looked, found nothing
    at    DATE NOT NULL DEFAULT CURRENT_DATE)"""
RECHECK = 14                          # days before a miss is tried again

MIXED = {"tickchak"}                  # their pages also show other acts' videos: the title must name this one

# Sources whose show pages carry videos (surveyed 25 Dec 2026; the others had none).
CLIP_SOURCES = {"tickchak", "venue_habima", "venue_cameri", "venue_lessin", "venue_shablul", "suzanne_dellal", "venue_hameretz2", "venue_gesher",
                "venue_tmuna", "venue_inbal", "venue_icm", "venue_haezor", "venue_opera", "cinematheque", "venue_gagarin",
                "venue_levontin7", "venue_tzavta", "venue_jaffatheatre", "venue_nalagaat", "venue_clipa", "venue_felicja"}
YT = re.compile(r"(?:youtube(?:-nocookie)?\.com/(?:embed/|watch\?v=|shorts/|v/)|youtu\.be/)([\w-]{11})(?![\w-])")
# The Cameri: a trailer in its player, or the video at the top of the show page.
BUNNY = re.compile(r"mediadelivery\.net/embed/(\d+/[0-9a-f-]{36})(?=[^\"']*muted=false)")
BUNNY_MP4 = re.compile(r"https://vz-[\w-]+\.b-cdn\.net/[0-9a-f-]{36}/play_\d+p\.mp4")
VIMEO = re.compile(r"(?:player\.vimeo\.com/video/|data-vimeo-desktop=\"https://vimeo\.com/)(\d{6,})")
# Posts and music the page links to. Pages also link to other acts', so the title must agree.
TIKTOK = re.compile(r"tiktok\.com/(@[\w.]+/video/\d+)")
SPOTIFY = re.compile(r"open\.spotify\.com/(?:intl-\w+/)?(?:embed/)?((?:track|album|artist)/\w{22})")

# (what to look for, English label, Hebrew label, "artist | song")
MADE_OF = [(re.compile(rx, re.I), en, he, q) for rx, en, he, q in [
    # composers
    (r"בטהובן|beethoven", "Beethoven", "בטהובן", "Beethoven | Symphony No. 7 Allegretto"),
    (r"מוצ(?:א)?רט|mozart", "Mozart", "מוצרט", "Mozart | Symphony No. 40 Molto allegro"),
    (r"(?<![א-ת])באך(?![א-ת])|\bbach\b", "Bach", "באך", "Bach | Cello Suite No. 1 Prelude"),
    (r"ויואלדי|vivaldi", "Vivaldi", "ויוואלדי", "Vivaldi | Four Seasons Winter Allegro"),
    (r"שופן|chopin", "Chopin", "שופן", "Chopin | Nocturne No. 2 E-Flat Major"),
    (r"ברהמס|brahms", "Brahms", "ברהמס", "Brahms | Symphony No. 3 Poco allegretto"),
    (r"מא?הלר|mahler", "Mahler", "מאהלר", "Mahler | Symphony No. 5 Adagietto"),
    (r"צ['׳’]?ייקובסקי|tchaikovsky", "Tchaikovsky", "צ'ייקובסקי", "Tchaikovsky | Piano Concerto No. 1 Allegro"),
    (r"שוברט|schubert", "Schubert", "שוברט", "Schubert | Death and the Maiden Allegro"),
    (r"שומאן|schumann", "Schumann", "שומאן", "Schumann | Traumerei"),
    (r"מנדלסון|mendelssohn", "Mendelssohn", "מנדלסון", "Mendelssohn | Violin Concerto E Minor Allegro"),
    (r"דבוז['׳’]?אק|dvo[rř][aá]k", "Dvořák", "דבוז'אק", "Dvorak | Symphony No. 9 New World Largo"),
    (r"ר(?:ח|כ)מנינו[בו]|rachmaninov|rachmaninoff", "Rachmaninoff", "רחמנינוב", "Rachmaninoff | Piano Concerto No. 2 Moderato"),
    (r"שוסטקוביץ|shostakovich", "Shostakovich", "שוסטקוביץ'", "Shostakovich | Waltz No. 2"),
    (r"סטרוינסקי|stravinsky", "Stravinsky", "סטרווינסקי", "Stravinsky | Firebird Finale"),
    (r"דביוסי|debussy", "Debussy", "דביוסי", "Debussy | Clair de lune"),
    (r"(?<![א-ת])ראוול(?![א-ת])|\bravel\b", "Ravel", "ראוול", "Ravel | Bolero"),
    (r"היידן|הידן|haydn", "Haydn", "היידן", "Haydn | Trumpet Concerto Allegro"),
    (r"הנדל|handel", "Handel", "הנדל", "Handel | Sarabande"),
    (r"פיאצולה|piazzolla", "Piazzolla", "פיאצולה", "Astor Piazzolla | Libertango"),
    (r"גרשווין|gershwin", "Gershwin", "גרשווין", "Gershwin | Rhapsody in Blue"),
    # operas and musicals
    (r"(?<![א-ת])כרמן(?![א-ת])|\bcarmen\b", "Carmen", "כרמן", "Bizet | Carmen Habanera"),
    (r"לה טרוויאטה|traviata", "La Traviata", "לה טרוויאטה", "Verdi | La Traviata Brindisi"),
    (r"(?<![א-ת])טוסקה|\btosca\b", "Tosca", "טוסקה", "Puccini | Tosca E lucevan le stelle"),
    (r"לה בוהם|la boh[eè]me", "La Bohème", "לה בוהם", "Puccini | La Boheme O soave fanciulla"),
    (r"ריגולטו|rigoletto", "Rigoletto", "ריגולטו", "Verdi | Rigoletto La donna e mobile"),
    (r"חליל הקסם|magic flute", "The Magic Flute", "חליל הקסם", "Mozart | Magic Flute Queen of the Night"),
    (r"סיפור הפרברים|west side story", "West Side Story", "סיפור הפרברים", "West Side Story | America"),
    (r"אגם הברבורים|swan lake", "Swan Lake", "אגם הברבורים", "Tchaikovsky | Swan Lake Scene"),
    (r"מפצח האגוזים|nutcracker", "The Nutcracker", "מפצח האגוזים", "Tchaikovsky | Nutcracker Waltz of the Flowers"),
    # the act a tribute is about
    (r"פינק פלויד|pink floyd", "Pink Floyd", "פינק פלויד", "Pink Floyd | Comfortably Numb"),
    (r"ביטלס|חיפושיות|beatles", "The Beatles", "הביטלס", "The Beatles | Come Together"),
    (r"מטאליקה|metallica", "Metallica", "מטאליקה", "Metallica | Enter Sandman"),
    (r"בואנה ויסטה|buena vista", "Buena Vista Social Club", "בואנה ויסטה סושיאל קלאב", "Buena Vista Social Club | Chan Chan"),
    (r"אואזיס|\boasis", "Oasis", "אואזיס", "Oasis | Wonderwall"),
    (r"בוב דילן|dylan", "Bob Dylan", "בוב דילן", "Bob Dylan | Like a Rolling Stone"),
    (r"סטרייסנד|streisand", "Barbra Streisand", "ברברה סטרייסנד", "Barbra Streisand | The Way We Were"),
    (r"לאונרד כהן|leonard cohen", "Leonard Cohen", "לאונרד כהן", "Leonard Cohen | Hallelujah"),
    (r"(?:להקת |מחווה ל[-־ ]?|שירי )קווין(?![א-ת])|freddie mercury|פרדי מרקורי|queen tribute", "Queen", "קווין", "Queen | Somebody to Love"),
    (r"אבבא|\babba\b", "ABBA", "אבבא", "ABBA | Dancing Queen"),
    (r"לד זפלין|led zeppelin", "Led Zeppelin", "לד זפלין", "Led Zeppelin | Whole Lotta Love"),
    (r"ד(?:יי|י)וו?יד בואי|david bowie|\bbowie\b", "David Bowie", "דיוויד בואי", "David Bowie | Heroes"),
    (r"רדיוהד|radiohead", "Radiohead", "רדיוהד", "Radiohead | Karma Police"),
    (r"נירוו?אנה|nirvana", "Nirvana", "נירוונה", "Nirvana | Smells Like Teen Spirit"),
    (r"פרנק סינטרה|sinatra", "Frank Sinatra", "פרנק סינטרה", "Frank Sinatra | Fly Me to the Moon"),
    (r"איימי וויינהאוס|איימי ויינהאוס|amy winehouse", "Amy Winehouse", "איימי ויינהאוס", "Amy Winehouse | Back to Black"),
    (r"סטיבי וונדר|stevie wonder", "Stevie Wonder", "סטיבי וונדר", "Stevie Wonder | Superstition"),
    (r"ג['׳’]?וני מיטשל|joni mitchell", "Joni Mitchell", "ג'וני מיטשל", "Joni Mitchell | Big Yellow Taxi"),
    (r"אלה פיצג|ella fitzgerald", "Ella Fitzgerald", "אלה פיצג'רלד", "Ella Fitzgerald | Summertime"),
    (r"נינה סימון|nina simone", "Nina Simone", "נינה סימון", "Nina Simone | Feeling Good"),
    (r"מיילס דייוו?יס|miles davis", "Miles Davis", "מיילס דייוויס", "Miles Davis | So What"),
    (r"קולטריין|coltrane", "John Coltrane", "ג'ון קולטריין", "John Coltrane | My Favorite Things"),
    (r"ביל אוונס|bill evans", "Bill Evans", "ביל אוונס", "Bill Evans | Waltz for Debby"),
    (r"פגי לי|peggy lee", "Peggy Lee", "פגי לי", "Peggy Lee | Fever"),
    (r"מדונה|madonna", "Madonna", "מדונה", "Madonna | Like a Prayer"),
    (r"בילי ג['׳’]?ואל|billy joel", "Billy Joel", "בילי ג'ואל", "Billy Joel | Piano Man"),
    (r"אלטון ג['׳’]?ון|elton john", "Elton John", "אלטון ג'ון", "Elton John | Tiny Dancer"),
    (r"דיר סטרייטס|dire straits", "Dire Straits", "דייר סטרייטס", "Dire Straits | Sultans of Swing"),
    (r"דפש ?מוד|depeche mode", "Depeche Mode", "דפש מוד", "Depeche Mode | Enjoy the Silence"),
    (r"אום כולת['׳’]?ום|umm? kul?thum", "Umm Kulthum", "אום כולתום", "Umm Kulthum | Anta Oumri"),
    (r"לסטינג|(?<![א-ת])סטינג(?![א-ת])|the police", "The Police", "סטינג והפוליס", "The Police | Every Breath You Take"),
    (r"טאונז ואן זאנדט|townes van zandt", "Townes Van Zandt", "טאונז ואן זאנדט", "Townes Van Zandt | Pancho and Lefty"),
    (r"סילבר ג['׳’]?וז|silver jews", "Silver Jews", "סילבר ג'וז", "Silver Jews | Random Rules"),
    (r"חנות קטנה ומטריפה|little shop of horrors", "Little Shop of Horrors", "חנות קטנה ומטריפה", "Little Shop of Horrors | Skid Row"),
    (r"אדית פיאף|piaf", "Édith Piaf", "אדית פיאף", "Edith Piaf | La Vie en rose"),
]]
VIBES = [(re.compile(rx, re.I), en, he, q) for rx, en, he, q in [
    (r"psy.?trance|פסיי?טראנס|\btrance\b|טראנס", "trance", "טראנס", "Infected Mushroom | Becoming Insane"),
    (r"\btechno\b|טכנו(?![א-ת])", "techno", "טכנו", "Adam Beyer | Your Mind"),
    (r"drum ?(?:&|n|and) ?bass|\bdnb\b|דראם", "drum & bass", "דראם אנד בייס", "Pendulum | Tarantula"),
    (r"disco|דיסקו", "disco", "דיסקו", "Chic | Good Times"),
    (r"afro.?(?:house|beat)|אפרו.?(?:האוס|ביט)", "afro house", "אפרו האוס", "Black Coffee | Drive"),
    (r"reggaeton|רגאטון", "reggaeton", "רגאטון", "Daddy Yankee | Gasolina"),
    (r"reggae|dancehall|רגאיי|רגיי", "reggae", "רגאיי", "Bob Marley | Could You Be Loved"),
    (r"salsa|סלסה|latin|לטיני|tropical|קובנ|cuban|ברזיל|brazil", "Latin", "לטיני", "Celia Cruz | La Vida Es Un Carnaval"),
    (r"flamenco|פלמנקו", "flamenco", "פלמנקו", "Paco de Lucia | Entre dos aguas"),
    (r"hip.?hop|היפ.?הופ", "hip-hop", "היפ הופ", "A Tribe Called Quest | Can I Kick It?"),
    (r"eighties|אייטיז|\b80'?s\b|שנות ה-?80", "the 80s", "אייטיז", "Eurythmics | Sweet Dreams"),
    (r"nineties|ניינטיז|\b90'?s\b|שנות ה-?90", "the 90s", "ניינטיז", "Haddaway | What Is Love"),
    (r"millennium|מילניום|שנות ה-?2000|\b2000'?s\b|\by2k\b", "the 2000s", "שנות ה-2000", "Britney Spears | Toxic"),
    (r"סיקסטיז|שנות ה-?60|\b60'?s\b", "the 60s", "סיקסטיז", "The Rolling Stones | Paint It, Black"),
    (r"שאנסון|שנסון|chanson", "French chanson", "שנסון", "Charles Aznavour | La Boheme"),
    (r"klezmer|כליזמר|כלייזמר", "klezmer", "כליזמר", "Giora Feidman | Klezmer"),
    (r"balkan|בלקן|בלקני", "Balkan", "בלקן", "Goran Bregovic | Kalashnikov"),
    (r"blues|(?<![א-ת])ה?בלוז(?![א-ת])", "blues", "בלוז", "B.B. King | The Thrill Is Gone"),
    (r"\bfunk\b|פאנק|\bsoul\b", "funk & soul", "פאנק וסול", "James Brown | Get Up Offa That Thing"),
    (r"\bhouse music\b|\bdeep house\b|האוס", "house", "האוס", "Frankie Knuckles | Your Love"),
    (r"mizra[hc]h?i|מזרחית", "Mizrahi", "מזרחית", "Omer Adam | Tel Aviv"),
]]
# When nothing is named, the kind of night still tells us this much.
DEFAULT = {"underground": ("electronic", "אלקטרוני", "Bicep | Glue"),
           "mainstream": ("club hits", "להיטי מועדונים", "Calvin Harris | One Kiss"),
           "jazz": ("jazz", "ג'אז", "Dave Brubeck | Take Five")}
ORCHESTRA = ("orchestra", "תזמורת", "Beethoven | Symphony No. 7 Allegretto")
MUSICAL = {"concerts", "classical", "indie", "jazz", "underground", "mainstream", "bars"}
NAMED = re.compile(r"\(([A-Z][\w'’.-]+(?: [A-Z&][\w'’.-]*){0,3})\)")
FILMS = ("film", "cinema")
FILM_EN = re.compile(r"\|\s*([A-Za-z0-9][^|\n]*?)(?=\s+[א-ת]|\s*[|\n]|$)")
CONCERT = re.compile(r"מנצח|קונצרט|סימפונ|פסנתר|כנר|קאמרי|רסיטל")      # not a pop act with the Philharmonic
CLASSICAL = {"venue_ipo", "venue_icm", "venue_opera"}
WORKS = re.compile(r"מחווה|tribute|יצירות|רסיטל|סונט|קונצרטו|סימפוני|הלהיטים של|recital|works by", re.I)
SCORE = re.compile(r"soundtrack|original score|motion picture|film score|music from", re.I)


def made_of(style, title, desc, source=""):
    """The composer, band or work a night is built on → (en, he, query), or None."""
    if style not in MUSICAL | {"dance", "stage"}:
        return None
    # A play or a party may merely mention a name in its blurb.
    # and a jazz band's lists influences, unless the night is a tribute or a recital.
    works = style in ("concerts", "classical", "jazz") and (source in CLASSICAL or WORKS.search(f"{title} {desc[:300]}"))
    for text in (title, desc[:300]) if works else (title,):
        best = min(((m.start(), en, he, q) for rx, en, he, q in MADE_OF if (m := rx.search(text))), default=None)
        if best:
            return best[1:]
    return None


def billed(title, names):
    """Names in the blurb that are also (in either script) how the title begins."""
    words = re.sub(r"[^\w\s'’-]", " ", title).split()
    # צ is written both ts and z: "צימרמן" is "Zimmerman".
    sounds_like = lambda a, b: len(a) > 2 and SequenceMatcher(None, a.replace("z", "s"), b.replace("z", "s")).ratio() >= 0.8
    return [n for n in names if (head := " ".join(words[:len(n.split())])) and (same_artist(head, n) or sounds_like(_skeleton(head), _skeleton(n)))]


def related(video, title, film):
    """Pages sometimes carry another film's trailer: some word has to agree."""
    words = lambda t: {w for w in key_of(AROUND.sub(" ", key_of(t or ""))).split() if len(w) > 2 and w not in ("the", "and")}
    return bool(words(video) & (words(title) | words(film)))


def vibe(style, title, desc, source=""):
    if style not in MUSICAL:
        return None
    # An unknown band's blurb lists influences; only its title may name the genre.
    text = title if style in ("indie", "concerts", "classical") else f"{title} {desc[:500]}"
    for rx, en, he, q in VIBES:
        if rx.search(text):
            return en, he, q
    return ORCHESTRA if source == "venue_ipo" and CONCERT.search(title) else DEFAULT.get(style)


def film_name(desc):
    m = FILM_EN.search(desc or "")
    name = re.split(r"[א-ת(\"“”]", m[1])[0] if m else ""
    name = re.sub(r"\s+", " ", name).strip(" .,-|")
    return name if 2 <= len(name) <= 60 else None


def film_year(desc):
    m = re.search(r"/\s*(19\d\d|20\d\d)\s*/", desc or "") or re.search(r"\(\D*(19\d\d|20\d\d)\)", desc or "")
    return m and int(m[1])


# Words around a film's name in a trailer's title.
AROUND = re.compile(r"\b(?:official|theatrical|original|international|trailers?|teaser|movie|film|hd|4k|ov|omu|subs?|subtitled|legendado|"
                    r"español|spanish|french|german|deutsch|englisch|english|version|new|final|us|uk|vo|vost|\d|(?:19|20)\d\d)\b")
FOREIGN = re.compile(r"legendado|español|french|german|deutsch|dublado|italiano", re.I)


def bare(text):
    return re.sub(r"^(?:the|a|an) ", "", re.sub(r"\s+", " ", AROUND.sub(" ", key_of(text))).strip())


def is_trailer(video, film, year, israeli=False):
    """Exactly this film: its whole name, and a year that agrees. A one-word name
    ("Hope", "Drag") needs the year to be there; an Israeli one-word film is
    never matched, because it is nearly always a different film's trailer."""
    name = re.sub(r"^(?:the|a|an) ", "", key_of(film))
    if not re.search(r"trailer|teaser", video, re.I) or re.search(r"\bshow\b|\bseason\b|\bS\d\b|fan.?made|reaction|review", video, re.I):
        return False
    if name not in [bare(p) for p in [video, *re.split(r"[|/()\[\]~–—]| - |- ", video)]]:
        return False
    if key_of(film).isdigit() or (israeli and len(name.split()) < 2):
        return False
    years = [int(y) for y in re.findall(r"\b(19\d\d|20\d\d)\b", re.sub(re.escape(film), " ", video, flags=re.I))]
    if years:
        return bool(year) and min(abs(y - year) for y in years) <= 1
    return len(name.split()) >= 2


# ── Lookups ──────────────────────────────────────────────────────────────────

class OutOfTime(Exception):
    pass


class Itunes:
    """One polite, shared line to Apple's search (about 20 a minute allowed)."""
    def __init__(self, deadline, pause=3.1):
        self.s, self.pause, self.deadline, self.last, self.n = requests.Session(), pause, deadline, 0, 0

    def __call__(self, term, country="US", limit=15, **kw):
        if time.time() > self.deadline:
            raise OutOfTime
        time.sleep(max(0, self.last + self.pause - time.time()))
        self.last, self.n = time.time(), self.n + 1
        r = self.s.get(API, timeout=20, params=dict(term=term, country=country, media="music", entity="song", limit=limit, **kw))
        if r.status_code in (403, 429):
            log.warning("sounds: Apple asks us to slow down; the rest waits for the next run")
            self.deadline = 0
            raise OutOfTime
        r.raise_for_status()
        return [t for t in r.json().get("results", []) if t.get("previewUrl")]


def _song(t, **kw):
    return dict(preview=t["previewUrl"], track=f"{t.get('artistName')} – {t.get('trackName')}", url=t.get("trackViewUrl"), **kw)


def sample(find, query):
    who, song = query.split(" | ")
    hits = find(f"{who} {song}")
    own = [t for t in hits if key_of(who).split()[-1] in key_of(t["artistName"])]
    near = own or [t for t in hits if key_of(who).split()[-1] in key_of(f"{t['artistName']} {t.get('collectionName', '')} {t['trackName']} {t.get('composerName', '')}")]
    return _song((near or hits)[0]) if hits else None


def score_of(find, film, year=None):
    k = key_of(film)
    for t in find(f"{film} soundtrack"):
        album, made = t.get("collectionName", ""), int((t.get("releaseDate") or "0")[:4])
        # One word ("Wicked") or no year is too little to go on.
        if (len(re.sub("^(the|a|an) ", "", k).split()) < 2 and not year) or (year and abs(made - year) > 1):
            continue
        if SCORE.search(album) and re.match(re.escape(k) + r"(?= |$)", key_of(album)):
            rest = key_of(re.split(r"[(\[:–-]", album)[0])
            if rest == k or SCORE.search(rest):              # "Alien", not "Alien Resurrection"
                return _song(t)


def trailer(film, year, israeli=False):
    """A film's trailer from Dailymotion's public API (no key)."""
    try:
        r = requests.get("https://api.dailymotion.com/videos", timeout=15, params=dict(
            search=f"{film} {year or ''} trailer", fields="id,title,duration,allow_embed,explicit", limit=20, shorter_than=5))
        hits = r.json().get("list", []) if r.ok else []
    except (requests.RequestException, ValueError):
        return None
    ok = [v for v in hits if v["allow_embed"] and not v["explicit"] and 25 <= v["duration"] <= 300 and is_trailer(v["title"], film, year, israeli)]
    if not ok:
        return None
    v = min(ok, key=lambda v: (not (year and str(year) in v["title"]), bool(FOREIGN.search(v["title"])), "teaser" in v["title"].lower()))
    return dict(kind="clip", site="dm", id=v["id"], track=v["title"], url=f"https://www.dailymotion.com/video/{v['id']}")


def wikidata_trailers(films):
    """{(name, year): clip}: the official YouTube trailers Wikidata links films to. One query for all."""
    names = sorted({v for n, _ in films for v in (n, n.title(), n.capitalize(), f"The {n.title()}")})
    if not names:
        return {}
    q = """SELECT ?l ?y ?yt WHERE { VALUES ?l { %s } ?f rdfs:label ?l; wdt:P31/wdt:P279* wd:Q11424; wdt:P577 ?d; wdt:P1651 ?yt.
           BIND(YEAR(?d) AS ?y) }""" % " ".join(json.dumps(n, ensure_ascii=False) + "@en" for n in names)
    try:
        r = requests.post("https://query.wikidata.org/sparql", data=dict(query=q, format="json"), timeout=60,
                          headers={"User-Agent": "events-trailer-lookup/1.0"})
        rows = [(key_of(b["l"]["value"]), int(b["y"]["value"]), b["yt"]["value"]) for b in r.json()["results"]["bindings"]]
    except (requests.RequestException, ValueError, KeyError) as e:
        log.warning(f"sounds: Wikidata did not answer ({type(e).__name__})")
        return {}
    out = {}
    for name, year in films:
        for vid in dict.fromkeys(v for l, y, v in rows if year and abs(y - year) <= 1 and l in (key_of(name), f"the {key_of(name)}")):
            c = check_clip([("yt", vid)])
            if c and re.search(r"trailer|teaser", c["track"] or "", re.I) and not FOREIGN.search(c["track"]):
                out[(name, year)] = c
                break
    return out


def play_key(title):
    """"זינגר — התיאטרון הקאמרי" and "זינגר" are the same play."""
    return key_of(re.split(r"\s[-–—|·]\s|\s[-–—]|[-–—|·]\s", title)[0])


def act(find, name):
    hits = [t for t in find(name, country="IL", attribute="artistTerm") if same_artist(name, t.get("artistName", ""))]
    if not hits:
        return None
    genres = [t["primaryGenreName"] for t in hits if t.get("primaryGenreName")]
    t = hits[0]
    return dict(kind="artist", name=t["artistName"], genre=max(set(genres), key=genres.count) if genres else None,
                preview=t["previewUrl"], track=t.get("trackName"), url=t.get("artistViewUrl"))


def page_clips(events, deadline, workers=12):
    """{title: [clip ids on the show's page, in page order]}, site-wide videos removed."""
    gates, found, lock = defaultdict(lambda: threading.Semaphore(3)), {}, threading.Lock()

    def go(e):
        if time.time() > deadline:
            return
        with gates[urlparse(e["link"]).netloc]:
            try:
                r = requests.get(e["link"], headers=HEADERS, timeout=20)
                if r.status_code >= 500 or r.status_code in (403, 429):
                    return
                h = html.unescape(r.text).replace("\\/", "/")
            except requests.RequestException:
                return
        ids = list(dict.fromkeys([("yt", x) for x in YT.findall(h)] + [("vimeo", x) for x in VIMEO.findall(h)] +
                                 [("bunny", x) for x in BUNNY.findall(h)] + [("mp4", x) for x in BUNNY_MP4.findall(h)] +
                                 [("tiktok", x) for x in TIKTOK.findall(h)] + [("spotify", x) for x in SPOTIFY.findall(h)]))
        with lock:
            found[e["title"]] = (e["source"], ids)
    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(go, events))
    seen = Counter((src, i) for src, ids in found.values() for i in ids)
    return {t: [i for i in ids if seen[(src, i)] <= 2] for t, (src, ids) in found.items()}


OEMBED = {"yt": ("https://www.youtube.com/watch?v={}", "https://www.youtube.com/oembed"),
          "vimeo": ("https://vimeo.com/{}", "https://vimeo.com/api/oembed.json"),
          "tiktok": ("https://www.tiktok.com/{}", "https://www.tiktok.com/oembed"),
          "spotify": ("https://open.spotify.com/{}", "https://open.spotify.com/oembed")}


def check_clip(ids, title=None, strict=False):
    """The first one that exists and may be embedded, with its real title."""
    for site, vid in ids[:5]:
        if site in ("bunny", "mp4"):
            return dict(kind="clip", site=site, id=vid)
        page, api = OEMBED[site][0].format(vid), OEMBED[site][1]
        try:
            r = requests.get(api, params=dict(url=page, format="json"), headers=HEADERS, timeout=15)
            j = r.json() if r.ok else None
        except (requests.RequestException, ValueError):
            continue
        if not j or ((strict or site in ("tiktok", "spotify")) and not about(title, f"{j.get('title')} {j.get('author_name')}")):
            continue
        return dict(kind="clip", site=site, id=vid.split("/")[-1] if site == "tiktok" else vid, track=(j.get("title") or "")[:120], url=page)
    return None


def about(title, text):
    """The post names the act: the title's first two words, in either script."""
    head, words = " ".join(key_of(title or "").split()[:2]), key_of(text).split()
    n = len(head.split())
    return len(head) > 3 and any(same_artist(head, " ".join(words[i:i + n])) for i in range(len(words)))


def by_hand(titles):
    """clips.json → {title: clip}; titles: {title: style}."""
    picks, out, seen = json.loads(pathlib.Path(__file__).with_name("clips.json").read_text()), {}, {}

    def clip(url, note):
        if url not in seen:
            ids = [("yt", x) for x in YT.findall(url)] + [("vimeo", x) for x in re.findall(r"vimeo\.com/(\d+)", url)]
            tik = TIKTOK.findall(url)
            c = check_clip(ids, None) or (tik and dict(kind="clip", site="tiktok", id=tik[0].split("/")[-1], url=url)) or None
            seen[url] = c and {**c, "note": note}
            if not c:
                log.warning(f"sounds: clips.json link is gone: {url}")
        return seen[url]
    try:
        from scraper_city import jaffa_cards
        cinema = {key_of(c["title"]): c["trailer"] for c in jaffa_cards().values() if c["trailer"]} if "film" in titles.values() else {}
    except Exception as e:
        log.warning(f"sounds: Jaffa Cinema trailers: {e}")
        cinema = {}
    for t, style in titles.items():
        k = key_of(t)
        if style == "film" and k in cinema:                      # Jaffa Cinema links a trailer for each of its films
            if c := clip(cinema[k], "found"):
                out[t] = c
                continue
        show = next((v for n, v in picks["shows"].items() if re.match(re.escape(key_of(n)) + r"(?= |$)", k)), None)
        who = style == "standup" and next((u for n, u in picks["people"].items() if key_of(n) in k), None)
        c = clip(show["url"], show.get("note", "found")) if show else clip(who, "person") if who else None
        if c:
            out[t] = c
    return out


# ── Run ──────────────────────────────────────────────────────────────────────

def find_sounds(events, known, budget=240):
    """events: [{title, description, source, style, link}] one per title; known: q:… samples.
    → {key: sound or None}. Titles we ran out of time for are left out."""
    deadline = time.time() + budget
    find, out, artists = Itunes(deadline), {}, load_artists()
    cache = artists["artists"]
    todo = [e for e in events if not cache.get(artists["titles"].get(e["title"]), {}).get("preview_url")]

    pages = [e for e in todo if e["source"] in CLIP_SOURCES and (e["link"] or "").startswith("http")]
    clips = page_clips(pages, deadline)
    mixed = {e["title"] for e in pages if e["source"] in MIXED}
    with ThreadPoolExecutor(6) as ex:
        clip = dict(zip(clips, ex.map(check_clip, clips.values(), clips, [t in mixed for t in clips])))
    plays = {play_key(e["title"]): clip[e["title"]] for e in pages if e["style"] == "stage" and clip.get(e["title"])}
    films = {}
    for e in todo:
        if e["style"] in FILMS:
            t, d = e["title"], e["description"] or ""
            name = film_name(d)
            if clip.get(t) and not related(clip[t].get("track"), t, name):
                clip[t] = None
            if name and not clip.get(t):
                films[t] = (name, film_year(d), "ישראל /" in d)
    official = wikidata_trailers({(n, y) for n, y, _ in films.values()})
    with ThreadPoolExecutor(4) as ex:                    # YouTube plays in the app; Dailymotion opens its own page
        clip.update(zip(films, ex.map(lambda f: official.get(f[:2]) or trailer(*f), films.values())))
    for e in todo:
        if e["style"] == "stage" and len(play_key(e["title"])) > 3:
            clip[e["title"]] = clip.get(e["title"]) or plays.get(play_key(e["title"]))
    log.info(f"sounds: {len(todo)} titles, {sum(map(bool, clip.values()))} clips on {len(pages)} pages")

    def shared(kind, en, he, q):
        k = f"q:{q}"
        if not known.get(k):
            known[k] = out[k] = sample(find, q)
        return known[k] and {**known[k], "kind": kind, "name": en, "he": he}

    # What needs no new lookup, or a shared one, first; single names and films last.
    late = []
    try:
        for e in todo:
            t, d, style = e["title"], e["description"] or "", e["style"]
            if clip.get(t):
                out[t] = clip[t]
                continue
            names = [] if style not in MUSICAL else [n for n in billed(t, NAMED.findall(d))[:1] + (candidates(t) if style in ("indie", "jazz", "concerts", "classical") else [])
                                                      if key_of(n) not in cache]
            m = made_of(style, t, d, e["source"])
            if m:
                out[t] = shared("music", *m)
            elif names or style in FILMS:
                late.append((e, names))
            else:
                v = vibe(style, t, d, e["source"])
                out[t] = v and shared("vibe", *v)
        for e, names in late:
            t, d, s = e["title"], e["description"] or "", None
            for n in names[:2]:
                s = s or act(find, n)
            if e["style"] in FILMS and (film := film_name(d)):
                s = score_of(find, film, film_year(d))
                s = s and {**s, "kind": "music", "name": film, "score": True}
            v = None if s else vibe(e["style"], t, d, e["source"])
            out[t] = s or (v and shared("vibe", *v)) or None
    except OutOfTime:
        log.info("sounds: time is up; the rest waits for the next run")
    log.info(f"sounds: {find.n} Apple lookups, {sum(1 for k, v in out.items() if v and not k.startswith('q:'))} titles got a sound")
    return out


def styles(rows):
    """The app's own classification (api/_shape.js), so the two can never disagree."""
    js = ("import {shape} from './api/_shape.js'; let s=''; for await (const c of process.stdin) s+=c;"
          "console.log(JSON.stringify(JSON.parse(s).map(e=>shape(e).style)))")
    out = subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(rows, ensure_ascii=False), text=True,
                         capture_output=True, check=True, cwd=pathlib.Path(__file__).parent)
    return json.loads(out.stdout)


def _read(conn, redo=()):
    with conn.cursor() as cur:
        cur.execute(SCHEMA)
        if redo:
            cur.execute("DELETE FROM sounds WHERE regexp_replace(key, '^yt:', '') IN (SELECT title FROM events WHERE source = ANY(%s))", (list(redo),))
        cur.execute("""SELECT DISTINCT ON (title) title, description, source, COALESCE(source_url, ticket_url), category, subcategory, venue_name, tags
                       FROM events WHERE is_published AND duplicate_of IS NULL AND event_date >= CURRENT_DATE
                         AND NOT EXISTS (SELECT 1 FROM sounds s WHERE s.key = events.title
                                         AND (s.sound IS NOT NULL OR s.at > CURRENT_DATE - %s))
                       ORDER BY title, event_date""", (RECHECK,))
        rows = [dict(zip(("title", "description", "source", "link", "category", "subcategory", "venue_name", "tags"), r)) for r in cur.fetchall()]
        cur.execute("SELECT key, sound FROM sounds WHERE key LIKE 'q:%' AND sound IS NOT NULL")
        known = dict(cur.fetchall())
    conn.commit()
    for e, s in zip(rows, styles(rows)):
        e["style"] = s
    return rows, known


def _silent(conn, found):
    """{title: style} of what is listed and still has no clip."""
    with conn.cursor() as cur:
        cur.execute("""SELECT DISTINCT ON (title) title, description, source, category, subcategory, venue_name, tags FROM events e
                       WHERE is_published AND duplicate_of IS NULL AND event_date >= CURRENT_DATE
                         AND NOT EXISTS (SELECT 1 FROM sounds s WHERE s.key = e.title AND s.sound->>'kind' = 'clip') ORDER BY title""")
        rows = [dict(zip(("title", "description", "source", "category", "subcategory", "venue_name", "tags"), r)) for r in cur.fetchall()]
    rows = [e for e in rows if (found.get(e["title"]) or {}).get("kind") != "clip"]
    return dict(zip((e["title"] for e in rows), styles(rows)))


def _write(conn, found):
    from psycopg2.extras import Json, execute_values
    with conn.cursor() as cur:
        execute_values(cur, """INSERT INTO sounds (key, sound) VALUES %s
                               ON CONFLICT (key) DO UPDATE SET sound = EXCLUDED.sound, at = CURRENT_DATE""",
                       [(k, Json(v) if v else None) for k, v in found.items()])
    conn.commit()


def run(with_db, budget=240, redo=()):
    """Never holds a DB connection while looking things up (Neon drops idle ones)."""
    rows, known = with_db(_read, redo)
    found = find_sounds(rows, known, budget)
    hand = by_hand(with_db(_silent, found))
    found.update(hand)
    log.info(f"sounds: {len(hand)} titles from clips.json")
    if found:
        with_db(_write, found)
    if os.environ.get("YOUTUBE_API_KEY"):
        found.update(search_youtube(with_db))
    return found


def search_youtube(with_db):
    """Last resort for what is still silent: about 90 searches a day (see youtube.py).
    A key "yt:<title>" remembers a search that found nothing for 30 days."""
    import youtube
    silent, old = with_db(_unsearched)
    try:
        found = youtube.recheck(old) if old else {}
    except Exception as x:
        log.warning(f"youtube: recheck failed: {type(x).__name__}")
        found = {}
    for t, c in youtube.search(silent).items():
        found[t if c else f"yt:{t}"] = c
    if found:
        with_db(_write, found)
    return found


def _unsearched(conn):
    with conn.cursor() as cur:
        cur.execute("""SELECT title, (array_agg(description ORDER BY length(description) DESC NULLS LAST))[1], min(source), min(category), min(subcategory),
                              min(venue_name), count(*), min(event_date)::text
                       FROM events e WHERE is_published AND duplicate_of IS NULL AND event_date >= CURRENT_DATE
                         AND NOT EXISTS (SELECT 1 FROM sounds s WHERE (s.key = e.title AND s.sound IS NOT NULL)
                                                                   OR (s.key = 'yt:' || e.title AND s.at > CURRENT_DATE - 30)) GROUP BY title""")
        rows = [dict(zip(("title", "description", "source", "category", "subcategory", "venue_name", "dates", "first"), r)) for r in cur.fetchall()]
        # YouTube asks that stored titles be refreshed within 30 days.
        cur.execute("SELECT key, sound FROM sounds WHERE sound->>'via' = 'search' AND at < CURRENT_DATE - 25")
        old = dict(cur.fetchall())
    artists = load_artists()
    rows = [e for e in rows if not artists["artists"].get(artists["titles"].get(e["title"]), {}).get("preview_url")]
    for e, s in zip(rows, styles(rows)):
        e["style"] = s
    return rows, old


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    p = argparse.ArgumentParser()
    p.add_argument("--budget", type=float, default=900)
    p.add_argument("--redo", default="", help="comma-separated source ids to look up again")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--out", help="also write what was found to a JSON file")
    a = p.parse_args()
    from refresh_all import with_db
    if a.dry_run:
        rows, known = with_db(_read)
        found = find_sounds(rows, known, a.budget)
    else:
        found = run(with_db, a.budget, [x for x in a.redo.split(",") if x])
    if a.out:
        json.dump(found, open(a.out, "w"), ensure_ascii=False, indent=0)
