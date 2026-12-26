"""
mytlv.ai — Canonical Tel Aviv venue registry.

One entry per real-world venue. Every scraper's raw venue string (English,
Hebrew, or a street address from a ticketing site) is mapped onto one of these
via `canonical_venue()`, so the same club gets the same `venue_name` across
sources. That matters because api/events.js deduplicates by date + venue_name.

Fields
  name     canonical display name (what lands in events.venue_name)
  hood     neighborhood
  kind     primary venue style — the basis for the "filter by venue style" UI:
             concert_hall    · ticketed stage, 300+ capacity (Barby, Zappa, Hangar 11)
             live_bar        · small stage inside a bar (Levontin 7, Ozen, Hoodna)
             jazz_club       · jazz-first room (Shablul, Beit Haamudim, Amama)
             underground_club· techno/house/electronic, DJ-led (Gagarin, Room 48, Art Club)
             mainstream_club · commercial/hip-hop/pop party lines (Jimmy Who, Moonchild, Cappella)
             bar_dj          · bar that becomes a dance floor (Sputnik, Kuli Alma, Teder)
             open_air        · beach / rooftop / park (Shalvata, Hilton Bay'z, Yarkon Park)
             arena           · 2,000+ — big concerts (Menora, Expo, Heichal HaTarbut)
             culture_space   · theatre, fringe, art spaces (Tmuna, Tzavta, Beit Radical)
             comedy_club     · stand-up rooms
  vibes    extra descriptive tags (multi-select later)
  size     intimate (<200) · mid (200–1,000) · large (1,000+)
  aliases  lowercase substrings matched against the raw venue/address string
  also     words that should find it in search but don't identify it (Rafi is
           part of Teder)
  ig       Instagram handle (where the venue actually announces things)

Sourcing (Nov 2026): Time Out Israel, Secret Tel Aviv, Culture Trip, RA club
directory, Instagram hashtag captions (#telavivnightlife, #telavivjazz,
#telavivtechno, #telavivlivemusic, "הופעות תל אביב", "מסיבה תל אביב"), and
which venues actually have upcoming listings on go-out.co and Tickchak.
"""
import re

VENUES = [
    # ── Concert halls / live stages ──────────────────────────────────────────
    dict(name="Barby", hood="Jaffa Port", kind="concert_hall", size="mid",
         vibes=["rock", "israeli", "indie"], ig="barby.tlv",
         aliases=["barby", "בארבי"]),
    # Barby's old building; Barby itself moved to Jaffa Port.
    dict(name="The Place TLV", hood="South TLV", kind="underground_club", size="mid",
         vibes=["trance", "techno"], ig=None,
         aliases=["the place tlv", "the place @ the place", "kibbutz galuyot rd 52", "קיבוץ גלויות 52"]),
    dict(name="Zappa Tel Aviv", hood="Midtown", kind="concert_hall", size="mid",
         vibes=["israeli", "seated"], ig="zappa_club",
         aliases=["zappa", "זאפה", "midtown"]),
    dict(name="Hangar 11", hood="Tel Aviv Port", kind="concert_hall", size="large",
         vibes=["israeli", "international", "electronic"], ig="hangar11tlv",
         aliases=["hangar 11", "האנגר 11", "yordei ha-sira st 1", "yordi hasira"]),
    dict(name="Reading 3", hood="Tel Aviv Port", kind="concert_hall", size="mid",
         vibes=["israeli", "electronic"], ig="reading3tlv",
         aliases=["reading 3", "reading3", "רדינג 3", "רידינג 3", "reading st 3"]),
    dict(name="Gray Tel Aviv", hood="City Center", kind="concert_hall", size="mid",
         vibes=["israeli", "seated", "tribute"], ig="grayclub.il",
         aliases=["gray tel aviv", "גריי תל אביב", "גריי - תל אביב", "grayclub"]),
    dict(name="Duplex", hood="Montefiore", kind="concert_hall", size="mid",
         vibes=["israeli", "mainstream"], ig="duplex.tlv",
         aliases=["duplex", "דופלקס", "ha'shakh st", "hashah 10"]),
    dict(name="Mojo Studios", hood="South TLV", kind="concert_hall", size="intimate",
         vibes=["rock", "indie"], ig=None,
         aliases=["mojo studios", "אולפני המוג'ו", "המוג'ו"]),
    dict(name="HaEzor (The Zone)", hood="South TLV", kind="live_bar", size="intimate",
         vibes=["rock", "funk", "jam"], ig="haezor_club",
         aliases=["haezor", "האזור", "the zone", "harechev 13", "ha-rekhev st 13", "הרכב 13"]),

    # ── Live bars ────────────────────────────────────────────────────────────
    dict(name="Levontin 7", hood="Florentin", kind="live_bar", size="intimate",
         vibes=["indie", "experimental", "electronic"], ig="levontin7",
         aliases=["levontin 7", "levontin7", "לבונטין 7", "levontin st 7"]),
    dict(name="Ozen Bar", hood="City Center", kind="live_bar", size="intimate",
         vibes=["indie", "jazz", "singer-songwriter"], ig="ozentlv",
         aliases=["ozen", "אוזן", "king george st 48 ozen"]),
    dict(name="Hoodna Bar", hood="Florentin", kind="live_bar", size="intimate",
         vibes=["afrobeat", "funk", "jam"], ig="hoodna.bar",
         aliases=["הודנא", "hoodna", "הודנה"]),
    dict(name="Cuckoo's Nest", hood="Jaffa", kind="live_bar", size="intimate",
         vibes=["experimental", "folk", "vintage"], ig="cuckoosnestjaffa",
         aliases=["cuckoo", "קן הקוקיה"]),

    # ── Jazz ─────────────────────────────────────────────────────────────────
    dict(name="Shablul Jazz", hood="Tel Aviv Port", kind="jazz_club", size="intimate",
         vibes=["jazz"], ig="shabluljazz",
         aliases=["shablul", "שבלול"]),
    dict(name="Beit Haamudim", hood="Nahalat Binyamin", kind="jazz_club", size="intimate",
         vibes=["jazz", "nightly"], ig="beithaamudim",
         aliases=["beit haamudim", "beit ha'amudim", "בית העמודים"]),
    dict(name="Amama Jazz", hood="Florentin", kind="jazz_club", size="intimate",
         vibes=["jazz"], ig="amama_jazzroom",
         aliases=["amama", "אמאמא", "אממה ג'אז", "khatserim 15", "חצרים 15"]),
    dict(name="Jazz Kissa", hood="Florentin", kind="jazz_club", size="intimate",
         vibes=["jazz", "listening-bar", "vinyl"], ig="jazzkissa.telaviv",
         aliases=["jazz kissa", "jazzkissa", "kissa jazz", "קיסה", "ג'אז קיסה"]),

    # ── Underground / electronic clubs ───────────────────────────────────────
    dict(name="Gagarin", hood="Florentin", kind="underground_club", size="mid",
         vibes=["techno", "trance", "psytrance"], ig="gagarin_tlv",
         aliases=["gagarin", "גגרין", "kibbutz galuyot rd 13", "salame 46"]),
    dict(name="Room 48", hood="City Center", kind="underground_club", size="mid",
         vibes=["techno", "house", "disco"], ig="room48tlv",
         aliases=["room 48", "room48", "bootleg", "king george st 48", "king george 48"]),
    dict(name="Art Club", hood="Florentin", kind="underground_club", size="mid",
         vibes=["techno", "house", "trance"], ig="artclubtlv",
         aliases=["art club", "ארט קלאב", "hazerem st 9", "hashah 9", "haze'rem"]),
    dict(name="Haoman 17", hood="Florentin", kind="underground_club", size="large",
         vibes=["techno", "trance", "big-room"], ig="haoman17",
         aliases=["haoman 17", "haoman17", "האומן 17", "abarbanel st 88", "abarbanel 88", "abarbanel st 90"]),
    dict(name="Collabo", hood="Jaffa", kind="underground_club", size="mid",
         vibes=["techno", "art", "performance"], ig="collabo_tlv",
         aliases=["collabo", "קולאבו", "derekh ben-zvi 47", "derech ben tsvi 47", "ben zvi 47", "דרך בן צבי 47"]),
    dict(name="Audiophil", hood="Florentin", kind="underground_club", size="intimate",
         vibes=["house", "hi-fi", "dj-school"], ig="theaudiophil",
         aliases=["audiophil", "audio phil", "האודיופיל", "אודיופיל", "hatnufa st 7", "התנופה 7"]),
    dict(name="Sexy Fish", hood="Nahalat Binyamin", kind="underground_club", size="intimate",
         vibes=["house", "acid", "techno"], ig="sexyfish.tlv",
         aliases=["sexy fish"]),
    dict(name="Hameretz 2", hood="Kiryat HaMelacha", kind="culture_space", size="mid",
         vibes=["emerging-artists", "live", "theatre", "parties"], ig="hameretz2",
         aliases=["hameretz 2", "hameretz2", "המרץ 2", "המרץ2", "shvil hameretz 2", "שביל המרץ 2"]),
    dict(name="Radio EPGB", hood="City Center", kind="underground_club", size="intimate",
         vibes=["indie", "electronic", "eclectic"], ig="radio_epgb",
         aliases=["radio epgb", "radio e.p.g.b", "shadal 7", "shadal st 7"]),
    dict(name="Alphabet", hood="Rothschild", kind="underground_club", size="intimate",
         vibes=["house", "techno"], ig="alphabet_tlv",
         aliases=["alphabet", "ahad ha'am 54", "ahad haam st 54"]),
    dict(name="Breakfast Club", hood="Rothschild", kind="underground_club", size="intimate",
         vibes=["techno", "house", "after-hours"], ig="breakfastclubtlv",
         aliases=["breakfast club", "rothschild 6", "rotschild boulevard 6", "rothschild blvd 6", "rothschild boulevard 6"]),
    dict(name="Schalter", hood="Rothschild", kind="underground_club", size="intimate",
         vibes=["techno", "house"], ig=None,
         aliases=["schalter"]),
    dict(name="FOMA", hood="Tel Aviv", kind="underground_club", size="intimate",
         vibes=["electronic", "digital-art", "lounge"], ig="foma.tlv",
         aliases=["foma", "פומה", "hatnufa st 6", "התנופה 6"]),
    dict(name="Cloud Space", hood="Tel Aviv", kind="underground_club", size="intimate",
         vibes=["electronic", "art"], ig="cloudspacetlv",
         aliases=["cloud space", "cloudspace", "שוקן 27", "shocken 27", "shoken 27"]),

    # ── Mainstream clubs & party lines ───────────────────────────────────────
    dict(name="Jimmy Who", hood="Rothschild", kind="mainstream_club", size="mid",
         vibes=["mainstream", "hip-hop"], ig="jimmywhotlv",
         aliases=["jimmy who", "jimmywho", "rothschild blvd 24", "שדרות רוטשילד 24", "rothschild 24"]),
    dict(name="GOAT TLV", hood="Rothschild", kind="mainstream_club", size="mid",
         vibes=["mainstream", "hip-hop"], ig="goat.tlv",
         aliases=["goat"]),
    dict(name="John Doe", hood="Rothschild", kind="mainstream_club", size="intimate",
         vibes=["mainstream"], ig="johndoe.tlv",
         aliases=["john doe", "rothschild blvd 19"]),
    dict(name="Hive", hood="Rothschild", kind="mainstream_club", size="intimate",
         vibes=["rooftop", "house", "24+"], ig="hive.tlv",
         aliases=["hive", "rothschild blvd 33", "rothschild 33", "menta"]),
    dict(name="Rabbit", hood="Rothschild", kind="mainstream_club", size="intimate",
         vibes=["mainstream"], ig=None,
         aliases=["rabbit", "rothschild blvd 14"]),
    dict(name="Moonchild", hood="Tel Aviv Port", kind="mainstream_club", size="large",
         vibes=["mainstream", "big-room", "international-djs"], ig="moonchild.tlv",
         aliases=["moonchild", "moon child", "מון צ׳ילד", "מון צ'ילד", "hangar 23"]),
    dict(name="Cappella", hood="Sarona", kind="mainstream_club", size="mid",
         vibes=["mainstream", "temple"], ig="cappella.tlv",
         aliases=["cappella", "capella", "haarba'a st 28"]),
    dict(name="ZUZU TLV", hood="Montefiore", kind="mainstream_club", size="mid",
         vibes=["mainstream"], ig="zuzu.tlv",
         aliases=["zuzu", "tversky st 14"]),
    dict(name="Poupée", hood="Yehuda Halevi", kind="mainstream_club", size="intimate",
         vibes=["mainstream", "techno"], ig="poupee.tlv",
         aliases=["poupee", "poupée", "יהודה הלוי 46"]),
    dict(name="Panda TLV", hood="Nahalat Binyamin", kind="mainstream_club", size="intimate",
         vibes=["mainstream"], ig=None,
         aliases=["panda", "nahalat binyamin st 52"]),
    dict(name="Lost & Found", hood="South TLV", kind="mainstream_club", size="mid",
         vibes=["mainstream", "hip-hop"], ig=None,
         aliases=["lost & found", "lost and found", "kibbutz galuyot rd 47", "קיבוץ גלויות 47"]),
    dict(name="Noor Gallery", hood="Jaffa", kind="mainstream_club", size="mid",
         vibes=["30+", "gallery"], ig="noorjaffa",
         aliases=["noor", "the gallery", "pinkhas ben ya'ir st 5"]),
    dict(name="Gallery TLV", hood="South TLV", kind="mainstream_club", size="mid",
         vibes=["mainstream"], ig=None,
         aliases=["gallery tlv", "yegi'a kapayim st 10"]),
    dict(name="Beit Panorama", hood="South TLV", kind="mainstream_club", size="mid",
         vibes=["mainstream"], ig=None,
         aliases=["beit panorama", "panorama", "derekh ben-zvi 84"]),
    dict(name="Emesh", hood="Rothschild", kind="bar_dj", size="intimate",
         vibes=["mainstream", "party-bar"], ig="emesh.tlv",
         aliases=["emesh", "אמש", "lilienblum st 30", "lilienblum 30"]),

    dict(name="4Tres", hood="Tel Aviv", kind="underground_club", size="mid",
         vibes=["techno", "rave"], ig=None,
         aliases=["4tres", "moshe maor st 3"]),

    # ── Bars with DJs ────────────────────────────────────────────────────────
    dict(name="Kuli Alma", hood="Rothschild", kind="bar_dj", size="mid",
         vibes=["electronic", "art", "live"], ig="kulialma",
         aliases=["kuli alma", "kulialma", "כולי עלמא", "mikve israel st 10", "mikve israel 10"]),
    dict(name="Teder", hood="Florentin", kind="bar_dj", size="mid",
         vibes=["radio", "indie", "outdoor"], ig="teder.fm",
         aliases=["teder", "teder.fm", "התדר", "תדר", "beit romano", "בית רומנו", "derech jaffa 9", "דרך יפו 9"]),
    # Teder's club room inside Beit Romano — kept separate so a Rafi party and
    # a Teder courtyard show on the same night don't dedup into one.
    dict(name="Rafi", hood="Florentin", kind="underground_club", size="intimate",
         vibes=["house", "techno", "club-nights"], ig="club.rafi",
         aliases=["rafi", "rafi club", "מועדון רפי", "קלאב רפי"], also=["teder.fm", "התדר"]),
    dict(name="Sputnik", hood="Allenby", kind="bar_dj", size="mid",
         vibes=["garden", "multi-room"], ig="sputnik.tlv",
         aliases=["sputnik", "ספוטניק", "allenby 122"]),
    dict(name="Pasáž", hood="Allenby", kind="bar_dj", size="intimate",
         vibes=["grungy", "indie", "late"], ig="pasaz.tlv",
         aliases=["pasaz", "pasáž", "פסאז", "allenby 94"]),
    dict(name="Skyriders", hood="Florentin", kind="bar_dj", size="intimate",
         vibes=["dark-room", "house"], ig="skyriders.bar",
         aliases=["skyriders", "sky riders", "סקיי ריידרס", "raanan 1", "רענן 1"]),   # closed 25 Dec 2026
    dict(name="Anan Records", hood="Florentin", kind="bar_dj", size="intimate",
         vibes=["listening-bar", "vinyl", "indie"], ig="anan_records",
         aliases=["anan records", "anan bar", "ענן בר", "ענן רקורדס", "רענן 36", "raanan 36", "ra'anan st 36", "raanan st 36", "ענן רחוב רענן 36"]),
    dict(name="HaGefen", hood="Jaffa", kind="bar_dj", size="intimate",
         vibes=["wine", "courtyard"], ig="hagefen_local_wine_garden",
         aliases=["hagefen", "hagafen", "הגפן חצר יין", "חצר היין הגפן", "נעם 3", "נועם 3", "noam st 3"]),
    dict(name="Mozambique", hood="Tel Aviv", kind="bar_dj", size="intimate",
         vibes=["cocktails", "moody"], ig="mozambique_tlv",
         aliases=["mozambique"]),
    dict(name="Dopo", hood="Tel Aviv", kind="bar_dj", size="intimate",
         vibes=["house", "vinyl"], ig=None,
         aliases=["dopo"]),
    dict(name="Uganda Bar", hood="Florentin", kind="bar_dj", size="intimate",
         vibes=["indie", "vinyl", "art"], ig=None,
         aliases=["uganda", "אוגנדה"]),
    dict(name="Bar Giora", hood="City Center", kind="bar_dj", size="intimate",
         vibes=["neighborhood", "live"], ig=None,
         aliases=["bar giora", "bar giyora", "בר גיורא"]),
    dict(name="Abraxas", hood="Rothschild", kind="bar_dj", size="intimate",
         vibes=["late", "loud"], ig="abraxas_north",
         aliases=["abraxas", "lilienblum 40"]),
    dict(name="Drama Bar", hood="Nahalat Binyamin", kind="bar_dj", size="intimate",
         vibes=["mainstream"], ig=None,
         aliases=["drama bar", "דרמה בר"]),

    # ── Open air / beach / rooftop ───────────────────────────────────────────
    dict(name="Shalvata", hood="Tel Aviv Port", kind="open_air", size="mid",
         vibes=["beach", "sunset", "house"], ig="shalvata_tlv",
         aliases=["shalvata", "שלוותה", "hangar 28"]),
    # Announce on Instagram only; Secret Tel Aviv republishes most of it.
    dict(name="Migdalor", hood="Old North", kind="open_air", size="mid",
         vibes=["sunset", "indie", "film", "fairs"], ig="migdalortlv",
         aliases=["migdalor cafe", "cafe migdalor", "cinema migdalor", "קפה מגדלור", "מגדלור פארק רידינג", "סינמה מגדלור"]),
    dict(name="Park HaTachana", hood="Neve Tzedek", kind="open_air", size="large",
         vibes=["fairs", "vintage", "community"], ig="park.hatachana",
         aliases=["park hatachana", "hatachana park", "פארק התחנה", "מתחם התחנה"]),
    dict(name="Hilton Bay'z", hood="Hilton Beach", kind="open_air", size="mid",
         vibes=["beach", "rooftop", "sunset"], ig="bayz.rooftop",
         aliases=["bayz", "bay'z", "hilton beach"]),
    dict(name="Tel Aviv Port", hood="Tel Aviv Port", kind="open_air", size="large",
         vibes=["outdoor", "festival"], ig=None,
         aliases=["נמל תל אביב", "tel aviv port"]),
    dict(name="Yarkon Park", hood="Yarkon Park", kind="arena", size="large",
         vibes=["stadium", "festival"], ig=None,
         aliases=["yarkon park", "פארק הירקון", "ganei yehoshua", "גני יהושע", "rokach blvd 73"]),

    # ── Arenas / big halls ───────────────────────────────────────────────────
    dict(name="Menora Mivtachim Arena", hood="Yad Eliyahu", kind="arena", size="large",
         vibes=["stadium"], ig=None,
         aliases=["menora", "מנורה", "yigal alon 51"]),
    dict(name="Heichal HaTarbut", hood="Habima", kind="arena", size="large",
         vibes=["seated", "classical", "israeli"], ig=None,
         aliases=["היכל התרבות", "culture hall", "heichal hatarbut", "hatarbut", "bronfman"]),
    dict(name="Expo Tel Aviv", hood="North TLV", kind="arena", size="large",
         vibes=["festival", "big-room"], ig=None,
         aliases=["expo", "אקספו", "rokach blvd 101", "התערוכה 3", "hata'arucha st 3", "ganey hata'arucha"]),
    dict(name="Tel Aviv Opera House", hood="City Center", kind="arena", size="large",
         vibes=["classical", "opera", "seated"], ig=None,
         aliases=["opera house", "בית האופרה", "tel aviv performing arts center",
                  "המשכן לאמנויות הבמה", "המשכן לאמנויות, תל", "האופרה הישראלית"]),

    # ── Culture spaces / theatres ────────────────────────────────────────────
    dict(name="Tmuna Theater", hood="Jaffa", kind="culture_space", size="intimate",
         vibes=["fringe", "theatre", "live"], ig="tmunatheater",
         aliases=["tmuna", "תמונע"]),
    dict(name="Tzavta", hood="City Center", kind="culture_space", size="mid",
         vibes=["singer-songwriter", "theatre", "seated"], ig="tzavta",
         aliases=["tzavta", "צוותא"]),
    dict(name="Beit Radical", hood="Herzl Hill", kind="culture_space", size="mid",
         vibes=["talks", "cinema", "community"], ig="radical_idea_house",
         aliases=["beit radical", "radical idea house", "בית רדיקל"]),
    # Radical's basement stage: concerts, record clubs, raves.
    dict(name="Radical – HaMartef", hood="Herzl Hill", kind="live_bar", size="intimate",
         vibes=["live", "record-club", "experimental"], ig="radical_idea_house",
         aliases=["hamartef", "המרתף", "radical basement", "radical – hamartef", "radical - hamartef"]),
    dict(name="Felicja", hood="Tel Aviv", kind="culture_space", size="intimate",
         vibes=["sound-art", "experimental", "live"], ig=None,
         aliases=["felicja", "פליציה"]),
    dict(name="Hateiva", hood="Jaffa", kind="culture_space", size="intimate",
         vibes=["contemporary", "experimental", "live"], ig="hateiva_musichall",
         aliases=["hateiva", "התיבה", "שדרות ירושלים 19"]),
    dict(name="Yung Yidish", hood="Central Bus Station", kind="culture_space", size="intimate",
         vibes=["klezmer", "cabaret", "live"], ig=None,
         aliases=["yung yidish", "yung yiddish", "יונג יידיש"]),
    dict(name="CCA Tel Aviv", hood="City Center", kind="culture_space", size="intimate",
         vibes=["art", "performance", "sound-art"], ig=None,
         aliases=["cca tel aviv", "cca:", "center for contemporary art", "המרכז לאמנות עכשווית"]),
    dict(name="Inbal Dance Theater", hood="Neve Tzedek", kind="culture_space", size="mid",
         vibes=["dance", "live"], ig=None,
         aliases=["הרב תחומי ענבל", "inbal dance", "מחול ענבל"]),
    dict(name="Bascula", hood="South TLV", kind="culture_space", size="mid",
         vibes=["circus", "queer", "performance"], ig="bascula.tlv",
         aliases=["bascula", "בסקולה"]),
    dict(name="Habima Theatre", hood="Habima", kind="culture_space", size="large",
         vibes=["theatre", "seated"], ig=None,
         aliases=["habima", "הבימה"]),
    dict(name="Cameri Theatre", hood="City Center", kind="theatre_hall", size="large",
         vibes=["theatre", "seated"], ig=None,
         aliases=["cameri", "הקאמרי"]),
    dict(name="Beit Lessin", hood="City Center", kind="theatre_hall", size="large",
         vibes=["theatre", "seated"], ig=None,
         aliases=["beit lessin", "בית ליסין"]),
    dict(name="Gesher Theatre", hood="Jaffa", kind="theatre_hall", size="large",
         vibes=["theatre", "seated"], ig=None,
         aliases=["gesher theatre", "gesher theater", "תיאטרון גשר", "האנגר גשר"]),
    dict(name="Jaffa Theatre", hood="Old Jaffa", kind="culture_space", size="intimate",
         vibes=["theatre", "arab-hebrew", "live"], ig=None,
         aliases=["jaffa theatre", "jaffa theater", "arab-hebrew theatre", "תיאטרון יפו", "התיאטרון הערבי עברי"]),
    dict(name="Clipa Theater", hood="South TLV", kind="culture_space", size="intimate",
         vibes=["performance", "fringe", "theatre"], ig=None,
         aliases=["clipa", "תיאטרון קליפה"]),
    dict(name="Nalaga'at", hood="Jaffa Port", kind="culture_space", size="mid",
         vibes=["theatre", "community"], ig=None,
         aliases=["nalaga'at", "nalagaat", "נא לגעת"]),
    dict(name="Beit Mifal HaPais", hood="City Center", kind="library", size="intimate",
         vibes=["literature", "talks"], ig=None, aliases=["beit mifal hapais", "בית מפעל הפיס"]),
    dict(name="Beit Ariela", hood="City Center", kind="library", size="mid",
         vibes=["talks", "literature"], ig=None,
         aliases=["beit ariela", "בית אריאלה"]),
    # Its "HaMachlaka" series is a proper jazz club night.
    dict(name="Israeli Conservatory", hood="City Center", kind="recital_hall", size="mid",
         vibes=["classical", "jazz", "seated"], ig=None,
         aliases=["israeli conservatory", "הקונסרבטוריון הישראלי", "קונסרבטוריון תל אביב"]),
    dict(name="Studio Annette", hood="Kiryat HaMelacha", kind="recital_hall", size="intimate",
         vibes=["classical", "experimental"], ig=None, also="Felicja Blumental פליציה בלומנטל",
         aliases=["studio annette", "סטודיו אנט", "שביל המרץ 2"]),
    dict(name="Clairmont Hall", hood="Ramat Aviv", kind="recital_hall", size="mid",
         vibes=["classical"], ig=None, also="Buchmann-Mehta אוניברסיטת תל אביב בוכמן-מהטה",
         aliases=["clairmont", "קלרמונט"]),
    dict(name="Targ Hall", hood="Ramat Aviv", kind="recital_hall", size="intimate",
         vibes=["classical"], ig=None, also="Buchmann-Mehta אוניברסיטת תל אביב בוכמן-מהטה",
         aliases=["targ hall", "טארג"]),
    dict(name="Tel Aviv Music Center", hood="Jaffa", kind="recital_hall", size="mid",
         vibes=["classical"], ig=None,
         aliases=["tel aviv music center", "מרכז המוסיקה", "מרכז המוזיקה", "שארית ישראל 10"]),
    dict(name="Tel Aviv Cinematheque", hood="City Center", kind="cinema", size="mid",
         vibes=["cinema", "arthouse"], ig="telavivcinematheque",
         aliases=["cinematheque", "סינמטק"]),
    dict(name="Jaffa Cinema", hood="Jaffa", kind="cinema", size="intimate",
         vibes=["cinema", "arthouse", "indie"], ig="jaffacinema",
         aliases=["jaffa cinema", "קולנוע יפו"]),
    # The only regular cinema inside the city: first-run films, many times a day.
    dict(name="Lev Tel Aviv", hood="Dizengoff", kind="multiplex", size="mid",
         vibes=["cinema"], ig=None, also="Lev Dizengoff Center דיזנגוף סנטר",
         aliases=["lev tel aviv", "lev cinema", "קולנוע לב", "לב תל אביב"]),
    dict(name="Beit HaMechulot", hood="Jaffa", kind="culture_space", size="mid",
         vibes=["market", "community"], ig=None,
         aliases=["beit hamechulot", "container house", "בית המכולות"]),
    dict(name="Tel Aviv City Museum", hood="City Center", kind="museum", size="intimate",
         vibes=["history", "tours"], ig=None,
         aliases=["city museum", "מוזיאון העיר"]),
    dict(name="HaMigdalor Books", hood="City Center", kind="library", size="intimate",
         vibes=["literature"], ig=None, aliases=["hamigdalor", "המגדלור"]),
    dict(name="Sipur Pashut", hood="Neve Tzedek", kind="library", size="intimate",
         vibes=["literature"], ig=None, aliases=["sipur pashut", "סיפור פשוט"]),
    dict(name="Suzanne Dellal", hood="Neve Tzedek", kind="theatre_hall", size="mid",
         vibes=["dance", "seated"], ig="suzannedellalcentre",
         aliases=["suzanne dellal", "סוזן דלל", "סוזאן דלל"]),
    dict(name="Beit Zioni America", hood="City Center", kind="theatre_hall", size="mid",
         vibes=["seated", "israeli"], ig=None,
         aliases=["beit zioni america", "בית ציוני אמריקה"]),
    dict(name="Beit HaHayal", hood="North", kind="theatre_hall", size="mid",
         vibes=["seated", "israeli"], ig=None,
         aliases=["beit hahayal", "בית החייל"]),
    dict(name="Smolarz Auditorium", hood="Ramat Aviv", kind="theatre_hall", size="large",
         vibes=["seated", "classical"], ig=None,
         aliases=["smolarz", "סמולרש"]),
    dict(name="Eretz Israel Museum", hood="Ramat Aviv", kind="museum", size="large",
         vibes=["talks", "art"], ig="eretzisraelmuseum",
         aliases=["eretz israel museum", "muza", "מוזיאון ארץ ישראל", "מוזיאון ארץ־ישראל"]),
    dict(name="Tel Aviv Museum of Art", hood="City Center", kind="museum", size="large",
         vibes=["art", "classical"], ig="tamuseum",
         aliases=["tel aviv museum of art", "מוזיאון תל אביב לאומנות", "מוזיאון תל אביב לאמנות", "מוזיאון תל אביב", "מוזיאון תל-אביב", "רקנאטי", "רקאנטי", "recanati"]),
    dict(name="Nahum Gutman Museum", hood="Neve Tzedek", kind="museum", size="intimate",
         vibes=["art", "talks"], ig=None,
         aliases=["gutman museum", "מוזיאון נחום גוטמן"]),
    dict(name="Liebling Haus", hood="City Center", kind="museum", size="intimate",
         vibes=["art", "talks", "cinema"], ig="liebling_haus",
         aliases=["liebling haus", "בית ליבלינג"]),
    dict(name="Beit Tami", hood="City Center", kind="community", size="intimate",
         vibes=["community"], ig=None,
         aliases=["בית תמי", "beit tami"]),
    dict(name="Tel Aviv LGBTQ Center", hood="City Center", kind="community", size="mid",
         vibes=["community", "queer"], ig=None,
         aliases=["lgbtq center", "lgbt center", "המרכז הגאה"]),
    dict(name="Enav Cultural Center", hood="City Center", kind="culture_space", size="mid",
         vibes=["talks", "concerts"], ig=None,
         aliases=["enav cultural", "enav center", "מרכז ענב", "ענב לתרבות"]),
    dict(name="Hilton Tel Aviv", hood="Old North", kind="culture_space", size="large",
         vibes=["conference"], ig=None,
         aliases=["hilton tel aviv", "hilton hotel", "מלון הילטון", "הילטון תל אביב"]),
    dict(name="Matmon", hood="Jaffa", kind="culture_space", size="intimate",
         vibes=["talks", "cinema", "community"], ig=None,
         aliases=["matmon", "מטמון"]),

    # ── Comedy ───────────────────────────────────────────────────────────────
    dict(name="Comedy Bar", hood="City Center", kind="comedy_club", size="intimate",
         vibes=["stand-up"], ig=None,
         aliases=["comedy bar", "קומדי בר"]),
    dict(name="Stand Up Factory", hood="City Center", kind="comedy_club", size="intimate",
         vibes=["stand-up"], ig=None,
         aliases=["stand up factory", "סטנד אפ פקטורי"]),
]

KIND_LABELS = {
    "concert_hall":     "Concert hall",
    "live_bar":         "Live bar",
    "jazz_club":        "Jazz club",
    "underground_club": "Underground club",
    "mainstream_club":  "Mainstream club",
    "bar_dj":           "Bar with DJs",
    "open_air":         "Open air",
    "arena":            "Arena",
    "culture_space":    "Culture space",
    "comedy_club":      "Comedy club",
    "theatre_hall":     "Theatre / auditorium",
    "museum":           "Museum",
    "cinema":           "Independent cinema",
    "multiplex":        "Regular cinema",
    "community":        "Community centre",
}

_BY_NAME = {v["name"].lower(): v for v in VENUES}


def _norm(s):
    s = (s or "").lower()
    s = s.replace("׳", "'").replace("’", "'").replace("`", "'")
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _alias_re(alias):
    # Latin aliases must match on word boundaries ("hive" ≠ "archive");
    # Hebrew ones match as substrings because of prefixes like ב/ה/ל.
    esc = re.escape(alias)
    if re.search(r"[a-z0-9]", alias):
        return re.compile(r"(?<![a-z0-9])" + esc + r"(?![a-z0-9])")
    return re.compile(esc)


# Longest alias first, so "kibbutz galuyot rd 13" beats "kibbutz galuyot".
_ALIASES = sorted(
    ((_alias_re(_norm(a)), len(a), v) for v in VENUES for a in v["aliases"] + [v["name"]]),
    key=lambda x: -x[1],
)


def canonical_venue(*raw):
    """Return the registry entry matching any of the raw strings (venue name
    first, then address), or None. Earlier arguments win."""
    for r in raw:
        n = _norm(r)
        if not n:
            continue
        if n in _BY_NAME:
            return _BY_NAME[n]
        for rx, _, v in _ALIASES:
            if rx.search(n):
                return v
    return None


def venue_meta(name):
    """Registry entry by canonical name (for exports / API)."""
    return _BY_NAME.get(_norm(name))


# ── Export for the API ───────────────────────────────────────────────────────
# api/events.js tags every event with its venue's kind/vibes from this file.
# Re-run after editing VENUES:   python venues.py

if __name__ == "__main__":
    import json, pathlib
    data = {v["name"]: {"kind": v["kind"], "size": v["size"], "vibes": v["vibes"],
                        "hood": v["hood"],
                        "aka": "|".join(dict.fromkeys(v["aliases"])), "also": "|".join(v.get("also", []))} for v in VENUES}
    out = pathlib.Path(__file__).with_name("api") / "_venues.js"
    out.write_text("// Generated by `python venues.py` — do not edit.\n"
                   "export default " + json.dumps(data, ensure_ascii=False, indent=1) + ";\n")
    print(f"wrote {out} ({len(data)} venues)")
