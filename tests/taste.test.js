import test from "node:test";
import assert from "node:assert/strict";
import { buildModel, score, pickTop, signalOf, seriesKey, wildcard, deck, genreFamily, DEFAULT_TASTE } from "../src/lib/taste.js";
import { today, nightOf, sortTime, weekendOf } from "../src/lib/dates.js";
import { migrate, exportTaste, importTaste, EMPTY } from "../src/lib/store.js";
import { ACTION, PICK, whyOptions } from "../src/lib/taste.js";
import { findPeople, peopleOf, samePerson } from "../src/lib/people.js";
import { cleanLink, nameFromLink, nameKey } from "../src/lib/link.js";
import { about, subject, sameSubject } from "../src/lib/subjects.js";
import { SIGNS, gather, named, signOf, spot } from "../src/lib/pins.js";
import { status, nowMins, catchable, metres, inTown } from "../src/lib/near.js";
import { ics } from "../src/lib/calendar.js";
import { cleanTitle, decode, shape, styleOf } from "../api/_shape.js";

import ARTISTS from "../api/_artists.js";

let n = 0;
const ev = o => ({ id: ++n, title: `Show ${n}`, venue: "Barby", style: "indie", date: "2026-12-26", start: "21:00", tags: [], ...o });
const prefs = o => ({ ...EMPTY, ...o });
const sig = (e, a) => ({ [e.id]: signalOf(e, a) });

test("loved style is a pick, unknown style is not", () => {
  const m = buildModel(prefs());
  assert.ok(score(ev({}), m).score > 1);
  assert.ok(score(ev({ style: "mainstream" }), m).score < 1);
});

test("favourite venue lifts any style; hidden venue and never-style sink it", () => {
  assert.ok(score(ev({ venue: "Teder", style: "bars" }), buildModel(prefs())).score > 1);
  assert.equal(score(ev({}), buildModel(prefs({ hidden: ["Barby"] }))).score, -99);
  assert.equal(score(ev({}), buildModel(prefs({ never: ["indie"] }))).score, -99);
});

test("likes at a venue raise it, dislikes lower it, repeats saturate", () => {
  const likes = k => Object.assign({}, ...Array.from({ length: k }, () => sig(ev({ venue: "Zappa", style: "concerts", title: "" }), "like")));
  const s = k => score(ev({ venue: "Zappa", style: "concerts", title: "" }), buildModel(prefs({ signals: likes(k) }))).score;
  assert.ok(s(1) > s(0)); assert.ok(s(4) > 1); assert.ok(s(40) - s(10) < 1);
  const d = ev({ title: "Another one" });
  const m = buildModel(prefs({ signals: sig(d, "nope") }));
  assert.ok(score(ev({ title: "Else" }), m).score < score(ev({ title: "Else" }), buildModel(prefs())).score);
});

test("a rejected show stays rejected on its other dates", () => {
  const a = ev({ title: "Same Thing" }), b = ev({ title: "Same Thing", date: "2027-01-09" });
  assert.equal(score(b, buildModel(prefs({ signals: sig(a, "nope") }))).score, -99);
});

test("old signals fade", () => {
  const e = ev({ venue: "X", style: "talks", title: "" });
  const old = { 1: { ...signalOf(e, "like"), t: Date.now() - 600 * 864e5 } };
  assert.ok(Math.abs(buildModel(prefs({ signals: old })).sums.venue.X) < 0.1);
});

test("genre separates acts on the same stage", () => {
  const m = buildModel(prefs());
  const g = genre => score(ev({ artist: { name: "A", genre } }), m).score;
  assert.ok(g("Punk") > g("Pop"));
  assert.equal(genreFamily("Indie Rock"), "indie"); assert.equal(genreFamily("Hip-Hop/Rap"), "hiphop");
});

test("picks respect the cap, spread venues and skip repeats", () => {
  const evs = [...Array(8)].map(() => ev({})).concat(ev({ venue: "Ozen Bar" }), ev({ venue: "Levontin 7" }), ev({ title: "Dup" }), ev({ title: "Dup" }));
  const m = buildModel(prefs()), sc = new Map(evs.map(e => [e.id, score(e, m)]));
  const p = pickTop(evs, sc, 5);
  assert.equal(p.length, 5);
  assert.ok(new Set(p.map(e => e.venue)).size === 3);
  assert.equal(new Set(p.map(seriesKey)).size, 5);
});

test("the night rolls over at 6am and late sets belong to the evening before", () => {
  assert.equal(today(new Date("2026-12-25T23:30:00Z")), "2026-12-25");   // 01:30 on the 26th
  assert.equal(today(new Date("2026-12-26T05:00:00Z")), "2026-12-26");
  assert.equal(nightOf({ date: "2026-12-26", start: "01:00" }), "2026-12-25");
  assert.ok(sortTime({ start: "01:00" }) > sortTime({ start: "23:30" }));
  assert.deepEqual(weekendOf("2026-12-25"), ["2026-12-25", "2026-12-26"]);
  assert.deepEqual(weekendOf("2026-12-27"), ["2026-12-31", "2027-01-01", "2027-01-02"]);
});

test("old myTLV preferences carry over", () => {
  const p = migrate({ setup: true, styles: ["jazz"], favVenues: ["Teder"], liked: [5], cap: 10,
                      signals: { 5: { v: 1, venue: "Teder", style: "bars", tags: [], words: [], t: 1 } } });
  assert.deepEqual(p.love, ["jazz"]); assert.ok(p.saved[5]); assert.equal(p.signals[5].v, 1.5); assert.ok(p.setup);
  buildModel(p);
});

test("a taste code round-trips, Hebrew included", () => {
  const e = ev({ title: "רעש לבן", venue: "בר" });
  const p = prefs({ love: ["film"], signals: sig(e, "like"), saved: { 7: 1 } });
  const q = importTaste(exportTaste(p), prefs(), ACTION);
  assert.deepEqual(q.love, ["film"]); assert.equal(q.signals[e.id].venue, "בר"); assert.ok(q.saved[7]);
  assert.throws(() => importTaste("garbage", prefs(), ACTION));
});

test("calendar export crosses midnight", () => {
  const s = ics([ev({ title: "A, B", start: "23:00", end: "05:00", date: "2026-12-31" })]);
  assert.match(s, /DTEND;TZID=Asia\/Jerusalem:20270101T050000/); assert.match(s, /SUMMARY:A\\, B/);
});

test("titles are cleaned without losing content", () => {
  assert.equal(cleanTitle("Copy of Friday Mainstream | CAPPELLA 2512", "Cappella"), "Friday Mainstream");
  assert.equal(cleanTitle("MAOR BUZAGLO | TEL AVIV | 2502", "Moonchild"), "MAOR BUZAGLO");
  assert.equal(cleanTitle("רוקוויל | עשור בלעדיו", "Zappa"), "רוקוויל · עשור בלעדיו");
  assert.equal(decode("a &amp; b &#39;c&#39;"), "a & b 'c'");
  const club = { kind: "jazz_club", vibes: ["jazz"] };
  assert.equal(styleOf({ category: "music", subcategory: "jazz", tags: ["Jazz"], title: "המחווה לפינק פלויד" }, club), "concerts");
  assert.equal(styleOf({ category: "music", subcategory: "jazz", tags: ["Jazz"], title: "Tribute to Ella", description: "swing" }, club), "jazz");
  assert.equal(styleOf({ category: "cultural", subcategory: "film", tags: [] }, null), "film");
});

test("links people type become safe URLs", () => {
  assert.equal(cleanLink("@kuli.alma"), "https://www.instagram.com/kuli.alma");
  assert.equal(cleanLink("kulialma.com/events"), "https://kulialma.com/events");
  assert.equal(cleanLink(" http://a.co.il "), "http://a.co.il/");
  assert.equal(cleanLink(""), "");
  for (const bad of ["javascript:alert(1)", "mailto:a@b.com", "not a link", "hello", "127.0.0.1", "ftp://a.com"]) assert.equal(cleanLink(bad), null, bad);
  assert.equal(nameFromLink("https://www.instagram.com/kulialma/"), "kulialma");
  assert.equal(nameFromLink("https://www.instagram.com/p/abc/"), "instagram.com");
  assert.equal(nameFromLink("https://www.pasaz.co.il/x"), "pasaz.co.il");
  assert.equal(nameKey("Kuli-Alma"), nameKey("kuli alma"));
});

test("what is on right now", () => {
  const at = new Date("2026-12-26T00:30:00+02:00"), now = nowMins(at);      // Friday night, after midnight
  const club = ev({ style: "underground", date: "2026-12-25", start: "23:00" });
  const gig = ev({ date: "2026-12-25", start: "20:00" }), late = ev({ date: "2026-12-26", start: "01:00" });
  const long = ev({ date: "2026-12-25", start: "22:00", end: "03:00" }), sat = ev({ date: "2026-12-26", start: "21:00" }), none = ev({ date: "2026-12-25", start: null });
  assert.deepEqual([club, gig, late, long, sat, none].map(e => status(e, now)), ["on", "over", "soon", "on", "later", "unknown"]);
  const all = [club, gig, late, long, sat, none], ids = m => catchable(all, m, at).map(x => x.ev.id);
  assert.deepEqual(ids("now"), [club.id, late.id, long.id]);
  assert.deepEqual(ids("today"), [club.id, late.id, long.id, none.id]);
});

test("distances", () => {
  const m = metres([32.0665, 34.7745], [32.0755, 34.7745]);
  assert.ok(m > 990 && m < 1010, m);
  assert.ok(inTown([32.05, 34.75]) && !inTown([31.77, 35.21]));
});

test("someone new: a few swipes are enough, and the next hand leans towards them", () => {
  const styles = ["indie", "jazz", "stage", "film", "standup", "talks"];
  const pool = Array.from({ length: 120 }, (_, i) => ev({ style: styles[i % 6], venue: `V${i}` }));
  const blank = { love: [], never: [], favs: [] };
  const first = deck(pool, buildModel(prefs(blank)), {}, 10);
  const signals = Object.assign({}, ...first.map(e => sig(e, e.style === "jazz" ? "like" : "nope")));
  assert.ok(first.filter(e => e.style === "jazz").length >= 1);
  const m = buildModel(prefs({ ...blank, signals }));
  const next = deck(pool, m, signals, 5, "", first);
  assert.equal(next.filter(e => first.includes(e)).length, 0);
  assert.equal(next[0].style, "jazz");
});

test("an artist is found by the cleaned title too", () => {
  const [title, key] = Object.entries(ARTISTS.titles).find(([t]) => !/[|•/&;]/.test(t));
  const e = shape({ id: 1, title: `${title} | 25.12`, venue_name: "Barby", category: "music", subcategory: "live", tags: [] });
  assert.equal(e.artist?.name, ARTISTS.artists[key].name);
});

test("a super like teaches more than a like, and stays through a taste link's rules", () => {
  const a = ev({ id: 901, venue: "Shablul", style: "jazz", title: "Alpha" }), b = ev({ id: 902, venue: "Shablul", style: "jazz", title: "Beta" });
  const by = k => score(b, buildModel(prefs({ signals: sig(a, k) }))).score;
  assert.ok(by("super") > by("save") && by("save") > by("like"));
  assert.ok(by("never") < by("nope"));
});

test("the act's own preview wins over any other sound, and a found act counts as the artist", () => {
  const row = { id: 1, title: "Nobody Known 77", venue_name: "Barby", category: "music", subcategory: "live", tags: [] };
  assert.equal(shape(row, { kind: "vibe", preview: "x", name: "techno" }).sound.kind, "vibe");
  const a = shape(row, { kind: "artist", name: "Nobody", genre: "Jazz", preview: "p" });
  assert.equal(a.artist.preview, "p"); assert.equal(a.sound, undefined);
  assert.equal(shape(row).sound, undefined);
});

test("saying why makes a like count for that alone", () => {
  const night = { venue: "Zappa", style: "standup", title: "ערב מיוחד", people: ["שיר ראובן", "דרור קרן"] };
  const liked = why => { const e = ev(night), s = signalOf(e, "like"); return buildModel(prefs({ signals: { [e.id]: { ...s, ...(why && { why }) } } })); };
  const at = (m, o) => score(ev({ title: "Else", venue: "X", style: "film", ...o }), m).score;
  const plain = liked(), her = liked(["person:שיר ראובן"]), place = liked(["venue"]);
  assert.ok(at(her, { people: ["שיר ראובן"] }) > at(plain, { people: ["שיר ראובן"] }));
  assert.equal(at(her, { people: ["דרור קרן"] }), at(her, {})); assert.equal(at(her, { venue: "Zappa" }), at(her, {}));
  assert.ok(at(place, { venue: "Zappa" }) > at(plain, { venue: "Zappa" })); assert.equal(at(place, { people: ["שיר ראובן"] }), at(place, {}));
  assert.deepEqual(whyOptions(signalOf(ev(night), "like")).map(x => x[0]), ["person", "person", "venue", "style", "theme"]);
  assert.equal(whyOptions({ ...signalOf(ev(night), "like"), people: ["א א", "ב ב", "ג ג"] })[2][0], "venue");
});

test("following someone lifts their nights over a style never wanted, not over a hidden place", () => {
  const m = o => buildModel(prefs({ people: ["שיר ראובן"], never: ["standup"], ...o })), e = ev({ style: "standup", people: ["שיר ראובן"] });
  assert.ok(score(e, m()).score > 1); assert.deepEqual(score(e, m()).reason, ["follow", "שיר ראובן"]);
  assert.equal(score(e, m({ hidden: ["Barby"] })).score, -99);
  assert.equal(score(ev({ style: "standup" }), m()).score, -99);
});

test("nights they were at teach the most, and a play already seen is not picked again", () => {
  const e = ev({ style: "stage", title: "קברט", venue: "Cameri", people: ["רן דנקר"] });
  const m = a => buildModel(prefs({ signals: { [e.id]: { ...signalOf(e, a), been: true } } })), other = ev({ style: "stage", title: "אחר", venue: "Cameri" });
  assert.ok(score(other, m("loved")).score > score(other, m("liked")).score && score(other, m("liked")).score > score(other, m("bad")).score);
  assert.ok(score({ ...e, id: "again" }, m("loved")).score < score(other, m("loved")).score);
});

test("people are found by part of a name and in either script", () => {
  const L = [ev({ people: ["שיר ראובן"] }), ev({ people: ["דרור קרן", "שיר ראובן"] }), ev({ artist: { name: "Guy Mintus" }, people: ["גיא מינטוס"] }), ev({ people: ["משיר לוי"] })];
  assert.equal(findPeople("שיר ראובן", L)[0].events.length, 2); assert.equal(findPeople("ראובן", L)[0].name, "שיר ראובן");
  assert.equal(findPeople("Shir Reuven", L)[0].name, "שיר ראובן"); assert.equal(findPeople("גיא מינטוס", L)[0].name, "Guy Mintus");
  assert.deepEqual(peopleOf(L[2]), ["Guy Mintus"]); assert.ok(!samePerson("דן לוי", "דין לוי")); assert.deepEqual(findPeople("ab", L), []);
});

test("reasons, people and past nights travel in the taste link", () => {
  const e = ev({ people: ["שיר ראובן"] }), p = prefs({ people: ["דרור קרן"], signals: { [e.id]: { ...signalOf(e, "loved"), been: true, why: ["venue"] } } });
  const q = importTaste(exportTaste(p), prefs(), ACTION), s = q.signals[e.id];
  assert.deepEqual([q.people, s.people, s.why, s.been, s.v], [["דרור קרן"], ["שיר ראובן"], ["venue"], true, 3]);
});

import { alike, clock, comingMoves, comingNights, happyAt, openAt, rankPlaces, sortShows } from "../src/lib/around.js";
test("happy hours know the day, the late ones after midnight, and when they are over", () => {
  const p = { happy: { days: [6], at: [["18:00", "20:00"], ["00:00", "02:00"]], deal: "" }, hours: { 6: ["18:00", "02:00"] } }, at = s => clock(new Date(s));
  assert.equal(happyAt(p, at("2026-12-26T19:00:00+02:00")).st, "on"); assert.equal(happyAt(p, at("2026-12-26T16:00:00+02:00")).from, "18:00");
  assert.equal(happyAt(p, at("2026-12-26T21:00:00+02:00")).from, "00:00"); assert.equal(happyAt(p, at("2026-12-27T01:00:00+02:00")).st, "on");
  assert.equal(happyAt(p, at("2026-12-27T03:00:00+02:00")).st, "over"); assert.equal(happyAt(p, at("2026-12-27T19:00:00+02:00")), null);
  assert.ok(openAt(p, at("2026-12-27T01:00:00+02:00")) && !openAt(p, at("2026-12-26T12:00:00+02:00")));
});
test("a liked place brings its sister places first, then similar ones; it never touches events", () => {
  const P = [{ id: "a", kind: "cocktail", group: "g", name: "A" }, { id: "b", kind: "eat", group: "g", name: "B" }, { id: "c", kind: "cocktail", name: "C", vibe: ["late"] }, { id: "d", kind: "eat", name: "D" }];
  const r = rankPlaces(P, { yes: ["a"], no: [] }), s = i => r.get(i).score;
  assert.ok(s("b") > s("c") && s("c") > s("d")); assert.equal(r.get("b").like.id, "a"); assert.equal(rankPlaces(P, { yes: [], no: ["a"] }).get("a").score, -99);
  assert.ok(rankPlaces(P, { yes: [], no: ["a"] }).get("c").score < 0); assert.equal(alike(P[0], P[0]), 0);
});
test("weekly nights land on their next day, goodbyes come first, exhibitions sort by urgency", () => {
  const N = comingNights([{ id: "w", days: [3], until: "2027-01-27" }, { id: "gone", days: [3], until: "2026-12-29" }, { id: "d", date: "2027-01-04" }, { id: "old", date: "2026-12-01" }], "2026-12-26");
  assert.deepEqual(N.map(x => [x.id, x.on]), [["w", "2026-12-30"], ["d", "2027-01-04"]]);
  assert.deepEqual(comingMoves([{ id: 1, type: "opening", date: "2026-12-20" }, { id: 2, type: "closing", date: "2026-12-31" }, { id: 3, type: "closing", date: "2026-12-01" }, { id: 4, type: "opening", date: "2026-06-01" }], "2026-12-26").map(m => m.id), [2, 1]);
  const S = sortShows([{ id: "l", from: "2026-11-01", to: "2026-12-31" }, { id: "o", from: "2026-11-01", to: "2027-03-01" }, { id: "s", from: "2027-01-08", to: "2027-04-30" }, { id: "y", from: "2025-01-01", to: "2027-12-31" }, { id: "x", to: "2026-12-01" }], "2026-12-26");
  assert.deepEqual([S.last, S.on, S.soon, S.long].map(L => L.map(x => x.id).join()), ["l", "o", "s", "y"]);
});

import { QUIET } from "../src/lib/taste.js";
test("independent and regular cinemas are different styles; markets, tours and books are found by title", () => {
  const f = { category: "cultural", subcategory: "film", tags: ["Film"] }, m = title => styleOf({ category: "music", subcategory: "live", title, tags: [] }, null);
  assert.equal(styleOf(f, { kind: "cinema" }), "film"); assert.equal(styleOf(f, { kind: "multiplex" }), QUIET);
  assert.equal(m("סיור מודרך בגן הבוטני"), "tours"); assert.equal(m('קריאה ברומן "2666” עם יובל פלוטקין'), "books"); assert.equal(m("בשביל השוק: יריד תקליטים"), "markets");
  assert.equal(m("SecretFM - Tour 2027"), "concerts"); assert.equal(m("גולדרינג / הופעת השקה"), "concerts"); assert.equal(m("The Night Market Band"), "concerts");
});

import { canBook, placeAway, placeDeck } from "../src/lib/around.js";
import { MODES, nextWith, oldCity, parseDay } from "../src/lib/modes.js";
import { STYLES as ALL } from "../src/lib/taste.js";
test("a subject: found in both languages, whole words, and about it rather than mentioning it", () => {
  const E = (title, description = "", x = {}) => ({ id: 1, title, description, tags: [], style: "talks", ...x }), is = (q, e, also) => about(e, subject(q, also));
  assert.equal(is("climate", E("ערב על משבר האקלים")), 2); assert.equal(is("משבר האקלים", E("Climate change: what now")), 2); assert.equal(is("climate", E("Talk", "", { tags: ["Climate"] })), 2);
  assert.equal(is("Beethoven", E("רסיטל", "יצירות של בטהובן וברהמס", { style: "classical" })), 2); assert.equal(is("Beethoven", E("סרט", "ברקע מתנגן בטהובן", { style: "film" })), 1);
  assert.equal(is("sex", E("Sexy Fish")), 0); assert.equal(is("sex", E("מוניקה סקס והיהודים")), 0); assert.equal(is("sex", E("הרצאה על מיניות")), 2); assert.equal(is("sex", E("מסיבה", "אוכל, סקס ורוקנרול")), 1);
  for (const q of ["90s music", "90's", "שנות ה-90", "מוזיקת שנות ה־90", "ניינטיז"]) assert.equal(is(q, E("תל אביב חוזרת לניינטיז", "", { style: "mainstream" })), 2, q);
  assert.equal(is("90s music", E("90s cinema", "", { style: "film" })), 0); assert.equal(is("90s", E("פסטיבל ה-90 לתזמורת", "", { style: "classical" })), 0);
  assert.equal(is("kombucha", E("ערב תסיסה")), 0); assert.equal(is("kombucha", E("ערב תסיסה"), ["תסיסה"]), 2);
  assert.ok(sameSubject([{ q: "climate" }], subject("משבר האקלים"))); assert.ok(!sameSubject([{ q: "90s" }], subject("90s music")));
  const m = buildModel({ ...DEFAULT_TASTE, signals: {}, never: ["talks"], people: [], subjects: [{ q: "climate" }] }), s = score(E("משבר האקלים"), m);
  assert.ok(s.score > PICK); assert.deepEqual(s.reason, ["subject", "climate"]);
});
test("the map: close places join into one circle and come apart when zoomed in", () => {
  const P = [{ at: [32.0633, 34.7705], n: "a" }, { at: [32.0637, 34.7709], n: "b" }, { at: [32.0852, 34.7818], n: "c" }];
  const far = gather(P, 13), near = gather(P, 18);
  assert.deepEqual(far.map(g => g.pins.length).sort(), [1, 2]); assert.equal(near.length, 3);
  for (const z of [11, 13, 15, 17]) { const g = gather(P, z).map(x => spot(x.at, z)); g.forEach((a, i) => g.slice(i + 1).forEach(b => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 45))); }
  assert.ok(MODES.flatMap(m => m.styles || []).every(s => SIGNS[signOf(s)]));
  const G = [{ at: P[0].at, name: "Levontin 7" }, { at: [32.0633, 34.7709], name: "Rabbit" }];
  assert.equal(named(G, 16).size, 1); assert.equal(named(G, 19).size, 2);
});
test("the day filter: every style belongs to exactly one kind, and links keep working", () => {
  assert.deepEqual(MODES.flatMap(m => m.styles || []).sort(), [...ALL].sort());
  assert.deepEqual(parseDay("2026-12-29/eat"), { day: "2026-12-29", mode: "eat", place: null });
  assert.deepEqual(parseDay("eat/p-%D7%90"), { day: null, mode: "eat", place: "p-א" }); assert.deepEqual(parseDay("2026-12-29"), { day: "2026-12-29", mode: null, place: null }); assert.deepEqual(parseDay("2026-12-29/nonsense").mode, null);
  assert.deepEqual([oldCity("art"), oldCity("food"), oldCity("p-x")], ["art", "eat", "eat/p-x"]);
  assert.equal(nextWith({ "2026-12-28": [{ style: "jazz" }], "2026-12-30": [{ style: "tours" }] }, "2026-12-26", ["tours", "markets"]), "2026-12-30");
});
test("places: swiping learns traits, never deals a card twice, and leaves room for something different", () => {
  const mk = (id, cuisine, vibe = []) => ({ id, name: id, kind: cuisine ? "eat" : "bar", cuisine, vibe, reviews: 500, rating: 4.5 });
  const P = [mk("t1", "thai"), mk("t2", "thai"), mk("i1", "italian"), mk("i2", "italian"), mk("b1", null, ["late"]), mk("b2", null, ["late"])];
  const f = { yes: ["t1"], no: ["i1"], top: ["i1"], pass: ["b1"] }, r = rankPlaces(P, f), s = i => r.get(i).score;
  assert.ok(s("t2") > s("b2") && s("b2") > s("i2")); assert.equal(r.get("t2").like.id, "t1");
  assert.ok(rankPlaces(P, { yes: ["t1"], no: [], top: ["t1"] }).get("t2").score > s("t2") - 0.01);
  assert.deepEqual(placeDeck(P, f, 9).map(p => p.id).sort(), ["b2", "i2", "t2"]); assert.equal(placeAway(P, f, "x").kind, "bar");
});
test("let me know: only what was asked for, only once it takes bookings, even if its headline changed", () => {
  const M = [{ id: "a", name: "ARC", book: "u" }, { id: "b", name: "OKU" }, { id: "c", name: "עפריט", book: "v" }];
  assert.deepEqual(canBook(M, { old: { n: "arc" }, b: { n: "OKU" } }).map(m => m.id), ["a"]); assert.deepEqual(canBook(M), []);
});

import { FOLLOWABLE, booking, watchSoldOut } from "../src/lib/follow.js";
import { topicsOf as topicsFor } from "../api/_shape.js";
test("classical is its own style, with orchestral, chamber and voice to follow", () => {
  const s = (title, o = {}, v = { kind: "arena", vibes: ["classical"] }) => styleOf({ category: "music", subcategory: "live", tags: [], title, ...o }, v);
  assert.equal(s("בטהובן ועוד", { subcategory: "classical" }), "classical"); assert.equal(s("רוקברי סיסטרז – Shake, Twist & Shout"), "concerts"); assert.equal(s("מוצרט ובטהובן"), "classical"); assert.equal(s("איה כורם", { tags: ["Classical"], description: "פסטיבל החורף - היכל התרבות" }), "concerts"); assert.notEqual(s("BarlevY quartet", { subcategory: "classical" }, { kind: "live_club", vibes: ["indie"] }), "classical"); assert.deepEqual(topicsFor({ title: "PURIM FESTIVAL" }, "mainstream"), []);
  const k = (title, source = "x", description = "") => topicsFor({ title, source, description }, "classical").join();
  assert.equal(k("הצ'לו הרומנטי", "venue_ico"), "orchestral"); assert.equal(k("רביעיית רחביה. שלוש יצירות מופת", "venue_annette", "חברי התזמורת הפילהרמונית"), "chamber");
  assert.equal(k("הרקוויאם של ורדי - התזמורת הסימפונית ירושלים"), "orchestral,voice"); assert.equal(k("אנסמבל סולני תל אביב: גאלה"), "orchestral"); assert.deepEqual(topicsFor({ title: "פסטיבל הסרטים" }, "film"), ["festival"]);
  assert.equal(new Set(FOLLOWABLE).size, FOLLOWABLE.length);
});
const bk = (E, prefs) => { const p = { saved: {}, signals: {}, people: [], favs: [], hidden: [], love: [], never: [], ...prefs }; const m = buildModel(p, T0); return booking(E, new Map(E.map(e => [e.id, score(e, m, 1)])), p, "2026-12-26", T0); };
const T0 = Date.parse("2026-12-27T10:00:00Z"), be = (id, title, added, o = {}) => ({ id, title, venue: "V", date: "2027-01-10", start: "20:00", style: "classical", topics: ["orchestral"], tags: [], ticket: "u", added, ...o }), N = "2026-12-27T00:00:00Z";
test("just went on sale: followed or to their taste, once per show, never the backlog", () => {
  const E = [be(1, "Old", null), be(2, "Old", N), be(3, "Fresh", N), be(4, "Fresh", N, { date: "2027-01-11" }), be(5, "Quartet", N, { topics: ["chamber"] }), be(6, "Full", N, { tags: ["Sold Out"] }), be(7, "Gratis", N, { price_min: 0 })];
  const r = bk(E, { topics: { orchestral: 1 } });
  assert.deepEqual(r.news.map(x => [x.ev.id, x.why]), [[3, ["topic", "orchestral"]]]); assert.equal(r.unseen, 1);
  assert.equal(bk(E, { topics: { orchestral: 1 }, bookSeen: T0 }).unseen, 0); assert.equal(bk(E, {}).news.length, 0);
  assert.equal(bk(E, { topics: { orchestral: 1 }, hidden: ["V"] }).news.length, 0);
});
test("removed from just went on sale: the show stays away on its other dates too", () => {
  const E = [be(3, "Fresh", N), be(4, "Fresh", N, { date: "2027-01-11" }), be(5, "Other", N)], topics = { orchestral: 1 };
  const r = bk(E, { topics, signals: { 3: signalOf(E[0], "nope", T0) } });
  assert.deepEqual(r.news.map(x => x.ev.id), [5]); assert.ok(!r.ahead.some(e => e.title === "Fresh"));
  assert.equal(bk([be(1, "B", null), be(3, "B", N, { date: "2027-02-01" })], { saved: { 1: 1 }, signals: { 3: { v: -1, t: T0, words: [], tags: [] } } }).news.length, 0);
});
test("wanted: needs tickets, sold out, back again, a date added, done", () => {
  const E = [be(1, "A", null), be(2, "B", null, { tags: ["Sold Out"] }), be(3, "B", N, { date: "2027-02-01" })];
  let r = bk(E, { saved: { 1: 1, 2: 1 } });
  assert.deepEqual([r.need.map(e => e.id), r.out.map(e => e.id), r.news.map(x => [x.ev.id, x.why[0]])], [[1], [2], [[3, "date"]]]);
  assert.deepEqual(bk(E, { saved: { 1: 1 }, got: { 1: 1 } }).need, []);
  const p = watchSoldOut(E, { saved: { 2: 1 } }, 5); assert.equal(p.gone[2], 5); assert.equal(watchSoldOut(E, p), null);
  const F = E.map(e => ({ ...e, tags: [] })), q = watchSoldOut(F, p, T0); assert.equal(q.back[2], T0);
  r = bk(F.slice(0, 2), q); assert.deepEqual(r.news.map(x => [x.ev.id, x.why[0]]), [[2, "back"]]);
});

import { tabitLink, tableNights, tableTimes, toUtc } from "../src/lib/table.js";
test("a table on Tabit: UTC with the season's offset, after midnight counted by the evening before", () => {
  // The three examples in Tabit's own guide.
  assert.equal(toUtc("2026-11-05", "20:00"), "2026-11-05T18:00:00Z"); assert.equal(toUtc("2026-11-27", "00:30"), "2026-11-26T22:30:00Z"); assert.equal(toUtc("2026-11-06", "01:00"), "2026-11-05T23:00:00Z");
  assert.equal(toUtc("2027-07-01", "20:00"), "2027-07-01T17:00:00Z");
  const p = { hours: { 0: ["18:00", "01:00"], 1: ["12:00", "23:00"] } }, at = new Date("2026-12-27T17:10:00Z");       // Sunday 19:10
  assert.deepEqual(tableTimes(p, "2026-12-27", at), ["19:30", "20:00", "20:30", "21:00", "21:30", "22:00", "22:30", "23:00", "23:30", "00:00"]);
  assert.deepEqual(tableNights(p, at, 8), ["2026-12-27", "2026-12-28", "2027-01-03"]); assert.equal(tableTimes(p, "2026-12-28", at)[0], "12:00");
  assert.match(tabitLink("a".repeat(24), "2027-01-03", "20:30", 4), /orgId=a{24}&timestamp=2027-01-03T18:30:00Z&seats_count=4&createReservation=true$/);
});

import { addDiary, packDiary, readDiary } from "../src/lib/diary.js";
test("own tickets: travel in a link, come once, and a place we do not list still teaches food", async () => {
  const code = await packDiary([["Big Show", "Barby", "2020-01-02", "indie", ["Ann"]], ["@", "Sushi Far", null, "2021-02-03", "eat", "japanese", ["date"], 3], ["Big Show"], [7], ["x", null, "bad", "nope"]]);
  assert.match(code, /^[\w-]+$/);
  const list = await readDiary(code); assert.deepEqual(list.map(x => x.id), ["been-bigshow", "went-sushifar", "been-x"]); assert.equal(list[2].style, null); assert.equal(list[2].date, null);
  const p = addDiary({ signals: {}, food: { yes: [], no: [] }, notMe: ["been-x"] }, list); assert.equal(p.diary.length, 2); assert.equal(addDiary(p, list).diary.length, 2);
  const P = [{ id: "j", name: "J", kind: "eat", cuisine: "japanese", vibe: [] }, { id: "m", name: "M", kind: "eat", cuisine: "meat", vibe: [] }];
  const r = rankPlaces(P, { ...p.food, yes: ["went-sushifar"] }); assert.ok(r.get("j").score > r.get("m").score); assert.equal(r.size, 2);
  await assert.rejects(readDiary("zzz"));
});

import { PASSIVE, learned, outOf } from "../src/lib/taste.js";
const no = (e, why) => ({ ...signalOf(e, "nope"), ...(why && { why }) });
test("removed from a list: the show goes on all dates, but 'can't that day' takes only that one", () => {
  const a = ev({ title: "Hamlet", style: "stage" }), b = ev({ title: "Hamlet", style: "stage" }), c = ev({ title: "Other", style: "stage" });
  let out = outOf({ [a.id]: no(a) }); assert.deepEqual([a, b, c].map(out), [true, true, false]);
  out = outOf({ [a.id]: no(a, ["busy"]) }); assert.deepEqual([a, b, c].map(out), [true, false, false]);
});
test("too expensive, seen it and can't that day say nothing about the kind; the price is learned", () => {
  const dear = ev({ title: "Gala", price_min: 300 }), same = ev({ title: "Fresh", venue: "Barby" }), like = m => score(same, m).score, none = buildModel(prefs());
  for (const w of ["price", "busy", "seen"]) assert.equal(like(buildModel(prefs({ signals: { [dear.id]: no(dear, [w]) } }))), like(none), w);
  assert.ok(like(buildModel(prefs({ signals: { [dear.id]: no(dear) } }))) < like(none));
  const m = buildModel(prefs({ signals: { [dear.id]: no(dear, ["price"]) } }));
  assert.ok(score(ev({ title: "Big", price_min: 320 }), m).score < score(ev({ title: "Small", price_min: 80 }), m).score - 2);
  assert.ok(learned(m).some(f => f.kind === "price" && f.key === 300));
  assert.ok(whyOptions(no(dear)).some(x => x[0] === "price")); assert.ok(!whyOptions(signalOf(dear, "like")).some(x => ["price", "busy", "seen"].includes(x[0])));
});
test("what was only looked at teaches a little, from the next visit, and is never an answer", () => {
  const e = ev({ venue: "Teder" }), s = signalOf(e, "look"), p = prefs({ signals: { [e.id]: s } }), w = m => m.sums.venue.Teder || 0;
  assert.equal(w(buildModel(p, Date.now(), s.t - 1)), 0);
  const v = w(buildModel(p, Date.now(), s.t + 1)); assert.ok(v > 0 && v < 0.2);
  assert.ok([...PASSIVE].every(a => ACTION[a] <= 1)); assert.equal(outOf(p.signals)(e), false);
  assert.ok(deck([e], buildModel(p), p.signals).length === 1);
});
test("a place turned down for its price says nothing about its kitchen", () => {
  const P = [{ id: "a", kind: "eat", cuisine: "thai", price: 4, vibe: [] }, { id: "b", kind: "eat", cuisine: "thai", price: 1, vibe: [] }, { id: "c", kind: "eat", cuisine: "greek", price: 4, vibe: [] }];
  const s = (why, id) => rankPlaces(P, { yes: [], no: ["a"], ...(why && { why: { a: why } }) }).get(id).score;
  assert.ok(s(null, "b") < s(["price:4"], "b")); assert.ok(s(["price:4"], "c") < s(["cuisine:thai"], "c"));
  const back = importTaste(exportTaste({ ...EMPTY, food: { yes: [], no: ["a"], top: [], why: { a: ["price:4"] } } }), EMPTY, ACTION);
  assert.deepEqual(back.food.why, { a: ["price:4"] });
});

import { AHEAD, ahead } from "../src/lib/taste.js";
import { byNight as nightly } from "../src/lib/taste.js";
import { longGone } from "../src/lib/dates.js";
test("two weeks ahead: taste only, a few a day, a run once, saved nights always", () => {
  const mon = [...Array(6)].map((_, i) => ev({ date: "2031-01-06", start: "23:59", venue: `V${i}` })), run = ["2031-01-07", "2031-01-08", "2031-01-20"].map(date => ev({ title: "Run", date }));
  const off = ev({ date: "2031-01-09", style: "standup" }), kept = ev({ date: "2031-01-10", style: "standup", title: "Kept" }), late = ev({ date: "2031-01-20", title: "Too far" });
  const all = [...mon, ...run, off, kept, late], m = buildModel(prefs({ love: ["indie"] })), sc = new Map(all.map(e => [e.id, score(e, m)]));
  const get = (saved = {}, styles) => ahead(nightly(all), sc, "2031-01-06", saved, styles), a = get({ [kept.id]: 1 });
  assert.equal(AHEAD, 14); assert.deepEqual(a.map(d => d.day), ["2031-01-06", "2031-01-07", "2031-01-10"]);
  assert.equal(a[0].list.length, 3); assert.equal(a[0].more, 3); assert.equal(a[1].dates.get(run[0].id), 1); assert.deepEqual(a[2].list, [kept]);
  assert.equal(get({ [run[1].id]: 1 }).find(d => d.list.some(e => e.title === "Run")).day, "2031-01-08");
  assert.deepEqual(get({}, ["film"]), []); assert.deepEqual(parseDay("next/music"), { day: "next", mode: "music", place: null });
  const c = { date: "2031-01-06", time: "22:00" }; assert.equal(longGone(ev({ date: "2031-01-06", start: "20:00" }), "2031-01-06", c), true);
  assert.equal(longGone(ev({ date: "2031-01-06", start: "21:30" }), "2031-01-06", c), false); assert.equal(longGone(ev({ date: "2031-01-07", start: "10:00" }), "2031-01-06", c), false);
});

test("one night someone suggests: cleaned, dated, never in the past", async () => {
  const { cleanNight } = await import("../api/requests.js");
  const n = { title: "  Sunset   gig ", venue: "Migdalor", date: "2026-12-26", start: "16:30", kind: "music", link: "@migdalor" };
  assert.deepEqual(cleanNight(n, "2026-12-26"), { title: "Sunset gig", venue: "Migdalor", date: "2026-12-26", start: "16:30", kind: "music", link: "https://www.instagram.com/migdalor" });
  assert.equal(cleanNight({ ...n, date: "2026-12-01" }, "2026-12-26").error, "date");
  assert.equal(cleanNight({ ...n, date: "2027-02-31" }, "2026-12-26").error, "date");
  assert.equal(cleanNight({ ...n, title: "!!" }, "2026-12-26").error, "name");
  assert.equal(cleanNight({ ...n, link: "javascript:alert(1)" }, "2026-12-26").error, "link");
  assert.deepEqual([cleanNight({ ...n, kind: "x", start: "late", link: "" }, "2026-12-26")].map(x => [x.kind, x.start, x.link])[0], ["talk", null, null]);
});

import { standouts } from "../src/lib/taste.js";
test("dots on the date strip: what beats the usual pick, not how many picks there are", () => {
  const usual = d => [...Array(8)].map(() => ev({ date: d })), star = ev({ date: "b" }), own = ev({ date: "c", mine: true });
  const by = { a: usual("a"), b: [...usual("b"), star], c: [own], d: [] }, of = d => by[d];
  const sc = new Map(Object.values(by).flat().map(e => [e.id, { score: e === own ? 50 : e === star ? 10 : 4.9 }]));
  assert.deepEqual(standouts(["a", "b", "c", "d"], of, sc), { a: [], b: [star.id], c: [], d: [] });
  assert.deepEqual(standouts(["a"], of, sc), { a: [] });
  assert.deepEqual(standouts(["d"], of, sc), { d: [] });
});

import { nextShowing, synopsis } from "../src/lib/dates.js";
test("a film moves on to its next showing today, and says what it is about", () => {
  const e = ev({ start: "17:45", ticket: "t", link: "l", title: "Film", description: "14:30 / 17:45 / 21:15\n174 דק׳ | You Can See Everything\nA film crew follows her for three years, until nothing is certain." });
  const at = time => nextShowing(e, "2026-12-26", { date: "2026-12-26", time });
  assert.equal(at("14:00"), e);
  assert.deepEqual([at("18:00").start, at("18:00").ticket], ["21:15", "l"]);
  assert.equal(at("22:00"), e);
  assert.equal(nextShowing(e, "2026-12-25", { date: "2026-12-25", time: "18:00" }), e);
  assert.ok(synopsis(e).startsWith("You Can See Everything\nA film crew"));
  assert.equal(synopsis(ev({ description: "90 דק׳ | X" })), "");
  assert.equal(synopsis(ev({ title: "סולאריס", description: "ברה\"מ / 1972\nסולאריס | Solaris עיבודו של טרקובסקי לרומן מדע בדיוני ידוע" })), "Solaris\nעיבודו של טרקובסקי לרומן מדע בדיוני ידוע");
});
