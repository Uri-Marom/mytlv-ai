"""
Who takes part in each show: writers, directors, casts, comedians, guests, DJs.

Runs after every refresh. Casts come from the show's own page (read once, then every
RECHECK days), the rest from titles and descriptions. A name found in one listing is
then looked for in all the others, so everything someone is part of comes up together.
Results live in the `people` table by raw title; api/events.js joins them.

    python3 people.py [--dry-run] [--out x.json]
"""
import argparse, html, json, logging, re, threading, time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

import requests

from enrich import _skeleton, key_of

log = logging.getLogger("people")
HEADERS = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36"}
SCHEMA = "CREATE TABLE IF NOT EXISTS people (key TEXT PRIMARY KEY, crew JSONB, names JSONB, at DATE NOT NULL DEFAULT CURRENT_DATE)"
RECHECK, MOST = 14, 30
PAGES = {"venue_habima", "venue_cameri", "venue_lessin", "venue_jaffatheatre", "venue_tmuna", "venue_tzavta", "suzanne_dellal",
         "venue_levontin7", "venue_opera", "venue_inbal", "venue_nalagaat", "venue_clipa", "venue_hateiva"}

# ── Names ────────────────────────────────────────────────────────────────────
WORD = r"(?:[א-ת][א-ת'׳’\"״-]+|[A-Z][\w'’.-]+)"
NAME = re.compile(rf"{WORD}(?: {WORD}){{1,3}}")
# Ordinary words that never sit inside a person's name.
COMMON = set("""של עם את על לא זה זו גם או כל בין אל מן כי אם הם הן היא הוא יש אין עוד רק כמו אחרי לפני הצגה הצגות מופע מופעי מופעים הופעה תיאטרון תאטרון להקת להקה תזמורת
אנסמבל מקהלת מחול מוסיקה מוזיקה תאורה תפאורה תלבושות עיצוב בימוי במאי במאית מאת משחק שחקנים שחקניות משתתפים יוצרים הפקה מפיק מפיקה ניהול תרגום נוסח עיבוד מילים לחנים כוריאוגרפיה
דקות שעה שעות כרטיסים כרטיס לרכישה הזמנת תאריך אולם במה הבמה סרט הסרט ספר הספר מחזה המחזה פסטיבל תל אביב ירושלים חיפה יפו ישראל ישראלי ישראלית ישראלים מדינת עברית חדש חדשה חדשים
הנגשה צילום וידאו סאונד קולנוע אורחים אורחת אורח מיוחד מיוחדים מיוחדת נוספים ועוד חברים אמנים אמניות קומיקאים סטנדאפ מוזיקלי מוזיקלית מוסיקלי אישי אישית הרצאה סדנה מפגש ערב לילה שישי שבת חמישי ראשון
רביעי שלישי שני בכורה השקת אלבום שירי שירים להיטי הלהיטים מיטב סיפור סיפורי סיפורו סיפורה חיים החיים אהבה עולם העולם הגדול הגדולה קטנה גדולה הבית מועדון מרכז בית היכל אוניברסיטת מכללת קבוצת רשת כאן
אביזרים איפור שיער דרמטורגיה תנועה קריינות הקרנה יחד בשיתוף בתמיכת הפקה ההפקה המקורית המופע מופק מתארח התוכן האמנותי איכות לצפייה בתוכניה בתוכנייה נגינה חיה בתל דה יצירות שבין תודה למרכז אני שלי שלנו כולם ביותר הטוב מאחורי הקלעים צרו קשר טקסט לחיפוש ידידי מכרזי מכרזים ארכיון גיפט קיר סיור תוכנית תכנית עונת עונה נייד טלפון מוזיאון לאורך מפי עפ"י ע"פ מבוסס ד"ר פרופ' מנהל מנהלת מנכ"ל עוזר עוזרת ע' הדרכת הדרכה ייעוץ לסירוגין מחליף מחליפה תפקיד דמות הביקורות ביקורות לפרטים נוספים פרטים אודות הדוקטור
the and with for live show party night music tickets events event festival club presents techno trance house disco israel tel aviv doors open free entrance new year dj""".split())


# Hebrew text has no capitals, so in running text a name must start with a given name.
GIVEN = set("""אבי אביב אביבה אביגיל אבידן אביה אביהו אביטל אבינועם אבירם אביתר אבנר אברהם אברי אגם אדוה אדווה אדיר אדם אהובה אהוד אהרון אהרן אודי אודליה אוהד אוולין אולגה אופיר אופירה אופק אור אוראל אורה
אורון אורטל אורי אוריאל אוריה אורית אורלי אורן אורנה אורנית אושר איבון איגור אידו איזי אייבי אייל איילה איילת אילאיל אילה אילן אילנה אילנית אימאן אינס איציק איתי איתמר איתן אלה אלון אלונה
אלי אליאב אליהו אלינור אליס אליסף אליעד אליעזר אליק אלירן אלכס אלכסנדר אלמה אלמוג אלמז אלן אלעד אלעזר אלקנה אמה אמילי אמיליה אמיר אמירה אמנון אמתי אנדריי אנה אנט אניה אנסטסיה אסי אסנת אסף
אסתי אסתר אפרים אפרת אראל ארז אריאל אריאלה אריאן אריה אריק ארנה ארנון ארקדי אתי באסם בועז בוריס בילי בלה בן בני בנימין בעז בר ברוך ברי ברק בשמת בת בתיה ג'ו ג'ון ג'ורג' גבי גבריאל גדי גדעון
גוסטב גור גורי גיא גיבור גידי גיורא גיל גילה גילי גילעד גילת גל גלי גליה גלית גלעד גמליאל גפן דב דבורה דבורית דביר דגן דדי דוד דודו דולב דון דור דורון דורי דורין דורית דידי דיוויד דייויד דין
דינה דליה דמיטרי דן דנה דני דניאל דניאלה דנית דפנה דקל דרור הגר הדס הדסה הדר הילה הילי הלית הלל הלנה הראל הרצל ויקטור ויקטוריה ורד ורדה ורון ורקו זאב זאבי זהבה זהבי זהר זוהר זוהרה זיו זיווה
זכריה חביב חגי חגית חוה חזי חי חיה חיותה חיים חן חנה חנוך חני חנית חנן חסן טובה טובי טוביה טוני טל טלי טליה טלילה טלמון טמיר יאיר יאנה יבגני יגאל יהב יהודה יהודית יהוידע יהונתן יהושע יואב
יואל יובל יוהאן יוחאי יוחנן יוכבד יולי יוליה יונה יוני יונית יונתן יוסי יוסף יורם יותם יחזקאל יחיאל יחיעם ינאי ינון יניב יעל יעלי יעקב יערה יערית יפה יפעת יפתח יצחק ירדן ירדנה ירון ירמי ישי
ישראל כוכב כוכבה כינרת כליל כנרת כפיר כרמי כרמית כרמל לאה לאון לאוניד לואיס לונה ליאב ליאה ליאון ליאור ליאורה ליאת ליבי ליה ליהי ליהיא לייזר לילה לילי לילית לילך לימור לינה לינוי לינור ליעד
ליעוז ליר לירון לירז לירי לני מאור מאיה מאיר מאירה מוחמד מוטי מולי מוני מור מורדי מוריה מוריס מורן מושון מושיק מחמוד מיה מיטל מיילס מיכאל מיכאלה מיכה מיכל מיקי מירב מירה מירון מירי מיריק
מירית מישל מלי מנחם מנשה מעיין מעין מקסים מרב מרגול מרגי מרגלית מרדכי מרטין מריאנה מריה מרים מרינה מרק מרתה משה מתי מתן מתניה נאוה נאיה נבו נגה נדב נדיה נוגה נוה נוי נועה נועם נורית נורמן
נחום נחמה נחמן נטלי נטליה נטע נטעלי נטשה ניב ניל ניסים ניצה ניצן ניר נירה נירית נמרוד נסים נסרין נעה נעם נעמה נעמי נפתלי נתי נתלי נתן נתנאל נתנאלה סהר סוזי סטיבן סיגל סיגלית סיוון סיון סימה
סיני סלים סמדר סמי סמיר סנדרה סער ספי ספיר סשה סתו סתיו עדה עדי עדיאל עדית עדן עדנה עוז עוזי עומר עומרי עומרית עופר עופרה עופרי עטרה עידו עידית עידן עילאי עילי עינב עינת עירד עירית עלי עלמה
עמוס עמי עמיחי עמיר עמית עמנואל עמרי ענבל ענבר ענת עקיבא ערד ערן פדרו פול פולינה פטריק פיטר פיני פלג פנחס פנינה פרח צ'רלי צאלה צבי צביקה צוף צופית צור צח צחי ציון ציפי קארין קארן קובי קורין
קטיה קרלוס קרן רביד רביטל רבקה רבקהל'ה רגב רגבה רובי רוברט רוחמה רויטל רוית רומי רומן רוני רונית רונן רועה רועי רוקם רות רותי רותם רחל רחלי ריבי ריטה רייצ'ל רייצל רים רינה רינת ריצ'רד ריקי
רם רמי רן רננה רננית רעות רענן רפאל רפי רתם שאול שגיא שגיב שגית שהם שובל שולה שולי שוקי שושנה שחף שחר שי שיר שירה שירז שירי שירלי שירן שלום שלומי שלומית שלמה שלמור שמואל שמוליק שמעון שמעונה
שמרית שני שפי שקד שרה שרון שרונה שריאל שרית תאיר תובל תום תומאס תומר תחיה תיקי תמי תמיר תמנה תמר תמרה תקווה תרזה""".split())


def given(n):
    return bool(re.match(r"[A-Z]", n)) or n.split()[0].replace("׳", "'").replace("’", "'") in GIVEN


def is_name(s, lo=2):
    """→ the name, tidied, or None."""
    s = re.sub(r"\([^)]*\)|[*•–—|:]+$|^[\s,*•/–—-]+", "", s or "").strip(" .,;*-–—\"“”״")
    w = s.split()
    cut = next((i for i, x in enumerate(w) if key_of(x) in COMMON or x.lower() in COMMON), None)
    if cut and cut >= 2:                    # "פרנסואה אוזון בהשתתפות"
        w = w[:cut]
        s = " ".join(w)
    if not lo <= len(w) <= 4 or len(s) > 34 or re.search(r"[\d@/!?:<>=$]", s) or any(key_of(x) in COMMON or x.strip("\"'׳״").lower() in COMMON for x in w):
        return None
    return s if lo == 1 or NAME.fullmatch(s) else None


def split_names(s, lo=2):
    """"יעל כהן, דן לוי ורון בר / גל נוי" → each of them."""
    s = re.sub(r"\([^)]*\)", " ", s)
    parts = re.split(r"\s*(?:,|/|;|\||•|·|&|\+|\n| and )\s*| ו[־-]?(?=[א-ת]+ [א-ת]+)", s)
    out = []
    for p in parts:
        n = is_name(re.sub(r"\s[-–—:]\s.*$", "", p), lo)
        if n:
            out.append(n)
    return out


# ── A show's page ────────────────────────────────────────────────────────────
CREDIT = re.compile(r"^(?:/+\s*)?(?:מחזה אחרון |מחזה |פואמה |נכתב |כתיבה ו|כתיבה, |רעיון ו|קונספט ו)?(?:מאת|כתיבה|מחזאי|מחזאית|בימוי|במאי|במאית|כתיבה ובימוי|כתב וביים|כתבה וביימה|"
                    r"כוריאוגרפיה|כוריאוגרף|כוריאוגרפית|יוצר|יוצרת|יוצרים|יוצרות|יצירה|מנצח|מנצחת|סולן|סולנית|סולנים|מנחה|מנחים|הנחיה|"
                    r"director|choreography|choreographer|conductor|written by|created by|directed by|choreography by)(?![א-תa-z])(?: ו[א-ת]+| [א-ת]+ו[א-ת]+)?\s*[:：]?\s*(.*)$", re.I)
CAST = re.compile(r"^(?:/+\s*)?(?:בהשתתפות|משתתפים|משתתפות|משתתפים.ות|שחקנים|שחקניות|שחקנים.ות|שחקניות.ים|משחק|מופיעים|להקה|רקדנים|רקדניות|רקדנים.ות|רקדניות.ים|רקדנים יוצרים|מבצעים|ביצוע|נגנים|"
                  r"על הבמה|מי מנגנים\?|מי מופיע\?|cast|dancers|performers|line ?up)(?![א-תa-z])\s*[:：]?\s*(.*)$", re.I)
PLAYS = re.compile(rf"^({WORD}(?: {WORD}){{1,2}})\s*[-–—:]\s*(?=[^.]{{0,60}}(?:שירה|גיטר|בס|תופים|פסנתר|קלידים|סקסופון|חצוצרה|כינור|צ'לו|ויולה|חליל|קונטרבס|כלי הקשה|אלקטרוניקה|vocals|guitar|bass|drums|piano|keys|sax|trumpet|violin|cello))", re.I)


def lines_of(page):
    page = re.sub(r"(?s)<!--.*?-->|<(script|style|noscript|nav|footer|svg).*?</\1>", " ", page)
    page = re.sub(r"(?i)<(?:br|/p|/div|/li|/h\d|/tr|/td|/span|/a|/strong|/b)[^>]*>", "\n", page)
    ls = (re.sub(r"\s+", " ", html.unescape(x)).strip() for x in re.sub(r"<[^>]+>", " ", page).split("\n"))
    return [x for x in ls if x and x != "-->"]


def credits(L, source=""):
    out = []
    for i, x in enumerate(L):
        if len(x) > 260:
            continue
        if m := CREDIT.match(x):
            out += split_names(m[1] or (L[i + 1] if i + 1 < len(L) else ""))[:4] if m[1] or not CREDIT.match(x)[1] else []
        elif m := CAST.match(x):
            got, miss = split_names(m[1]), 0
            for y in L[i + 1:i + 45]:
                n = [] if len(y) > 160 or CREDIT.match(y) or y.endswith(":") else split_names(y)
                miss = 0 if n else miss + 1
                if miss > 1 or (not n and not got and m[1]):
                    break
                got += n
            out += got
        elif m := PLAYS.match(x):
            out += split_names(m[1])
        elif source == "venue_habima" and i + 2 < len(L) and x == L[i + 2] and x != L[i + 1] and len(L[i + 1]) < 30:      # Habima: name, role, name
            out += [n for n in [is_name(x)] if n]
    return list(dict.fromkeys(out))


# ── Titles and descriptions ──────────────────────────────────────────────────
IN_TITLE = re.compile(rf"(?<![א-ת\w])(?:מארחת?|מארחים|אורחת?|אורחים|אורח מיוחד|אורחת מיוחדת|בהשתתפות|בהנחיית|בהובלת|בניצוח|מאת|עם|של|מארח את|פוגש את|\bfeat\.?|\bft\.?|\bfeaturing|\bwith|\bhosts?|\bw/|\bb2b)(?:\s*:\s*|\s+)(?:את |ה?זמרת? |ה?שחקנית? |ה?קומיקאית? )?({WORD}(?: {WORD}){{1,2}}(?:(?:\s*[,&/]\s*| ו[־-]?){WORD}(?: {WORD}){{1,2}})*)", re.I)
IN_TEXT = re.compile(rf"(?<![א-ת\w])ו?(?:בהשתתפות|משתתפים|שחקנים|בהנחיית|בהובלת|בניצוח|בבימויו? של|בבימוי|בימוי|מאת|כוריאוגרפיה|מארח את|מארחת את|בכיכוב|בכיכובו של|בכיכובה של|ומופיעים|המוזיקאית?|הזמרת?|היוצרת?|השחקנית?|הקומיקאית?|הסטנדאפיסטית?|הפסנתרנית?|הבמאית?|הסופרת?|המשוררת?|\bfeat\.?|\bfeaturing|directed by|choreography by)(\s*:\s*|\s+)({WORD}(?: {WORD}){{1,2}}(?:(?:\s*[,&/]\s*| ו[־-]?){WORD}(?: {WORD}){{1,2}})*)", re.I)
LINEUP = re.compile(r"(?:line[\s-]?up|ליינ?[\s-]?אפ|music by|on the decks|על העמדה|תקליטנים|djs?\s*:)\W*(.{3,500})", re.I | re.S)
LINEUP_END = re.compile(r"\n\s*\n|https?:|₪|כרטיס|ticket|doors|מחיר|כניסה|where|when|location|address|\d{1,2}:\d\d|\d{1,2}[./]\d{1,2}|[א-ת]{2,} [א-ת]{2,} [א-ת]{2,} [א-ת]{2,}", re.I)
GENRE = re.compile(r"\s*[-–—(]\s*(?:techno|trance|house|disco|live|dj set|progressive|psy|hybrid|all night|b-?day|minimal|melodic|goa|tribal|deep).*$", re.I)
BILLED = {"standup", "indie", "jazz", "concerts", "classical"}
AFTER = re.compile(r"\s+(?:ב?מופע\b|מופיע|סטנד[\s-]?אפ|בהופעת|בהופעה|בבית |בהיכל |בהאנגר |בבארבי|בזאפה|ברדינג|באולם|לייב|במרתף|והלהקה|השקת|- |live\b).*$|\s*[-–—|·:(].*$", re.I)
NOT_ACT = re.compile(r"מחווה|tribute|מרתון|שירי|מיטב|מסיב|party|open mic|קומדי בר|פקטורי|תזמורת|הקוורטט|להקת|טריו|רביעיית|שלישיית|מועדון|אוזן קשבת", re.I)


def from_text(title, desc, style, source=""):
    title, desc = html.unescape(title or ""), html.unescape(desc or "")
    out = []
    if style in BILLED and not NOT_ACT.search(title):
        head = re.sub(r" (?:ולהקה|ולהקתו|ולהקתה|והלהקה)$", "", AFTER.sub("", title))
        out += [n for n in split_names(head) if given(n)]
    for m in IN_TITLE.finditer(title):
        out += [n for n in split_names(m[1]) if given(n)]
    for m in IN_TEXT.finditer(desc[:1500]):
        out += [n for n in split_names(m[2]) if ":" in m[1] or given(n)]
    if style in ("underground", "bars", "mainstream", "indie"):
        if source in ("venue_epgb", "technoairlines"):
            found = [desc] if len(desc) < 160 else []
        else:
            found = [LINEUP_END.split(m[1])[0] for m in LINEUP.finditer(desc)]
        for f in found:
            for p in re.split(r"[\n,·•|/&]+|\s[-–—]\s*(?:techno|trance|house|disco|progressive|psy\w*)\b|\s{2,}| b2b | x |[\U0001F000-\U0001FAFF\u2600-\u27BF✨💫️]+", f, flags=re.I):
                n = is_name(GENRE.sub("", p), 1)
                if n and (re.match(r"[A-Za-z]", n) or (" " in n and given(n))) and re.search(r"[A-Za-zא-ת]{3}", n) and not re.search(r"tba|soon|secret|room|floor|stage|רחבה", n, re.I):
                    out.append(n)
    return list(dict.fromkeys(out))


# ── All together ─────────────────────────────────────────────────────────────

def combine(rows, crew):
    """rows: [{title, description, style, source}] → {title: [names]}, one spelling per person."""
    first = {}
    for e in rows:
        first[e["title"]] = list(dict.fromkeys(from_text(e["title"], e["description"], e["style"], e["source"]) + (crew.get(e["title"]) or [])))
    n = Counter(key_of(x) for v in first.values() for x in v)
    spell = {}                              # "Guy Mintus" and "גיא מינטוס" → whichever is listed more
    for v in first.values():
        for x in v:
            sk = " ".join(_skeleton(w) for w in key_of(x).split())
            k = sk if len(x.split()) > 1 and len(sk.replace(" ", "")) >= 5 and all(sk.split(" ")) else key_of(x)
            spell.setdefault(k, Counter())[x] += n[key_of(x)]
    say = {}
    for c in spell.values():
        he = {bool(re.search("[א-ת]", x)) for x in c}
        best = max(c, key=lambda x: (c[x], bool(re.search("[א-ת]", x))))
        for x in c:                         # same consonants in one script are two people: "דן לוי", "דין לוי"
            same = bool(re.search("[א-ת]", x)) == bool(re.search("[א-ת]", best))
            say[key_of(x)] = best if (not same and len(he) == 2) or key_of(x) == key_of(best) else x
    known = {k: v for k, v in say.items() if len(k.split()) > 1}
    out = {}
    for e in rows:
        names = [say[key_of(x)] for x in first[e["title"]]]
        w = key_of(f"{html.unescape(e['title'])} | {html.unescape(e['description'] or '')}").split()
        for size in (2, 3, 4):
            for i in range(len(w) - size + 1):
                p = " ".join(w[i:i + size])
                hit = known.get(p) or (p[0] in "ולב" and known.get(p[1:]))
                if hit:
                    names.append(hit)
        names = list(dict.fromkeys(names))
        # "רון חכמון" inside "דן רון חכמון" is the same credit.
        out[e["title"]] = [x for x in names if not any(x != y and f" {key_of(x)} " in f" {key_of(y)} " for y in names)][:MOST]
    return out


def read_pages(rows, budget=120):
    deadline, gates, out = time.time() + budget, defaultdict(lambda: threading.Semaphore(4)), {}

    def go(e):
        with gates[urlparse(e["link"]).netloc]:
            if time.time() > deadline:
                return
            try:
                r = requests.get(e["link"], headers=HEADERS, timeout=20)
                if r.ok:
                    out[e["title"]] = credits(lines_of(r.text), e["source"])[:MOST]
            except requests.RequestException:
                pass
    with ThreadPoolExecutor(12) as ex:
        list(ex.map(go, rows))
    return drop_menus(out, {e["title"]: e["source"] for e in rows})


def drop_menus(crew, source):
    """What is on many pages of one site is its menu, not a cast; a show is not its own cast."""
    pages, seen = Counter(source[t] for t in crew), Counter((source[t], n) for t, v in crew.items() for n in v)
    return {t: [n for n in v if not (seen[(source[t], n)] > 6 and seen[(source[t], n)] > 0.3 * pages[source[t]]) and (given(n) or key_of(n) not in key_of(t))]
            for t, v in crew.items()}


def _read(conn):
    with conn.cursor() as cur:
        cur.execute(SCHEMA)
        cur.execute("""SELECT title, (array_agg(description ORDER BY length(description) DESC NULLS LAST))[1], min(source), min(COALESCE(source_url, ticket_url)),
                              min(category), min(subcategory), min(venue_name), max(event_date) >= CURRENT_DATE
                       FROM events WHERE duplicate_of IS NULL GROUP BY title""")
        rows = [dict(zip(("title", "description", "source", "link", "category", "subcategory", "venue_name", "live"), r)) for r in cur.fetchall()]
        cur.execute("SELECT key, crew, at > CURRENT_DATE - %s FROM people", (RECHECK,))
        old = {k: (crew, fresh) for k, crew, fresh in cur.fetchall()}
    conn.commit()
    return rows, old


def _write(conn, names, crew):
    from psycopg2.extras import Json, execute_values
    with conn.cursor() as cur:
        execute_values(cur, "INSERT INTO people (key, crew) VALUES %s ON CONFLICT (key) DO UPDATE SET crew = EXCLUDED.crew, at = CURRENT_DATE",
                       [(k, Json(v)) for k, v in crew.items()] or [("", Json([]))])
        execute_values(cur, "INSERT INTO people (key, names) VALUES %s ON CONFLICT (key) DO UPDATE SET names = EXCLUDED.names",
                       [(k, Json(v)) for k, v in names.items()])
    conn.commit()


def run(with_db, save=True):
    from sounds import styles
    rows, old = with_db(_read)
    for e, s in zip(rows, styles(rows)):
        e["style"] = s
    # A page that was read has a list, even an empty one; NULL means it never was.
    todo = [e for e in rows if e["live"] and e["source"] in PAGES and (e["link"] or "").startswith("http") and not (old.get(e["title"], (None, 0))[0] is not None and old[e["title"]][1])]
    crew = read_pages(todo)
    names = combine(rows, {**{k: c for k, (c, _) in old.items() if c}, **crew})
    log.info(f"people: {len(crew)} pages read, {sum(map(bool, names.values()))} of {len(rows)} titles have names, {len({x for v in names.values() for x in v})} people")
    if save:
        with_db(_write, names, crew)
    return names


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    p = argparse.ArgumentParser()
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--out")
    a = p.parse_args()
    from refresh_all import with_db
    found = run(with_db, not a.dry_run)
    if a.out:
        json.dump(found, open(a.out, "w"), ensure_ascii=False, indent=0)
