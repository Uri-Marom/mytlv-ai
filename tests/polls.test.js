import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { change, look, page } from "../api/polls.js";
import { around as near, cleanOption, dateIn, likelyNight, sharedNight, finalists, leaders, mine, optionKey, withVote } from "../src/lib/poll.js";
import { answer, indexOf, readAsk } from "../src/lib/ask.js";

const db = new PGlite();
const sql = async (s, ...v) => (await db.query(s.reduce((a, x, i) => `${a}$${i}${x}`), v)).rows;
const uri = { key: "uri-uri-uri-uri-uri", name: "Uri" }, dana = { key: "dana-dana-dana-dana", name: "Dana" }, noa = { key: "noa-noa-noa-noa-noa", name: "Noa" };
const opt = (title, o) => ({ title, date: "2027-01-02", ...o });

test("a group poll: open, add, vote, final, choose", async () => {
  assert.equal((await change(sql, { do: "new", key: uri.key, title: "Saturday", options: [opt("A")] })).body.error, "who");
  const made = await change(sql, { do: "new", ...uri, title: " Saturday  night ", options: [opt("A", { ref: "5" }), opt("B"), opt("C")] });
  assert.equal(made.status, 201);
  let p = made.body; const id = p.id, [a, b, c] = p.options.map(o => o.id);
  assert.deepEqual([p.title, p.owner, p.voters.length, p.options[0].yes], ["Saturday night", true, 1, [p.me]]);

  // Someone opens the link: sees everything, no secrets, and is nobody until they do something.
  p = await look(sql, id, dana.key);
  assert.deepEqual([p.me, p.owner], [null, false]);
  assert.ok(!JSON.stringify(p).includes("secret") && !JSON.stringify(p).includes(uri.key));
  assert.equal((await change(sql, { do: "vote", id, key: dana.key, option: a, v: 1 })).body.error, "who");
  p = (await change(sql, { do: "vote", id, ...dana, option: a, v: -1 })).body;
  assert.equal(p.options[0].no[0], p.me);
  p = (await change(sql, { do: "vote", id, ...dana, option: b, v: 1 })).body;
  assert.deepEqual(leaders(p.options), [b]);

  // Adding what is there already is a + for it.
  p = (await change(sql, { do: "add", id, ...noa, option: opt("A", { ref: "5" }) })).body;
  assert.deepEqual([p.options.length, p.options[0].yes.length], [3, 2]);
  p = (await change(sql, { do: "add", id, ...noa, option: opt("D", { link: "example.com", image: "https://spy.example/x.png" }) })).body;
  const d = p.options[3];
  assert.deepEqual([d.ev.link, d.ev.image, d.by], ["https://example.com/", null, p.me]);

  // A vote can be changed and taken back.
  await change(sql, { do: "vote", id, ...dana, option: a, v: 1 });
  p = (await change(sql, { do: "vote", id, ...dana, option: a, v: 0 })).body;
  assert.deepEqual([p.options[0].yes.length, p.options[0].no.length], [2, 0]);

  // Others' options: only whoever opened the poll takes them out; anyone brings them back.
  assert.equal((await change(sql, { do: "cut", id, ...dana, option: d.id, on: true })).status, 403);
  assert.equal((await change(sql, { do: "final", id, ...dana, on: true })).status, 403);
  await change(sql, { do: "vote", id, ...dana, option: c, v: -1 });
  p = (await change(sql, { do: "final", id, ...uri, on: true })).body;
  assert.deepEqual([p.final, p.options.filter(o => !o.cut).map(o => o.id)], [true, [a, b, d.id]]);
  p = (await change(sql, { do: "cut", id, ...dana, option: c, on: false })).body;
  assert.equal(p.options.find(o => o.id === c).cut, false);
  p = (await change(sql, { do: "choose", id, ...uri, option: a })).body;
  assert.equal(p.chosen, a);
  p = (await change(sql, { do: "choose", id, ...uri, option: null })).body;
  assert.equal(p.chosen, null);

  // An option of another poll cannot be voted on through this one.
  const other = (await change(sql, { do: "new", ...uri, title: "X", options: [opt("Z")] })).body;
  assert.equal((await change(sql, { do: "vote", id, ...dana, option: other.options[0].id, v: 1 })).status, 404);
  assert.equal(await look(sql, "nope"), null);
  assert.equal((await change(sql, { do: "vote", id: "AAAAAAAAAAAA", ...dana, option: a, v: 1 })).status, 404);
});

test("one evening: only where is open", async () => {
  const late = opt("Late set", { date: "2027-01-03", start: "01:00" }), other = opt("Sunday", { date: "2027-01-03", start: "20:00" }), dinner = opt("Dinner", { date: null });
  assert.equal((await change(sql, { do: "new", ...uri, title: "Sat", night: "2027-01-02", options: [other] })).body.error, "night");
  let p = (await change(sql, { do: "new", ...uri, title: "Sat", night: "2027-01-02", time: "21:00", options: [late, dinner] })).body;
  assert.deepEqual([p.night, p.time, p.options.length], ["2027-01-02", "21:00", 2]);
  assert.equal((await change(sql, { do: "add", id: p.id, ...dana, option: other })).body.error, "night");
  // An open poll that settles on an evening: the rest wait outside, and cannot come back while it lasts.
  p = (await change(sql, { do: "new", ...uri, title: "Any", options: [late, dinner, other] })).body;
  const id = p.id, sunday = p.options[2].id;
  assert.equal((await change(sql, { do: "when", id, ...dana, night: "2027-01-02" })).status, 403);
  await change(sql, { do: "choose", id, ...uri, option: sunday });
  p = (await change(sql, { do: "when", id, ...uri, night: "2027-01-02", time: "x" })).body;
  assert.deepEqual([p.options.map(o => o.cut), p.time, p.chosen], [[false, false, true], null, null]);
  assert.equal((await change(sql, { do: "cut", id, ...uri, option: sunday, on: false })).body.error, "night");
  p = (await change(sql, { do: "final", id, ...uri, on: false })).body;
  assert.equal(p.options[2].cut, true);
  p = (await change(sql, { do: "when", id, ...uri, night: null })).body;       // back by itself
  assert.deepEqual([p.night, p.options[2].cut], [null, false]);
  assert.deepEqual([near({ start: "01:00" }, "23:00"), near({ start: "19:00" }, "21:00"), near({}, "21:00")], [true, false, true]);
  assert.deepEqual([likelyNight([other, late, dinner, late], "2026-12-27"), likelyNight([dinner], "2026-12-27")], ["2027-01-02", "2026-12-27"]);
  assert.deepEqual([sharedNight([late, dinner]), sharedNight([late, other]), dateIn("2027-01-02", "01:00")], ["2027-01-02", null, "2027-01-03"]);
});

test("the page behind the link names the options and escapes them", () => {
  const h = page({ title: `<b>"Sat"`, options: [{ ev: { title: "A<script>" } }, { cut: true, ev: { title: "Gone" } }] }, "ABCDEFGHJKLM", "https://x");
  assert.ok(!h.includes("<b>") && !h.includes("A<script>") && !h.includes("Gone") && h.includes("/#/poll/ABCDEFGHJKLM"));
  assert.ok(!page(null, `"><script>evil`, "https://x").includes("evil"));
});

test("ranking: points, then fewer who mind; level ones stay together", () => {
  const o = (id, y, n, cut) => ({ id, cut, yes: Array(y).fill(1), no: Array(n).fill(2) });
  assert.deepEqual(leaders([o(1, 4, 1), o(2, 3, 0)]), [2]);
  assert.deepEqual(leaders([o(1, 0, 0), o(2, 1, 1)]), []);
  assert.deepEqual(finalists([o(1, 1, 0), o(2, 3, 0), o(3, 1, 0), o(4, 2, 0), o(5, 0, 1), o(6, 9, 0, true)]), [2, 4, 1, 3]);
  const p = { me: null, options: [o(1, 0, 0)] }, q = withVote(p, 1, -1);
  assert.deepEqual([mine(p, p.options[0]), mine(q, q.options[0]), mine(q, withVote(q, 1, 0).options[0])], [0, -1, 0]);
  assert.deepEqual([cleanOption({ title: " " }).error, cleanOption({ title: "x", link: "java script" }).error, cleanOption({ title: "x", date: "2027-02-31" }).date], ["name", "link", null]);
  assert.equal(cleanOption({ title: "x", ref: "p-אל-וסינו" }).ref, "p-אל-וסינו");
  assert.notEqual(optionKey({ title: "x", date: "1" }), optionKey({ title: "x", date: "2" }));
});

const e = (id, title, venue, aka, date, o) => ({ id, title, venue, aka, date, start: "20:00", style: "talks", tags: [], description: "", ...o });
const ix = indexOf([
  e(1, "פרנקנשטיין", "Beit Radical", "בית רדיקל|radical", "2027-01-02"), e(2, "שיבוש", "Teder", "teder|התדר|תדר", "2026-12-29"),
  e(3, "לילה", "Teder", "teder|התדר|תדר", "2027-01-03", { start: "01:00" }), e(4, "קבלת שבת", "Tzavta", "צוותא", "2027-01-08"), e(5, "הופעה בבארבי", "Barby", "בארבי", "2027-01-01"),
  e(7, "קתדרלה", "Nalaga'at", "נא לגעת", "2027-01-02"), e(6, "נאום רדיקלי", "Tzavta", "צוותא", "2027-01-02", { description: "רדיקל" })]);
const ask = q => readAsk(q, ix, "2026-12-27"), ids = q => answer(ask(q), ix).hits.map(x => x.id);

test("search reads days and places from a sentence", () => {
  for (const q of ["תדר או רדיקל ביום שבת", "מה יש בתדר או ברדיקל בשבת?", "תדר רדיקל שבת", "teder or radical on saturday", "Teder, Radical 2.1"]) {
    assert.deepEqual(ask(q).days, ["2027-01-02"], q);
    assert.deepEqual(ids(q).filter(i => i !== 6), [1, 3], q);         // 01:00 on Sunday is Saturday night
  }
  assert.deepEqual(ids("קבלת שבת"), [4]);                             // the name of something, not a day
  assert.deepEqual([ask("שני כהן").days, ask("ראשון לציון").days, ask("ביום שני").days], [null, null, ["2026-12-28"]]);
  assert.deepEqual(ask("בסוף השבוע").days, ["2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(ids("בבארבי בשישי"), [5]);
  const none = answer(ask("תדר בשישי"), ix);
  assert.deepEqual([none.hits.length, none.none[0].what, none.none[0].next.map(x => x.id)], [0, "תדר", [3]]);
  assert.deepEqual(ask("AC/DC").alts, ["ac/dc"]);
});
