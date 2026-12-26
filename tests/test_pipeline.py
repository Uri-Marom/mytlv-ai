"""python3 tests/test_pipeline.py — no network, no database."""
import pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from datetime import date
from enrich import candidates, same_artist
from refresh_all import _clean, _norm, _sane_prices
from dedupe import find_duplicates
from scraper_goout import _prices


def ev(**k):
    return dict(dict(id=1, source="tickchak", title="A", venue_name="Barby", event_date="2027-01-01", start_time="21:00",
                     subcategory="live", tags=[], image_url=None, ticket_url=None, description="", price_max=None), **k)


# Artist matching works across scripts and refuses lookalikes
assert same_artist("אביתר בנאי", "Eviatar Banai")
assert same_artist("מיקה דוארי", "Mika Doari")
assert not same_artist("Spell", "Nina Simone")
assert not same_artist("ענבר חצרוני", "Danny Gilboa")
assert not same_artist("תמיר לוי", "Tamir Gal")
assert candidates("ערב מחווה לסטינג") == []
assert candidates("Yosef K השקת אלבום")[0] == "Yosef K"

# Text and prices
assert _clean("party \ud83d") == "party"
assert _clean("party \U0001f389") == "party \U0001f389"
assert _sane_prices(40, 1986) == (40, None)
assert _sane_prices(80, 120) == (80, 120)
assert _prices({"Tickets": [{"Title": "", "Price": 200, "Active": True}]}) == (None, None)
assert _prices({"Tickets": [{"Title": "Early", "Price": 60}, {"Title": "Late", "Price": 90}]}) == (60, 90)

# A street address gives way to the club named in the title
n = _norm(dict(source_id="1", title="SATURDAY GOAT", venue_name="Rothschild Boulevard", event_date=date(2027, 1, 2)), "x")
assert n["venue_name"] == "GOAT TLV"

# Two films in two halls at the same hour are two events
a = ev(id=1, source="cinematheque", title="וולקנו", venue_name="Tel Aviv Cinematheque")
b = ev(id=2, source="secret_tel_aviv", title="Surf Nazis Must Die", venue_name="Tel Aviv Cinematheque")
assert find_duplicates([a, b])[0] == {}
assert find_duplicates([ev(id=1, source="venue_barby", title="טונה"), ev(id=2, title="טונה", start_time="20:30")])[0] == {2: 1}
# Indie sources
from scraper_indie import SCRAPERS, _in_tel_aviv, _ld, _local, _wix_events, genre_tags
from refresh_all import SOURCES
import scraper_classical as _cls
from venues import canonical_venue
assert {s["id"] for s in SOURCES if s.get("indie")} == {k for k in SCRAPERS if k not in _cls.SHOPS}
assert {s["id"] for s in SOURCES if s.get("classical")} == set(_cls.SCRAPERS)
assert f"{_local('2026-12-25T21:00:48.000Z'):%H:%M}" == "23:00"      # UTC → Israel
assert f"{_local('2026-12-25T22:30'):%H:%M}" == "22:30"              # already local
assert genre_tags("12 hours RAVE") == ["Techno"] and "Mainstream" in genre_tags("סילבסטר מיינסטרים")
assert not _in_tel_aviv({"latitude": 31.046, "longitude": 34.85})
assert [e["title"] for e in _wix_events({"a": [{"scheduling": {}, "title": "x"}]})] == ["x"]
assert len(_ld('<script type="application/ld+json">[{"@type":"Event"}]</script>')) == 1
# Big stages and Eventer
from scraper_indie import NOT_TLV, SKIP_RE
from scraper_stages import SCRAPERS as STAGES, _day, _local_time
assert {s["id"] for s in SOURCES if s.get("stages")} == set(STAGES)
assert f"{_local_time('2027-01-02 22:00'):%H:%M}" == "22:00"          # Eventer: already local
assert f"{_local_time('2027-01-02T20:00:00.000Z'):%H:%M}" == "22:00"
assert _day(f"{date.today():%d.%m}") == date.today()
assert SKIP_RE.search("לונדון כן מחכה לי עם ד\"ר אפי זיו 2026/7") and SKIP_RE.search("מנוי זהב")
assert not SKIP_RE.search("קצר על הבר #28") and not SKIP_RE.search("הבוק-קלאב של בית אריאלה")
assert NOT_TLV.search("זאפה הרצליה") and NOT_TLV.search("תיאטרון היהלום רמת גן")
assert not NOT_TLV.search("תיאטרון האנגר גשר- אילת 11 תא-יפו") and not NOT_TLV.search("נמל יפו")
# Barby's old address now belongs to The Place
assert canonical_venue("Kibbutz Galuyot Rd 52, Tel Aviv-Yafo")["name"] == "The Place TLV"
assert canonical_venue("Barby")["name"] == "Barby"
assert canonical_venue("The Placebo Tribute") is None
# Teder: the player's 00:00 isn't the start time, and Rafi is its own room
from scraper_venues import _teder_when
assert _teder_when(["00:00", "00:00", "443", "24.12.26", "22:00", "רפי", "Share"]) == (date(2026, 12, 24), "22:00", "Rafi")
assert _teder_when(["00:00", "24.12.2026", "Share"]) == (date(2026, 12, 24), None, None)
assert canonical_venue("ענן רחוב רענן 36")["name"] == "Anan Records" and canonical_venue("רענן 12") is None
# Hand-picked nights are complete and at known venues
import json, pathlib
for e in json.loads((pathlib.Path(__file__).parent.parent / "handpicked.json").read_text()):
    assert e["title"] and date.fromisoformat(e["date"]) and canonical_venue(e["venue"]), e
from enrich import candidates
assert candidates("טריו סיטקובצקי (בריטניה)") == ["סיטקובצקי"] and "המחלקה" not in candidates("מועדון הג'אז - המחלקה")
import sounds
assert sounds.made_of("concerts", "המחווה לפינק פלויד", "")[0] == "Pink Floyd"
assert sounds.made_of("jazz", "Some Trio", "influences: Bach") is None and sounds.made_of("talks", "Mozart", "") is None
assert sounds.vibe("indie", "Unknown Band", "techno, jazz") is None and sounds.vibe("standup", "x", "") is None
assert sounds.film_name("בימוי: טרי גיליאם 12 קופים | TWELVE MONKEYS אסיר רדוף") == "TWELVE MONKEYS"
ok = sounds.is_trailer
assert ok("The Lobster (2015) Trailer", "The Lobster", 2015) and ok("12 Monos (Twelve Monkeys) |1995| - Trailer español", "TWELVE MONKEYS", 1995)
assert ok("Mad Max- Fury Road Trailer (2015)", "MAD MAX: FURY ROAD", 2015) and ok("Her Love Boils Bathwater | Trailer 1", "Her Love Boils Bathwater", None)
for bad in [("Three Wishes | movie | 2026 | Official Trailer", "Wishes", 2026), ("97 Minutes 2023 Trailer", "97", 2023), ("The Sender trailer", "Sender", 2026),
            ("Drag Duel | show | 2026 | S4 | Official Trailer", "Drag", 2026), ("All The Fires Trailer", "THE FIRES", 2025), ("Wicked Wicked (1973) ~ Trailer", "Wicked", None)]:
    assert not ok(*bad), bad
assert not ok("Gabriella | movie | 2026 | Official Trailer", "Gabriella", 2026, israeli=True)
assert sounds.made_of("concerts", "להב שני מנצח על החמישית של מהלר", "מנדלסון", "venue_ipo")[0] == "Mahler"
assert not sounds.related("OFFICIAL TRAILER | Van Gogh & Japan (2019)", "העורב הלבן", "The White Crow") and sounds.related("Umberto D Trailer", "אומברטו דה", "Umberto D")
assert sounds.billed("תומר צימרמן – מופע להקה", ["Tomer Zimmerman"]) and not sounds.billed("פסטיבל רגאיי", ["The Rootsters"])
assert sounds.vibe("concerts", "אמיר דדון והפילהרמונית", "", "venue_ipo") is None
assert sounds.about("אודי כגן", "אודי כגן - מכור לקניות") and not sounds.about("אושר כהן - מנורה", "Agam Buhbut")
assert sounds.VIMEO.findall('data-vimeo-desktop="https://vimeo.com/1251299128" data-vimeo-mobile="https://vimeo.com/1251299635"') == ["1251299128"]
assert not sounds.about("מוצרט הנשגב", "אלי פיניש") and not sounds.about("נפגשים על הדשא סילבסטר! בר גיורא", '"שתי גדות" - הסבירות הוציאה רבבות לרחובות')
import youtube
def _vid(title, channel="", desc="", dur="PT1M"): return {"snippet": dict(title=title, channelTitle=channel, description=desc), "status": {"embeddable": True}, "contentDetails": {"duration": dur}}
_play = dict(title="הביתה", style="stage", venue_name="Habima Theatre", description="מאת דנה לוי", dates=1)
assert youtube.score(_play, _vid("הביתה - הטריילר הרשמי - תיאטרון הבימה")) and not youtube.score(_play, _vid("הביתה - שיר חדש", "זמר אחר"))
assert not youtube.score(_play, _vid("בית בובות - הטריילר - תיאטרון הבימה")) and not youtube.score(_play, _vid("הביתה - תיאטרון הבימה", dur="PT2H"))
_comic = dict(title="דניאל סטיופין – מופע קומי יחיד", style="stage", venue_name="Tzavta", description="", dates=1)
assert youtube.score(_comic, _vid("דניאל סטיופין סטנדאפ")) and not youtube.score(_comic, _vid("ראיון עם דניאל סטיופין על סטנדאפ"))
assert youtube.raw_name("שלמה ארצי -בבארבי") == "שלמה ארצי" and youtube.raw_name("ג׳ימבו ג׳יי - מופע להקה") == "ג׳ימבו ג׳יי"
import scraper_city
def _city(title, **kw): return scraper_city.city_event({"Title": title, "TlvStartDate": "07.01.27, 00:00", "TlvEndDate": "09.01.27, 00:00", "ListItemID": "1", "WebID": "w", "ListID": "l", **kw}, today=__import__("datetime").date(2026, 12, 26))
assert [str(r["event_date"]) for r in _city("יריד פשפשוק")] == ["2027-01-07", "2027-01-08", "2027-01-09"] and _city("יריד פשפשוק")[0]["start_time"] is None
assert not _city("התמודדות עם ירידה בשמיעה") and not _city("סיור עגלות") and not _city("ערב שירה בציבור") and not _city("סדנת סיפורים") and not _city("יריד", TlvAudienceId="1;15")
assert scraper_city.kind_of("הסלון הספרותי מארח")[0] == "book" and scraper_city.kind_of("סיור קלאסי")[0] == "tour" and scraper_city.kind_of("סינמה ברכאת")[0] == "film"
import dedupe as _dd
def _film(v): return dict(id=1, source="x", title="ואהבת", description="", category="cultural", subcategory="film", venue_name=v, event_date="2026-12-27", start_time="17:30", end_time=None, tags=["Film"], price_min=None, image_url=None, ticket_url=None)
assert not _dd.is_duplicate(_film("Lev Tel Aviv"), _film("Tel Aviv Cinematheque"))
import booking
assert [booking.place_name(x) for x in ("עפריט, השיפודייה החדשה של יוסי שטרית, נפתחה בתל אביב", "קבוצת קיסו תפתח את NIGHT OFFICE במלון פלטין בתל אביב", 'אסף גרניט פתח את "ויוי", חנות פרחים', "מסעדת פריים נפתחה במשכן חדש")] == ["עפריט", "NIGHT OFFICE", "ויוי", "פריים"]
assert booking.key(booking.place_name("מסעדת השף הכשרה ARC נפתחה במלון The Jaffa ביפו")) == "arc"
_mv = booking.attach([dict(type="opening", title="עפריט, השיפודייה, נפתחה בתל אביב"), dict(type="coming", title="קבוצת קיסו תפתח את NIGHT OFFICE במלון"), dict(type="opening", title="בורקס פרישמן נפתח בפינת פרישמן"), dict(type="closing", place="X")],
                     {"1": ("עפריט", "tlv", True), "2": ("קיסו", "tlv", True), "3": ("NIGHT OFFICE", "tlv", False)}, {})
assert _mv[0]["book"].endswith("/1") and "book" not in _mv[1] and _mv[2]["walkin"] and _mv[3] == dict(type="closing", place="X")      # not by the owner's name, not before it is live
import scraper_classical as _cl
assert _cl.bravo_sessions('<a data-seance-id="1" data-city="ירושלים" data-date-day="2027-01-24"><span>24.01 &middot; 20:00</span></a><a data-seance-id="2" data-city="תל אביב-יפו" data-date-day="2027-01-26"><span>26.01 &middot; 20:00</span><span data-hall="היכל התרבות"></span><span class="x-session-price">116 </span>') == [("2", __import__("datetime").date(2027, 1, 26), "20:00", "היכל התרבות", 116)]
assert _cl._music("ים רביב", "גיטרה ופסנתר")[0] == "live" and _cl._music("אוריין לבנת טריו", "ג'אז")[0] == "jazz" and _cl._music("שלישיית עתר", "ג'אז וברהמס")[0] == "classical"
import scraper_indie as _in
assert _in.TLV_HALLS.search('מוזיאון ת"א - אולם רקנאטי') and not _in.TLV_HALLS.search("אודיטוריום - היכל התרבות ראשון לציון") and not _in.TLV_HALLS.search("אולם רפפורט")
import around as _ar, booking as _bk
assert _ar.book_link("[x](http://ontopo.co.il/45578355?source=happyTLV) [y](https://tabitisrael.co.il/a)") == "https://ontopo.co.il/45578355"
_p = _ar.tabit([{"name": "א", "book": "https://tabitisrael.co.il/x/create-reservation?step=search&orgId=" + "a" * 24}, {"name": "ב"}, {"name": "ג", "book": "https://ontopo.co.il/g"}, {"name": "ד"}], {"tabit": {"ב": "b" * 24, "ג": "c" * 24}, "book": {}})
assert [(x.get("tabit", "")[:1], bool(x.get("book"))) for x in _p] == [("a", False), ("b", False), ("", True), ("", False)]
_m = _bk.attach([{"type": "opening", "place": "OKU"}, {"type": "opening", "place": "ZZ"}], {}, {"check": {"OKU": "https://tabitisrael.co.il/site/oku"}})
assert _m[0].get("check") and not _m[0].get("book") and not _m[1].get("check")
from scraper_sta import _STA_DATE, _expand, _kind_of, _nights, _sta_date
assert _sta_date(_STA_DATE.search("Thu 31 December 2026")) == date(2026, 12, 31)
assert _sta_date(_STA_DATE.search("Wed 31 December 2026")) is None          # last year's page
assert _sta_date(_STA_DATE.search("Fri 1 January 2026"), date(2026, 12, 26)) == date(2027, 1, 1)      # their pages keep this year's number
assert _sta_date(_STA_DATE.search("Tue 3 August 2026"), date(2026, 12, 26)) is None
_d = date(2026, 12, 25)
assert _nights(_d, date(2026, 12, 26), "10:00", "16:00") == [_d, date(2026, 12, 26)]                       # a market on two days
assert _nights(date(2026, 12, 31), date(2027, 1, 1), "22:00", "06:00") == [date(2026, 12, 31)]           # one night that ends in the morning
assert len(_nights(_d, date(2027, 3, 1), "10:00", "16:00")) == 1 and _nights(_d, None, None, None) == [_d]
_page = dict(source_id="fair-park-hatachana", title="Fair", description="", category="market", subcategory="crafts", sta_category="", event_date="2026-12-25", last="2026-12-26",
             start_time="10:00", end_time="16:00", venue_name="Park Hatachana", venue_address=None, image_url=None, ticket_url=None, source_url="", price_min=None, price_max=None)
assert [(str(e.event_date), e.source_id) for e in _expand(_page, _d)] == [("2026-12-25", "fair-park-hatachana"), ("2026-12-26", "fair-park-hatachana-2026-12-26")]
assert [str(e.event_date) for e in _expand(_page, date(2026, 12, 26))] == ["2026-12-26"]                    # the second day is not lost once the first is over
assert _kind_of(["israeli-musicians", "live-music"], "Rita") == ("music", "live") and _kind_of(["meetups", "sceening"], "The End of Oak Street") == ("cultural", "film")
assert _kind_of(["live-music", "meetups"], "Sound Meditation with Darwish") == ("cultural", "general") and _kind_of(["parties"], "GAZE DAYS") == ("music", "dj-set") and _kind_of([], "Vintage Market")[0] == "market"
assert not _expand({**_page, "sta_category": "meetups workshop"}, _d) and _expand({**_page, "title": "Liam Golan", "sta_category": "live-music"}, _d)
assert not _expand({**_page, "title": "Puppet show for families"}, _d) and not _expand({**_page, "venue_name": "Cinema City Glilot"}, _d)
def _ev(i, src, title, at): return dict(id=i, source=src, title=title, description="", category="music", subcategory="live", venue_name="Heichal HaTarbut", event_date="2026-12-27", start_time=at, price_max=None, image_url=None, ticket_url=None, tags=[])
_mahler = [_ev(1, "secret_tel_aviv", "Mahler Symphony No. 2", "20:00"), _ev(2, "venue_ipo", "להב שני מנצח על מהלר", "20:00")]
assert find_duplicates(_mahler)[0] == {1: 2}
assert find_duplicates([*_mahler, _ev(3, "tickchak", "אביב גפן", "20:00")])[0] == {}          # two halls at once: cannot tell which
from datetime import datetime, timezone
import scraper_instagram as ig
_e = dict(title="Trio", date="2026-12-31", weekday="Thursday", start="21:00", venue="", kind="jazz", about="", price=-1, ticket="", clear=True)
assert ig.sane(_e, date(2026, 12, 26)) and not ig.sane({**_e, "weekday": "Friday"}, date(2026, 12, 26))          # flyer says Friday, date says Thursday
assert not ig.sane({**_e, "clear": False}, date(2026, 12, 26)) and not ig.sane({**_e, "date": "2025-12-31", "weekday": ""}, date(2026, 12, 26)) and not ig.sane({**_e, "date": "soon"}, date(2026, 12, 26))
_x = ig.to_event(_e, "9", "https://www.instagram.com/p/x/", {"user": "k", "venue": "Jazz Kissa"})
assert (_x["venue_name"], _x["start_time"], _x["price_min"], _x["subcategory"]) == ("Jazz Kissa", "21:00", None, "jazz")
assert ig.to_event({**_e, "venue": "Barby", "start": "late", "price": 0}, "9", "", {"user": "k", "venue": "Jazz Kissa"})["venue_name"] == "Barby"
assert ig.pictures({"media_type": "VIDEO", "media_url": "v.mp4", "thumbnail_url": "t.jpg"}) == ["t.jpg"] and ig.pictures({"media_type": "VIDEO"}) == []
from scraper_indie import _jazz_calendar
_j = _jazz_calendar('<section><div><h2>26 בדצמבר</h2></div><article><h3>Trio</h3><span>21:00</span><p>Jazz Kissa — תל אביב</p></article><article><h3>Duo</h3><p>מועדון — חיפה</p></article></section>')
assert [(x["title"], x["venue_name"], x["start_time"], x["event_date"].day) for x in _j] == [("Trio", "Jazz Kissa", "21:00", 26)]
from scraper_culture import synopsis as _syn
_plot = "A long enough paragraph that tells what the film is about, more or less. "
assert _syn(["Cannes 2026", _plot, "100 דקות, צרפתית, כתוביות בעברית ובאנגלית וגם עוד משהו ארוך מאוד כדי לעבור את הסף"]) == _plot.strip()
assert _syn([_plot * 20], 200) == (_plot * 2).strip() and _syn([]) == ""
print("pipeline tests pass")
import soldout as _so
_e = {"_id": "1", "jsonLdData": [{"availability": "https://schema.org/SoldOut"}]}
def _fake(pages): return lambda u: next(v for k, v in pages.items() if k in u)
assert _so.ask("https://tickets.cameri.co.il/order/7", _fake({"/api/presentations/7": '{"presentation":{"soldout":1}}'})) is True
assert _so.ask("https://lessin.pres.global/eWeb/event/8", _fake({"/api/presentations/8": '{"presentation":{"soldout":0}}'})) is False
assert _so.ask("https://tickets.cameri.co.il/order/7", _fake({"/api": "<html>"})) is None           # no answer is not "on sale"
assert _so.eventer(_e) is True and _so.eventer({"totalRemaining": 0, "jsonLdData": []}) is True and _so.eventer({"totalRemaining": -1, "jsonLdData": []}) is None
assert _so.offers(["https://schema.org/SoldOut", "https://schema.org/InStock"]) is False             # one round sold out, another open
assert _so.shop("https://www.eventer.co.il/abc") and not _so.shop("https://example.com/x") and not _so.shop(None)
print("sold-out tests pass")
