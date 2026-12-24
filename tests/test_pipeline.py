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
print("pipeline tests pass")
