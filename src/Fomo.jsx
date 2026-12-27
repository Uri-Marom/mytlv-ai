import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ctx } from "./ctx.js";
import { ACTION, buildModel, byNight, pickTop, score, seriesKey, signalOf, standouts, PASSIVE } from "./lib/taste.js";
import { CITY, addDays, longGone, nextShowing, today, nightOf } from "./lib/dates.js";
import { load, save, importTaste } from "./lib/store.js";
import { nameKey } from "./lib/link.js";
import { T } from "./lib/i18n.js";
import { stop } from "./lib/player.js";
import Icon from "./components/Icon.jsx";
import Days, { RAIL } from "./components/Days.jsx";
import Book from "./components/Book.jsx";
import { booking, watchSoldOut } from "./lib/follow.js";
import Swipe, { Switch } from "./components/Swipe.jsx";
import { addDiary, readDiary } from "./lib/diary.js";
import Mine from "./components/Mine.jsx";
import Toast from "./components/Toast.jsx";
import Sheet from "./components/Sheet.jsx";
import Search from "./components/Search.jsx";
import Missing from "./components/Missing.jsx";
import Requests from "./components/Requests.jsx";
import Ahead from "./components/Ahead.jsx";
import Poll from "./components/Poll.jsx";
import MapView from "./components/Map.jsx";
import Been from "./components/Been.jsx";
import PlaceSheet from "./components/Place.jsx";
import { oldCity, parseDay } from "./lib/modes.js";

// Routes: #/day/2026-12-25 · #/day/next (two weeks, for you) · #/day/2026-12-25/eat (one kind of thing, lib/modes.js) · #/day/eat/<place id> · #/swipe/eat · #/map · #/book · #/swipe · #/mine · #/add · #/e/<id> (event sheet
// over whatever was open) · #/taste/<code> (import from another device)
// #/poll (start one) · #/poll/<id> (a group votes on where to go; shared as /p/<id>)
// #/been (rate nights they were at) · #/city/… (old links, now a filter over the day)
// #/requests/<key> (the owner's list of requested places)
// #/new (what you send a friend: starts without the owner's taste)
const parse = h => { const [, a, ...b] = h.split("/"); return [a === "teach" ? "swipe" : a === "radar" ? "book" : a || "day", b.join("/")]; };
const replaceHash = h => { history.replaceState(null, "", h); dispatchEvent(new HashChangeEvent("hashchange")); };

function useRoute() {
  const [hash, set] = useState(location.hash);
  useEffect(() => { const f = () => set(location.hash); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return parse(hash);
}

/** The phone's share menu opens the app with ?title&text&url (manifest share_target). */
function sharedIn() {
  const q = new URLSearchParams(location.search);
  if (!["title", "text", "url"].some(k => q.get(k))) return null;
  const text = q.get("text") || "", link = `${q.get("url") || ""} ${text}`.match(/https?:\/\/\S+/)?.[0] || "";
  history.replaceState(null, "", location.pathname + "#/add");
  return { tab: "event", title: (q.get("title") || text.replace(/https?:\/\/\S+/, "")).trim().slice(0, 120), link };
}
const SHARED = sharedIn();

/** A request that gets no answer (a weak signal) is dropped after 6 seconds and asked again. */
async function patient(url) {
  const c = new AbortController(), id = setTimeout(() => c.abort(), 6000);
  try { return await fetch(url, { signal: c.signal }); }
  catch { return fetch(url); }
  finally { clearTimeout(id); }
}

const NAV = ["days", "map", "book", "swipe", "mine"];

const SPOT_STYLE = { music: "indie", party: "underground", stage: "stage", film: "film", talk: "talks", out: "markets" };

export default function Fomo() {
  const [prefs, setPrefs] = useState(load);
  const [feed, setFeed] = useState({ events: null, updated: null, error: false });
  const [now, setNow] = useState(() => today());
  const [msg, setMsg] = useState(null);
  const [searching, setSearching] = useState(false);      // false, true, or the words to look for
  const [prefill, setPrefill] = useState(SHARED);   // what the "add" form opens with
  const [kind, arg] = useRoute();
  const base = useRef({ view: "day", day: null });
  const verdict = useRef(null);                  // { id, answer } of the card on top in Swipe
  const pushed = useRef(false);                  // did we open the sheet, or was it a link?

  const ownerKey = useRef(kind === "requests" ? arg : "");
  if (kind === "requests" && arg) ownerKey.current = arg;

  const lang = prefs.lang === "he" ? "he" : "en", t = T[lang];
  useEffect(() => save(prefs), [prefs]);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === "he" ? "rtl" : "ltr"; }, [lang]);
  useEffect(() => { const id = setInterval(() => setNow(today()), 6e4); return () => clearInterval(id); }, []);

  const [asOf, setAsOf] = useState(() => Date.now());      // what they only looked at since then does not count yet
  const reload = useCallback(fresh => patient("/api/events" + (fresh ? `?t=${Date.now()}` : ""))
    .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(d => {
      setFeed({ events: d.events, updated: d.updated, error: false }); setAsOf(Date.now());
      setPrefs(p => ({ ...p, seen: Date.now() }));
    })
    .catch(() => setFeed(f => ({ ...f, error: true }))), []);
  useEffect(() => { reload(); }, [reload]);
  // An app left open on a phone wakes up with yesterday's list: look again after an hour.
  useEffect(() => {
    let last = Date.now();
    const f = () => { if (!document.hidden && Date.now() - last > 36e5) { last = Date.now(); reload(true); } };
    document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f);
  }, [reload]);

  // ── Taste ──────────────────────────────────────────────────────────────────
  const events = useMemo(() => {
    // A night they added themselves and that was then published for everyone is one night.
    const own = new Set(prefs.custom.map(e => `${e.date} ${nameKey(e.title)}`));
    return [...(feed.events || []).filter(e => e.source !== "spotted" || !own.has(`${e.date} ${nameKey(e.title)}`)).map(e => nextShowing(e, now)), ...prefs.custom];
  }, [feed.events, prefs.custom, now]);
  const model = useMemo(() => buildModel(prefs, Date.now(), asOf), [asOf, prefs.signals, prefs.love, prefs.never, prefs.favs, prefs.hidden, prefs.people, prefs.topics, prefs.subjects]); // eslint-disable-line
  // Any name a venue goes by → its name here, for venues with something listed.
  const findVenue = useMemo(() => {
    const m = new Map();
    for (const e of events) if (e.venue && !e.mine && nightOf(e) >= now)
      for (const n of [e.venue, ...(e.aka || "").split("|")]) if (!m.has(nameKey(n))) m.set(nameKey(n), e.venue);
    return n => (nameKey(n) && m.get(nameKey(n))) || null;
  }, [events, now]);
  const nights = useMemo(() => byNight(events), [events]);
  const scores = useMemo(() => {
    const runs = {};
    for (const e of events) if (nightOf(e) >= now) runs[seriesKey(e)] = (runs[seriesKey(e)] || 0) + 1;
    return new Map(events.map(e => [e.id, score(e, model, runs[seriesKey(e)] || 1)]));
  }, [events, model, now]);
  const picksFor = useMemo(() => {
    const memo = {};
    return d => (memo[d] ||= pickTop(nights[d] || [], scores, prefs.cap));
  }, [nights, scores, prefs.cap]);
  const top = useMemo(() => standouts(Array.from({ length: RAIL }, (_, i) => addDays(now, i)), d => picksFor(d).filter(e => !longGone(e, now)), scores), [now, picksFor, scores]);

  const book = useMemo(() => booking(events, scores, prefs, now), [events, scores, prefs, now]);
  useEffect(() => { if (feed.events) setPrefs(p => watchSoldOut(feed.events, p) || p); }, [feed.events, prefs.saved]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const toast = useCallback(m => setMsg({ ...m, key: Date.now() }), []);
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(null), 6000); return () => clearTimeout(id); }, [msg]);

  const note = useCallback((ev, action) => setPrefs(p => {
    // Something they merely did never overrides an answer, or something that says more.
    const was = p.signals[ev.id], quiet = PASSIVE.has(action);
    if (ev.mine || (quiet && was && (!PASSIVE.has(was.a) || ACTION[was.a] >= ACTION[action])) || (action === "like" && p.saved[ev.id])) return p;
    const signals = { ...p.signals, [ev.id]: signalOf(ev, action) };
    if (quiet) Object.entries(signals).filter(x => PASSIVE.has(x[1].a)).sort((a, b) => b[1].t - a[1].t).slice(200).forEach(([id]) => delete signals[id]);
    return { ...p, signals };
  }), []);

  /** They have tickets: it stays on their list and stops being something to do. */
  const setGot = useCallback((ev, on) => setPrefs(p => {
    const got = { ...p.got }; if (on) got[ev.id] = Date.now(); else delete got[ev.id];
    const keep = on && !p.saved[ev.id];
    return { ...p, got, ...(keep && { saved: { ...p.saved, [ev.id]: Date.now() }, signals: { ...p.signals, [ev.id]: signalOf(ev, "save") } }) };
  }), []);

  const act = useCallback((ev, action) => {
    const { signals: s0, saved: v0 } = prefs;
    const signals = { ...s0 }, saved = { ...v0 };
    if (action === "save" && saved[ev.id]) {
      delete saved[ev.id]; delete signals[ev.id];
      return setPrefs(p => ({ ...p, signals, saved }));
    }
    const keep = action === "save" || action === "super";
    if (keep) saved[ev.id] = Date.now(); else delete saved[ev.id];
    if (!ev.mine) signals[ev.id] = signalOf(ev, action);
    setPrefs(p => ({ ...p, signals, saved }));
    const follow = keep && ev.venue && !ev.mine && !prefs.favs.includes(ev.venue);
    toast({ why: ev.id, text: action === "super" ? t.tSuper : action === "never" ? t.tNever : keep ? t.tSaved : t.tNope, actions: [
      ...(follow ? [{ label: t.favVenue(ev.venue), run: () => setPrefs(p => ({ ...p, favs: [...p.favs, ev.venue] })) }] : []),
      ...(action === "never" && ev.venue ? [{ label: t.hideVenue(ev.venue), run: () => setPrefs(p => ({ ...p,
        favs: p.favs.filter(v => v !== ev.venue), hidden: [...p.hidden.filter(v => v !== ev.venue), ev.venue] })) }] : []),
      { label: t.undo, run: () => setPrefs(p => ({ ...p, signals: s0, saved: v0 })) }] });
  }, [prefs, t, toast]);

  /** Off the saved list: plans change, so it says nothing about taste unless they say so. */
  const unsave = useCallback(ev => {
    const { signals, saved, got } = prefs, less = () => act(ev, "nope");
    setPrefs(p => { const s = { ...p.signals }, v = { ...p.saved }, g = { ...p.got }; delete s[ev.id]; delete v[ev.id]; delete g[ev.id]; return { ...p, signals: s, saved: v, got: g }; });
    toast({ text: t.unsaved, actions: [...(ev.mine ? [] : [{ label: t.lessLike, run: less }]), { label: t.undo, run: () => setPrefs(p => ({ ...p, signals, saved, got })) }] });
  }, [prefs, act, t, toast]);
  /** Take back a no: on this one, and on the same show's other dates. */
  const forgive = useCallback(ev => setPrefs(p => ({ ...p, signals: Object.fromEntries(Object.entries(p.signals).filter(([id, s]) => !(s.v < 0 && (id === String(ev.id) || s.series === seriesKey(ev))))) })), []);
  /** Not an event: a notice, an exhibition. Hidden on this device. */
  const hush = useCallback((id, text, more = []) => {
    const put = (id, on) => setPrefs(p => { const h = { ...p.hush }; if (on) h[id] = Date.now(); else delete h[id]; return { ...p, hush: h }; });
    put(id, true);
    toast({ text, actions: [...more.map(m => ({ label: m.label, run: () => put(m.id, true) })), { label: t.undo, run: () => put(id, false) }] });
  }, [t, toast]);

  const setVenue = useCallback((v, mode) => {
    const { favs, hidden } = prefs, without = l => l.filter(x => x !== v);
    setPrefs(p => ({ ...p, favs: mode === "fav" ? [...without(p.favs), v] : without(p.favs),
                     hidden: mode === "hide" ? [...without(p.hidden), v] : without(p.hidden) }));
    toast({ text: mode === "fav" ? t.tFav(v) : mode === "hide" ? t.tHidden(v) : t.tGone(v),
            actions: [{ label: t.undo, run: () => setPrefs(p => ({ ...p, favs, hidden })) }] });
  }, [prefs, t, toast]);

  /** Say (or take back) what a like or dislike was about. */
  const setWhy = useCallback((id, key) => {
    setPrefs(p => {
      const s = p.signals[id], why = s?.why || [];
      return s ? { ...p, signals: { ...p.signals, [id]: { ...s, why: why.includes(key) ? why.filter(x => x !== key) : [...why, key] } } } : p;
    });
    setMsg(m => m && { ...m });                 // still being used: keep it up
  }, []);
  /** How a night that has been was; tapping the same answer again takes it back. */
  const rate = useCallback((ev, action) => setPrefs(p => {
    const signals = { ...p.signals }, was = signals[ev.id];
    if (was?.a === action) delete signals[ev.id];
    else signals[ev.id] = { ...signalOf(ev, action), been: true, ...(was?.been && Math.sign(was.v) === Math.sign(ACTION[action]) && was.why && { why: was.why }) };
    return { ...p, signals };
  }), []);
  const removeSignal = useCallback(id => setPrefs(p => { const signals = { ...p.signals }; delete signals[id]; return { ...p, signals }; }), []);
  const follow = useCallback((name, on) => {
    const { people } = prefs;
    setPrefs(p => ({ ...p, people: on ? [...p.people.filter(x => x !== name), name] : p.people.filter(x => x !== name) }));
    toast({ text: on ? t.tFollow(name) : t.tGone(name), actions: [{ label: t.undo, run: () => setPrefs(p => ({ ...p, people })) }] });
  }, [prefs, t, toast]);

  // Forgetting a fact strips that feature from every signal that carries it.
  const forget = useCallback(f => setPrefs(p => ({ ...p, signals: Object.fromEntries(Object.entries(p.signals).map(([id, s]) =>
    [id, f.kind === "price" ? (s.why?.includes("price") ? { ...s, price: null } : s) : f.kind === "tag" ? { ...s, tags: s.tags.filter(x => x !== f.key) }
      : f.kind === "artist" ? { ...s, artist: s.artist === f.key ? null : s.artist, people: (s.people || []).filter(x => x !== f.key), ...(s.why && { why: s.why.filter(x => x !== `person:${f.key}`) }) }
      : s[f.kind] === f.key ? { ...s, [f.kind]: null } : s])) })), []);

  const addCustom = useCallback(f => {
    const id = `me-${Date.now()}`;
    const ev = { id, mine: true, source: "me", title: f.title.trim(), description: "", venue: f.venue.trim() || null, hood: null,
                 date: f.date, start: f.start || null, end: null, price_min: null, price_max: null, image: null, ticket: null,
                 link: f.link || null, tags: [], style: SPOT_STYLE[f.kind] || "talks", artist: null, added: null };
    if (f.all) fetch("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ night: { title: ev.title, venue: ev.venue, date: ev.date, start: ev.start, kind: f.kind, link: ev.link } }) })
      .then(r => { if (!r.ok) throw 0; }).catch(() => toast({ text: t.shareFail }));
    setPrefs(p => ({ ...p, custom: [...p.custom.filter(e => e.date >= now), ev], saved: { ...p.saved, [id]: Date.now() } }));
    setPrefill(null); location.hash = "#/mine"; scrollTo(0, 0);
    toast({ text: f.all ? t.addedAll : t.added });
  }, [t, toast, now]);
  const removeCustom = useCallback(ev => setPrefs(p => {
    const saved = { ...p.saved }; delete saved[ev.id];
    return { ...p, saved, custom: p.custom.filter(e => e.id !== ev.id) };
  }), []);

  // ── Navigation ─────────────────────────────────────────────────────────────
  if (kind !== "e" && kind !== "taste" && kind !== "new" && kind !== "diary") base.current = kind === "day" || kind === "city" ? { view: "day", ...parseDay(kind === "city" ? oldCity(arg) : arg) } : { ...base.current, place: null, view: kind, food: kind === "swipe" && arg === "eat", poll: kind === "poll" ? arg : null };
  const view = base.current.view;
  const day = base.current.day >= now ? base.current.day : now, mode = view === "day" ? base.current.mode : null;
  const go = useCallback(v => { stop(); setSearching(false); setPrefill(null); location.hash = v === "days" ? `#/day/${now}` : `#/${v}`; scrollTo(0, 0); }, [now]);
  const addMissing = useCallback(p => { go("add"); setPrefill(p || null); }, [go]);
  // Sends a request for a missing place. → null when sent, else the message key.
  const ask = useCallback(async ({ name, link = "" }) => {
    const same = a => nameKey(a.name) === nameKey(name), before = prefs.asked.find(same);
    const r = await fetch("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, link, again: !!before }) }).catch(() => null);
    if (!r?.ok) return r?.status === 429 ? "askMany" : "askFail";
    const url = link || before?.link || "";
    setPrefs(p => ({ ...p, asked: [{ name, link: url, t: Date.now() }, ...p.asked.filter(a => !same(a))] }));
    toast({ text: t.askedFor(name), actions: url ? [] : [{ label: t.addLink, run: () => addMissing({ title: name }) }] });
    return null;
  }, [prefs.asked, t, toast, addMissing]);
  // Changing the day keeps what they are looking for, and the other way round.
  const goDay = useCallback((d, m = base.current.mode) => replaceHash(`#/day/${d}${m ? `/${m}` : ""}`), []);

  const sheet = kind === "e" ? events.find(e => String(e.id) === arg) : null;
  const open = useCallback(ev => {
    stop();
    if (location.hash.startsWith("#/e/")) return replaceHash(`#/e/${ev.id}`);
    pushed.current = true; location.hash = `#/e/${ev.id}`;
  }, []);
  const close = useCallback(() => {
    stop();
    if (pushed.current) { pushed.current = false; history.back(); }
    else goDay(sheet && nightOf(sheet) >= now ? nightOf(sheet) : now);
  }, [goDay, now, sheet]);
  useEffect(() => { if (kind !== "e") pushed.current = false; }, [kind]);
  /** Everything with this person. */
  const find = useCallback(name => { close(); setSearching(name); scrollTo(0, 0); }, [close]);
  // A link to something that has passed or was cancelled.
  useEffect(() => { if (kind === "e" && feed.events && !sheet) { toast({ text: t.gone }); goDay(now); } }, [kind, arg, feed.events]);   // eslint-disable-line

  useEffect(() => {
    if (kind !== "new") return;
    goDay(now);
  }, [kind]);          // eslint-disable-line

  useEffect(() => {
    if (kind !== "taste") return;
    try { setPrefs(importTaste(arg, prefs, ACTION)); toast({ text: t.imported }); }
    catch { toast({ text: t.importBad }); }
    goDay(now);
  }, [kind, arg]);     // eslint-disable-line

  // Their own tickets and bookings, to rate (lib/diary.js).
  useEffect(() => {
    if (kind !== "diary") return;
    readDiary(arg).then(list => setPrefs(p => addDiary(p, list)), () => toast({ text: t.importBad })).then(() => replaceHash("#/been"));
  }, [kind, arg]);     // eslint-disable-line

  // Food, drink and exhibitions: a separate list, fetched once, and never mixed into the nights.
  const [around, setAround] = useState(null);
  const loadAround = useCallback(() => { setAround(a => (a?.places ? a : null)); fetch("/api/around").then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(setAround).catch(() => setAround(a => a || { bad: true })); }, []);
  const waiting = Object.keys(prefs.wait || {}).length > 0;
  useEffect(() => { if ((["eat", "art", "out"].includes(mode) || base.current.food || searching || waiting || view === "poll") && !around?.places) loadAround(); }, [mode, view, arg, !!searching, waiting]);   // eslint-disable-line

  // One place, over whatever is open.
  const [placeId, showPlace] = useState(null);
  useEffect(() => { if (base.current.place) { showPlace(base.current.place); base.current.place = null; } }, [kind, arg]);

  const ctx = { book, setGot, go, showPlace, around, loadAround, events, nights, scores, model, picksFor, top, prefs, setPrefs, act, unsave, forgive, hush, note, setVenue, setWhy, rate, removeSignal, follow, find, forget, addCustom, removeCustom, addMissing, ask, findVenue,
                toast, msg, setMsg, open, reload, updated: feed.updated, now, t, lang };
  const ready = !!feed.events;
  const age = feed.updated ? (Date.now() - Date.parse(feed.updated)) / 36e5 : 0;
  const onboarding = ready && !prefs.setup;
  // Someone new starts from nothing: what they swipe is the only thing it knows.
  const start = v => { setPrefs(p => ({ ...p, setup: true, love: [], never: [], favs: [], people: [], food: { yes: [], no: [], top: [], pass: [] }, wait: {}, topics: {}, subjects: [], got: {}, see: [] })); go(v); };
  const active = view === "day" ? "days" : view;

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <header className="top">
          <a className="mark" href="#/day" onClick={e => { e.preventDefault(); go("days"); }}>FOMO</a>
          <span className="city">{CITY[lang]}</span>
          {!onboarding && (prefs.setup || view !== "poll") && <nav className="nav">{NAV.map(id => (
            <button key={id} aria-current={active === id && !searching ? "page" : undefined} onClick={() => go(id)}><Icon n={id} size={22} />{id === "book" && book.unseen > 0 && <i className="badge" aria-label={t.newT(book.unseen)}>{Math.min(book.unseen, 99)}</i>}<span>{t[id]}</span></button>))}</nav>}
          {ready && !onboarding && !searching && view === "swipe" && <Switch food={!!base.current.food} />}
          <span className="spacer" />
          <button className="iconbtn" onClick={() => setSearching(s => !s)} aria-label={t.search} aria-expanded={searching}><Icon n="search" /></button>
          <button className="iconbtn lang" onClick={() => setPrefs(p => ({ ...p, lang: lang === "he" ? "en" : "he" }))} aria-label={lang === "he" ? "English" : "עברית"}>{t.lang}</button>
        </header>

        {!ready && !feed.error && view !== "poll" && <main className="empty loading"><h2>{t.loading}</h2></main>}
        {!ready && feed.error && view !== "poll" && <main className="empty"><h2>{t.loadFail}</h2><button className="btn" onClick={() => reload(true)}>{t.retry}</button></main>}
        {ready && age > 48 && <p className="stale">{t.stale(t.hAgo(Math.floor(age)))}</p>}

        {!ready && view === "poll" && <Poll key={base.current.poll} id={base.current.poll} guest={!prefs.setup} />}
        {ready && (searching ? <Search key={searching} start={searching === true ? "" : searching} onClose={() => setSearching(false)} />
          : view === "poll" ? <Poll key={base.current.poll} id={base.current.poll} guest={onboarding} />
          : onboarding ? (
            <main className="onboard">
              <h1>{t.ob1}</h1><p>{t.ob1b(events.filter(e => nightOf(e) >= now).length)}</p>
              <ol className="how">{t.obSteps.map(([a, b]) => <li key={a}><b>{a}</b><span>{b}</span></li>)}</ol>
              <div className="btns">
                <button className="btn" onClick={() => start("swipe")}>{t.obGo}</button>
                <button className="quietbtn" onClick={() => start("days")}>{t.obSkip}</button>
              </div>
            </main>
          ) : view === "map" ? <MapView /> : view === "book" ? <Book /> : view === "swipe" ? <Swipe go={go} verdict={verdict} food={base.current.food} /> : view === "mine" ? <Mine /> : view === "been" ? <Been /> : view === "add" ? <Missing prefill={prefill} /> : view === "requests" ? <Requests code={ownerKey.current} />
          : day === "next" ? <Ahead mode={mode} go={goDay} to={go} /> : <Days day={day} mode={mode} go={goDay} to={go} />)}

        {sheet && <Sheet ev={sheet} onClose={close} verdict={verdict} />}
        {placeId && around?.places && <PlaceSheet id={placeId} onClose={() => showPlace(null)} />}
        {!sheet && !placeId && <Toast quiet={view === "swipe" && !searching} />}
      </div>
    </Ctx.Provider>
  );
}
