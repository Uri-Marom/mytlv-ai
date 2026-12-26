// Following a subject: climate, Beethoven, the 90s, sex. Finds it in both languages, and tells an event
// about it from one that only mentions it. Pure, tested.
import { MODES } from "./modes.js";
import { peopleOf } from "./people.js";

// Every line is one subject: its English name, its Hebrew name, then other words for it. A star = any ending.
const LINES = `
climate|משבר האקלים|climate change|climate crisis|global warming|אקלים|אקלימי*|התחממות גלובלית|ecolog*|אקולוג*|sustainab*|environmental*|environmentalis*|איכות הסביבה|הגנת הסביבה|צדק סביבתי
sex|סקס|sexuality|sexual|erotic*|kink|kinky|bdsm|מיניות|מיני ומיניות|ארוטי*|קינק|פורנו|porn*
feminism|פמיניזם|feminist*|פמיניסט*|מגדר|gender
queer|קוויר|lgbt*|להט"ב|להטב*|גאווה|pride|drag|דראג|טרנסג'נדר*
ai|בינה מלאכותית|artificial intelligence|chatgpt|gpt|machine learning|ai agents
psychology|פסיכולוגיה|psycholog*|פסיכולוג*|psychoanaly*|פסיכואנליזה|פסיכואנליט*|פרויד|freud|mental health|בריאות הנפש
philosophy|פילוסופיה|philosoph*|פילוסופ*|nietzsche|ניטשה|spinoza|שפינוזה
psychedelics|פסיכדליה|psychedelic*|פסיכדל*
space|חלל ואסטרונומיה|astronom*|אסטרונומ*|astrophysics|אסטרופיזיקה|nasa|נאס"א|planetarium
photography|צילום|photograph*|תערוכת צילום|צלמים|צלמות
architecture|אדריכלות|architect*|אדריכל*|bauhaus|באוהאוס
wine|יין|wines|winery|יינות|יקב|יקבים|טעימות יין
vinyl|תקליטים|vinyls|records fair|ויניל|תקליט
japan|יפן|japanese|יפני|יפנית|יפניים|tokyo|טוקיו
anime|אנימה|manga|מנגה|ghibli|ג'יבלי|miyazaki|מיאזאקי
horror|אימה|סרטי אימה|horror movie|slasher
peace|שלום ודו קיום|coexistence|דו קיום|דו-קיום|שותפות יהודית ערבית
politics|פוליטיקה|political|פוליטי*|democracy|דמוקרטיה
holocaust|השואה|שואה
startups|סטארטאפים|startup|סטארטאפ|סטארט אפ|entrepreneur*|יזמות|יזמים|venture capital
improv|אימפרוביזציה|אימפרו|improvis*|תיאטרון אימפרוביזציה
burlesque|בורלסק
yoga|יוגה|meditation|מדיטציה|mindfulness|מיינדפולנס
poetry|שירה ופואטרי|poet|poets|poetry slam|משורר*|ערב שירה|ספוקן וורד|spoken word|פואטרי
beethoven|בטהובן
mozart|מוצרט
bach|באך|j.s. bach
chopin|שופן
brahms|ברהמס
mahler|מאהלר
schubert|שוברט
schumann|שומאן
tchaikovsky|צ'ייקובסקי|צייקובסקי
rachmaninoff|רחמנינוב|rachmaninov|רחמנינוף
shostakovich|שוסטקוביץ'|שוסטקוביץ
stravinsky|סטרווינסקי|סטרבינסקי
prokofiev|פרוקופייב
debussy|דביוסי
ravel|ראוול|רוול
vivaldi|ויוואלדי|ויואלדי
handel|הנדל|händel
haydn|היידן
mendelssohn|מנדלסון
verdi|ורדי
puccini|פוצ'יני
wagner|ואגנר|וגנר
dvorak|דבוז'אק|dvořák
piazzolla|פיאצולה
leonard cohen|לאונרד כהן
bowie|דיוויד בואי|david bowie|בואי
beatles|הביטלס|the beatles|ביטלס
lynch|דיוויד לינץ'|david lynch|דייויד לינץ'
kubrick|קובריק|stanley kubrick|סטנלי קובריק`.trim().split("\n").map(l => l.split("|"));
const DECADES = [["60", "השישים", "סיקסטיז", "sixties"], ["70", "השבעים", "סבנטיז", "seventies"], ["80", "השמונים", "אייטיז", "eighties"], ["90", "התשעים", "ניינטיז", "nineties"], ["2000", "האלפיים", "", ""]]
  .map(([n, he, slang, en]) => [`${n}s`, `שנות ה ${n}`, `שנות ה${n}`, `שנות ${he}`, slang, en, ...(n < 100 ? [`19${n}s`] : ["y2k"])].filter(Boolean));
// Names that hold the word without being about it.
const NOT = /מוניקה סקס|monica sex|sex pistols|סקס פיסטולס|sex and the city|סקס והעיר/g;
// "90s music": the subject is the 90s, at a concert or a party.
const MUSIC = /(?:^| )(music|songs|hits|מוזיקה|מוסיקה|מוזיקת|מוסיקת|שירי|להיטי)(?= |$)/g;
const NOISE = /(?:^| )(the|events?|talks?|about|אירועים|אירועי|הרצאות|על)(?= |$)/g;
const MUSICAL = new Set(MODES.filter(m => ["music", "party"].includes(m.id)).flatMap(m => m.styles));

export const plain = s => String(s || "").toLowerCase().replace(/[\u0591-\u05c7]/g, "").replace(/[׳’‘`´]/g, "'").replace(/[״“”„]/g, '"').replace(/[\u200e\u200f\u2066-\u2069]/g, "")
  .replace(/(\d)'s\b/g, "$1s").replace(/[-־–—_/#]+/g, " ").replace(/\s+/g, " ").trim();
const GROUPS = [...LINES, ...DECADES].map(g => g.map(plain));

const esc = w => w.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
/** Whole words only: "sex" is not in "Sexy Fish". Hebrew words may carry ה, ב, ל and the like. */
const pattern = words => words.map(w => {
  const open = w.endsWith("*"), b = esc(open ? w.slice(0, -1) : w);
  return (/[א-ת]/.test(b[0]) ? "[והבכלמש]{0,3}" : "") + b + (open ? "[\\p{L}]*" : "");
}).join("|");

/** What was typed → { name, words, known, musical, rx }, or null when it is too short to follow. */
export function subject(q, also = []) {
  const typed = plain(q), core = typed.replace(NOISE, " ").replace(MUSIC, " ").replace(/\s+/g, " ").trim() || typed;
  if (core.replace(/[^\p{L}\p{N}]/gu, "").length < 2) return null;
  const g = GROUPS.find(x => x.some(w => w === core || w === typed || (w.endsWith("*") && w.length > 5 && core.startsWith(w.slice(0, -1)))));
  const words = [...new Set([core, ...(g || []), ...also.map(plain)].filter(Boolean))];
  return { name: String(q).trim(), key: g ? g[0] : core, words, known: !!g, musical: core !== typed && typed.search(MUSIC) >= 0,
           rx: new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern(words)})(?![\\p{L}\\p{N}])`, "gu") };
}

const texts = new WeakMap();
const textOf = ev => {
  let x = texts.get(ev);
  if (!x) texts.set(ev, x = [plain([ev.title, ...(ev.tags || []), ...peopleOf(ev), ev.artist?.genre].filter(Boolean).join(" · ")).replace(NOT, " "), plain(ev.description).replace(NOT, " ")]);
  return x;
};
/** 2 = about it, 1 = mentions it, 0 = neither. A concert programme that names a composer is about them. */
export function about(ev, s) {
  if (s.musical && !MUSICAL.has(ev.style)) return 0;
  const [short, long] = textOf(ev);
  if (short.match(s.rx)) return 2;
  const n = long.match(s.rx)?.length || 0;
  return n > 1 || (n && ev.style === "classical") ? 2 : n;
}

export const compile = list => (list || []).map(x => subject(x.q, x.also)).filter(Boolean);
export const subjectOf = (ev, compiled) => compiled.find(s => about(ev, s) === 2) || null;
export const sameSubject = (list, s) => (s && (list || []).find(x => subject(x.q)?.key === s.key && !!subject(x.q)?.musical === s.musical)) || null;
/** The other words it looks for, to show. */
export const others = s => s.words.slice(1).filter(w => w !== plain(s.name) && !w.endsWith("*"));
/** For the server's text search: stems without the star. */
export const lookFor = s => s.words.map(w => w.replace(/\*$/, "")).filter(w => w.length > 1).slice(0, 24);
