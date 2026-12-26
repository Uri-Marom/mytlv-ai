import { useEffect, useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { alike, away, clock, comingMoves, comingNights, happyAt, matches, openAt, placeAway, rankPlaces } from "../lib/around.js";
import { dow, fmt } from "../lib/dates.js";
import { dealText, foodName, hoodName, kindName, vibeName } from "../lib/i18n.js";
import { nameKey } from "../lib/link.js";
import { walkMins } from "../lib/near.js";
import { daysText, usePlaceVote } from "./Place.jsx";
import Away from "./Away.jsx";
import Icon from "./Icon.jsx";
import { outOf } from "../lib/taste.js";

const D = { weekday: "short", day: "numeric", month: "short" }, KINDS = ["wine", "cocktail", "bar", "beer", "eat", "cafe"];

/** Eat & drink, for the day picked above: first what suits them, then what depends on the time, then everything. */
export default function Eat({ data, day, go }) {
  const { prefs, setPrefs, events, act, hush, open, showPlace, toast, now, t, lang } = useApp();
  const [me, setMe] = useState(null), [geo, setGeo] = useState("off"), [allMoves, setAllMoves] = useState(false), [allNights, setAllNights] = useState(false);
  const [kind, setKind] = useState(null), [openOnly, setOpenOnly] = useState(false), [q, setQ] = useState(""), [n, setN] = useState(12);
  const { places } = data, food = prefs.food, vote = usePlaceVote(), tonight = day === now;
  const c = useMemo(() => (tonight ? clock() : { night: day, dow: dow(day), min: 17 * 60 }), [now, day, data]);     // eslint-disable-line
  // A ♥ or ✕ marks a row and never moves it: the order is the one they arrived with.
  const [settled] = useState(food);
  // Swiped left is different: it goes, until it is taken back.
  const [swept, setSwept] = useState([]), off = id => swept.includes(id) && food.no.includes(id), quiet = prefs.hush || {}, out = outOf(prefs.signals);
  const ranks = useMemo(() => rankPlaces(places, settled), [places, settled]);
  const score = p => ranks.get(p.id).score - (me ? Math.min(6, (away(p, me) ?? 5000) / 500) : 0);
  const best = L => L.map(p => [p, score(p)]).filter(x => x[1] > -50).sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const locate = () => { setGeo("asking"); navigator.geolocation?.getCurrentPosition(p => { setMe([p.coords.latitude, p.coords.longitude]); setGeo("on"); }, () => setGeo("denied"), { timeout: 9000, maximumAge: 3e5 }); };

  const said = settled.yes.length + settled.no.length, liked = settled.yes.map(i => places.find(p => p.id === i)).filter(Boolean);
  const fresh = best(places.filter(p => !settled.yes.includes(p.id))), taken = new Set();
  const take = (L, k) => L.filter(p => !taken.has(p.id)).slice(0, k).map(p => (taken.add(p.id), p));
  const picks = [];                       // the best, without one kitchen taking over
  for (const p of fresh) { if (picks.length === 6) break; if (picks.filter(x => (x.cuisine || x.kind) === (p.cuisine || p.kind)).length < 2) picks.push(p); }
  picks.forEach(p => taken.add(p.id));
  const loved = [...liked].sort((a, b) => (settled.top?.includes(b.id) ? 1 : 0) - (settled.top?.includes(a.id) ? 1 : 0)).slice(0, 12);
  const threads = loved.map(l => [l, take(fresh.map(p => [p, alike(p, l)]).filter(x => x[1] >= 1.7).sort((a, b) => b[1] - a[1]).map(x => x[0]), 3)]).filter(x => x[1].length > 1).slice(0, 2);
  const other = said >= 5 && placeAway(places.filter(p => !taken.has(p.id)), settled, day);

  const happy = places.map(p => [p, happyAt(p, c)]).filter(x => x[1] && x[1].st !== "over");
  const on = tonight ? best(happy.filter(x => x[1].st === "on").map(x => x[0])) : [], later = best(happy.filter(x => x[1].st === "later" || !tonight).map(x => x[0]));
  const evOf = x => x.event && events.find(e => e.id === x.event), nights = comingNights(data.nights.filter(x => x.type !== "market" && !quiet[x.id] && !(evOf(x) && out(evOf(x)))), day), moves = comingMoves(data.moves, now).filter(m => !quiet[m.id]), few = moves.slice(0, 7);
  const list = best(places).filter(p => (!kind || p.kind === kind) && (!openOnly || openAt(p, tonight ? c : { ...c, min: 20 * 60 })) && matches(p, q));

  const wait = prefs.wait || {}, waiting = m => !!wait[m.id];
  const ring = m => {
    const name = m.name || m.place, was = waiting(m);
    setPrefs(p => { const w = { ...p.wait }; if (was) delete w[m.id]; else w[m.id] = { n: name, t: Date.now() }; return { ...p, wait: w }; });
    if (!was) toast({ text: t.waitOk(`\u2068${name}\u2069`) });
  };

  const why = p => { const { like, because } = ranks.get(p.id);
    if (like) return like.group && like.group === p.group ? t.byOf(like.name) : t.because(like.name);
    const [k, x] = because || [], name = k === "cuisine" ? foodName(x, lang) : k === "kind" ? kindName(x, lang) : k === "vibe" ? vibeName(x, lang) : k === "hood" ? hoodName(x, lang) : "";
    return name ? t.becauseOf(name) : ""; };
  // Plain functions, not components: a row must stay the same element while it is tapped.
  const Row = ({ p, reason }) => {
    const h = happyAt(p, c), d = away(p, me), yes = food.yes.includes(p.id), no = food.no.includes(p.id), y = reason && why(p);
    const facts = [foodName(p.cuisine, lang) || kindName(p.kind, lang), hoodName(p.hood, lang), d != null && t.walk?.(walkMins(d)), "₪".repeat(p.price || 0)].filter(Boolean);
    return (
      off(p.id) ? null : <Away className={`row place ${no ? "nah" : ""}`} key={p.id} label={p.name} x={false} onAway={() => { setSwept(l => [...l, p.id]); vote(p, -1); }}>
        <button className="rowhit" onClick={() => showPlace(p.id)}>
          <span className="what"><strong dir="auto">{p.name}</strong><small>{facts.join(" · ")}</small>
            {y ? <small className="reason">{y}</small> : null}
            {h && h.st !== "over" && <small className={`deal ${h.st}`}><bdi>{dealText(p.happy.deal, lang)}</bdi> · {h.st === "on" ? t.till(h.to) : <bdi>{h.from}–{h.to}</bdi>}</small>}</span></button>
        <button className={`iconbtn nope ${no ? "on" : ""}`} aria-pressed={no} aria-label={`${t.no2}: ${p.name}`} title={t.no2} onClick={() => vote(p, no ? 0 : -1)}><Icon n="x" /></button>
        <button className={`iconbtn heart ${yes ? "on" : ""}`} aria-pressed={yes} aria-label={`${t.yes2}: ${p.name}`} title={t.yes2} onClick={() => vote(p, yes ? 0 : 1)}><Icon n="heart" fill={yes} /></button>
      </Away>);
  };
  const hh = on.length ? on : later;

  return (
    <div className="cityview">
      {said < 5
        ? <button className="teach" onClick={() => go("swipe/eat")}><span><b>{t.eatTeach}</b><small>{t.eatTeachSub}</small></span><Icon n="swipe" size={34} /></button>
        : null}
      <section className="rest first"><h2>{t.eatNew}</h2><ul className="rows">{picks.map(p => Row({ p, reason: true }))}</ul>
        {said >= 5 && <button className="btn ghost" onClick={() => go("swipe/eat")}><Icon n="swipe" size={18} />{t.eatMore}</button>}</section>
      {threads.map(([l, L]) => <section className="rest" key={l.id}><h2>{t.because(l.name)}</h2><ul className="rows">{L.map(p => Row({ p }))}</ul></section>)}
      {other && !off(other.id) && <section className="rest"><h2>{t.other}</h2><p>{t.otherSub}</p><ul className="rows">{Row({ p: other })}</ul></section>}

      {hh.length > 0 && <section className="rest"><h2>{on.length ? t.hhNow : tonight ? t.hhLater : t.hhDay}</h2>
        {navigator.geolocation && <button className="toggle near" aria-pressed={geo === "on"} disabled={geo === "asking"} onClick={locate}><Icon n="pin" size={18} />{geo === "asking" ? t.finding : t.nearMe}</button>}
        <ul className="rows">{hh.filter(p => !off(p.id)).slice(0, 8).map(p => Row({ p }))}</ul></section>}

      {moves.length > 0 && <section className="rest"><h2>{t.moves}</h2><p>{t.movesSub}</p>
        <ul className="rows notes">{(allMoves ? moves : few).map(m => (
          <Away key={m.id} className={`row note ${m.type}`} label={m.title || m.place} onAway={() => hush(m.id, t.hushed)}><a className="rowhit" href={m.src} target="_blank" rel="noopener noreferrer">
            <span className="kind">{t[m.type]}</span>
            <span className="what"><strong dir="auto">{m.title || m.place}</strong>{(m.he || m.what) && <small>{m[lang] || m.what}</small>}
              <small>{m.type === "closing" ? `${m.exact ? t.lastDay : t.endOf} ${fmt(m.date, lang, D)}` : m.type === "opening" ? fmt(m.date, lang, { day: "numeric", month: "short" }) : ""}{m.via && ` · ${t.via(m.via)}`}</small></span></a>
            {m.type === "closing" || m.walkin ? null
              : m.book ? <a className="btn bookit" href={m.book} target="_blank" rel="noopener noreferrer">{t.bookT}</a>
              : <span className="asks">{m.check && <a className="btn ghost" href={m.check} target="_blank" rel="noopener noreferrer">{t.checkT}</a>}<button className="btn ghost bell" aria-pressed={waiting(m)} onClick={() => ring(m)}><Icon n="bell" size={18} fill={waiting(m)} />{waiting(m) ? t.letMeOn : t.letMe}</button></span>}
          </Away>))}</ul>
        {!allMoves && moves.length > few.length && <button className="quietbtn" onClick={() => setAllMoves(true)}>{t.moreC}</button>}</section>}

      {nights.length > 0 && <section className="rest"><h2>{t.specials}</h2><p>{t.specialsSub}</p>
        <ul className="rows notes">{(allNights ? nights : nights.slice(0, 7)).map(x => {
          const ev = evOf(x), body = <><span className="kind">{x.days ? daysText(x.days, lang) : fmt(x.on, lang, { day: "numeric", month: "short" })}</span>
            <span className="what"><strong dir="auto">{x[lang] || x.title}</strong><small><bdi>{x.place}</bdi> · {t[x.type]}{x.start && <> · <bdi>{x.start}{x.end && `–${x.end}`}</bdi></>}{!x.days && ` · ${fmt(x.on, lang, { weekday: "short" })}`}</small></span></>;
          return <Away key={x.id} className="row note" label={x[lang] || x.title} onAway={() => (ev ? act(ev, "nope") : hush(x.id, t.hushed))}>{ev ? <button className="rowhit" onClick={() => open(ev)}>{body}</button> : <a className="rowhit" href={x.src} target="_blank" rel="noopener noreferrer">{body}</a>}</Away>; })}</ul>
        {!allNights && nights.length > 7 && <button className="quietbtn" onClick={() => setAllNights(true)}>{t.moreC}</button>}</section>}

      <section className="rest"><h2>{t.allC}</h2>
        <div className="searchbar"><Icon n="search" /><input value={q} onChange={e => { setQ(e.target.value); setN(12); }} placeholder={t.findPlace} aria-label={t.findPlace} dir="auto" enterKeyHint="search" /></div>
        <div className="chips"><button aria-pressed={openOnly} onClick={() => setOpenOnly(x => !x)}>{tonight ? t.openNow : t.openThatDay}</button>{KINDS.map(k => <button key={k} aria-pressed={kind === k} onClick={() => { setKind(kind === k ? null : k); setN(12); }}>{kindName(k, lang)}</button>)}</div>
        <p className="count">{t.allN(list.length)}</p>
        {list.length ? <ul className="rows">{list.filter(p => !off(p.id)).slice(0, n).map(p => Row({ p }))}</ul> : <p>{t.noneHere}</p>}
        {list.length > n && <button className="btn ghost" onClick={() => setN(n + 30)}>{t.moreC}</button>}</section>
      <p className="credit">{t.credit} <a href="https://www.happytlv.com/" target="_blank" rel="noopener noreferrer">HappyTLV</a> · {t.openings} <a href="https://delivapp.com/il/he/local" target="_blank" rel="noopener noreferrer">DelivApp Local</a></p>
    </div>
  );
}
