import { useEffect, useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { fmt } from "../lib/dates.js";
import { foodName, styleName } from "../lib/i18n.js";
import { nameKey } from "../lib/link.js";
import Icon from "./Icon.jsx";
import Away from "./Away.jsx";
import { answered } from "../lib/taste.js";
import Why from "./Why.jsx";
import { usePlaceVote } from "./Place.jsx";
import { about, lookFor } from "../lib/subjects.js";

const DAY = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
const VERDICTS = [["loved", "star"], ["liked", "heart"], ["bad", "x"]];

function Line({ onAway, label, className, children }) {
  const { t } = useApp();
  return onAway ? <Away className={className} onAway={onAway} label={label} word={t.remove} x={false}>{children}</Away> : <li className={className}>{children}</li>;
}

/** A night that has been, and how it was. */
export function PastRow({ ev, onAway }) {
  const { prefs, rate, t, lang } = useApp();
  const a = prefs.signals[ev.id]?.a;
  return (
    <Line className={`row past s-${ev.style}`} onAway={onAway} label={ev.title}>
      <div className="what"><strong dir="auto">{ev.title}</strong>
        <small><i className="dot" />{[ev.venue && <bdi key="v">{ev.venue}</bdi>, ev.date ? fmt(ev.date, lang, DAY) : styleName(ev.style, lang)].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}</small></div>
      <div className="rate" role="group" aria-label={t.howWasIt}>{VERDICTS.map(([v, icon]) => (
        <button key={v} aria-pressed={a === v} className={v} onClick={() => rate(ev, v)}><Icon n={icon} size={16} fill={a === v && v !== "bad"} />{t[v]}</button>))}</div>
      {["loved", "liked", "bad"].includes(a) && <Why id={ev.id} />}
    </Line>
  );
}

/** A place they ate or drank at, and how it was. */
function PlaceRow({ p, onAway }) {
  const { prefs: { food }, t, lang } = useApp(), vote = usePlaceVote();
  const top = food.top?.includes(p.id), yes = food.yes.includes(p.id), v = yes ? (top ? "loved" : "liked") : food.no.includes(p.id) ? "bad" : null;
  return (
    <Line className="row past" onAway={onAway} label={p.name}>
      <div className="what"><strong dir="auto">{p.name}</strong><small>{[foodName(p.cuisine, lang), p.date && fmt(p.date, lang, DAY)].filter(Boolean).join(" · ")}</small></div>
      <div className="rate" role="group" aria-label={t.howWasIt}>{VERDICTS.map(([k, icon]) => (
        <button key={k} aria-pressed={v === k} className={k} onClick={() => vote(p, v === k ? 0 : { loved: 2, liked: 1, bad: -1 }[k], true)}><Icon n={icon} size={16} fill={v === k && k !== "bad"} />{t[k]}</button>))}</div>
    </Line>);
}

/** From their own tickets and bookings. What is rated stays in place until the next visit. */
function Diary() {
  const { prefs, setPrefs, t } = useApp();
  const rated = x => (x.place ? prefs.food.yes.includes(x.id) || prefs.food.no.includes(x.id) : answered(prefs.signals[x.id]));
  const all = prefs.diary || [], [done] = useState(() => new Set(all.filter(rated).map(x => x.id))), [n, setN] = useState({ night: 8, place: 8 });
  const drop = x => setPrefs(p => ({ ...p, diary: p.diary.filter(y => y.id !== x.id), notMe: [...(p.notMe || []), x.id].slice(-400) }));
  return [["night", t.diaryNights], ["place", t.diaryPlaces]].map(([k, title]) => {
    const list = all.filter(x => !done.has(x.id) && !!x.place === (k === "place"));
    return list.length > 0 && <section className="rest diary" key={k}><h2>{title}</h2><p>{t.diarySub(list.filter(x => !rated(x)).length)}</p>
      <ul className="rows">{list.slice(0, n[k]).map(x => <div className="diaryrow" key={x.id}>{x.place ? <PlaceRow p={x} onAway={() => drop(x)} /> : <PastRow ev={x} onAway={() => drop(x)} />}
        <button className="iconbtn" aria-label={`${t.remove}: ${x.name || x.title}`} title={t.remove} onClick={() => drop(x)}><Icon n="x" size={16} /></button></div>)}</ul>
      {list.length > n[k] && <button className="btn ghost" onClick={() => setN(m => ({ ...m, [k]: m[k] + 20 }))}>{t.diaryMore(list.length - n[k])}</button>}</section>;
  });
}

const ask = async (qs, signal) => { const r = await fetch(`/api/past?${qs}`, { signal }); if (!r.ok) throw r.status; return (await r.json()).events; };

/** Search in what has been. */
export function Past({ q, theme }) {
  const { findVenue, t } = useApp();
  const [got, setGot] = useState({ q: "", list: null, bad: false }), [again, setAgain] = useState(0);
  const text = q.trim(), look = theme ? lookFor(theme).join("|") : "";
  useEffect(() => {
    if (nameKey(text).length < 2) return setGot({ q: "", list: null, bad: false });
    const stop = new AbortController();
    const id = setTimeout(() => ask(look ? `any=${encodeURIComponent(look)}` : `q=${encodeURIComponent(text)}`, stop.signal).then(list => setGot({ q: text + look, list, bad: false }))
      .catch(e => e.name !== "AbortError" && setGot({ q: text + look, list: null, bad: true })), 350);
    return () => { clearTimeout(id); stop.abort(); };
  }, [text, look, again]);
  // Not in our listings (we only go back so far): the name alone still teaches.
  const own = useMemo(() => {
    const venue = findVenue(text);
    return { id: `been-${nameKey(text)}`, title: text, venue, style: null, tags: [], people: venue ? [] : [text] };
  }, [text, findVenue]);
  if (nameKey(text).length < 2) return <p className="hint">{t.pastHint}</p>;
  if (got.bad) return <div className="empty"><p>{t.pastFail}</p><button className="btn ghost" onClick={() => setAgain(n => n + 1)}>{t.retry}</button></div>;
  if (got.q !== text + look) return <p className="hint" role="status">{t.pastWait}</p>;
  if (theme) {
    const L = got.list.filter(e => e.date && about(e, theme) === 2);
    return L.length ? <><p className="count">{t.pastN(L.length)}</p><ul className="rows">{L.map(e => <PastRow key={e.id} ev={e} />)}</ul></> : <p className="hint">{t.subjNoPast}</p>;
  }
  return (
    <>
      {got.list.length > 0 && <><p className="count">{t.pastN(got.list.length)}</p><ul className="rows">{got.list.map(e => <PastRow key={e.id} ev={e} />)}</ul></>}
      {!got.list.some(e => nameKey(e.title) === nameKey(text)) && <section className="ownpast"><h3>{got.list.length ? t.pastOther : t.pastNone(text)}</h3><p>{t.pastOwn}</p><ul className="rows"><PastRow ev={own} /></ul></section>}
    </>
  );
}

export default function Been() {
  const { prefs, removeSignal, now, t, lang, setPrefs } = useApp();
  const [q, setQ] = useState(""), [mine, setMine] = useState([]);
  // Saved nights that have been and were never rated.
  const ids = useMemo(() => Object.keys(prefs.saved).filter(id => /^\d+$/.test(id)).slice(-200).join(","), []);   // eslint-disable-line
  useEffect(() => { if (ids) ask(`ids=${ids}`).then(setMine).catch(() => {}); }, [ids]);
  const waiting = mine.filter(e => e.date < now && !prefs.unasked?.includes(e.id));
  const rated = Object.entries(prefs.signals).filter(([id, s]) => s.been && !waiting.some(e => String(e.id) === id)).sort((a, b) => b[1].t - a[1].t);
  return (
    <main className="been">
      <header className="dayhead"><h1>{t.been}</h1><p><span>{t.beenSub}</span></p></header>
      <Diary key={(prefs.diary || []).length > 0} />
      {waiting.length > 0 && <section className="rest"><h2>{t.howWasIt}</h2><p>{t.howSub}</p><ul className="rows">{waiting.map(e => (
        <PastRow key={e.id} ev={e} />))}</ul>
        <button className="quietbtn" onClick={() => setPrefs(p => ({ ...p, unasked: [...(p.unasked || []), ...waiting.map(e => e.id)].slice(-300) }))}>{t.beenHide}</button></section>}
      <section className="rest"><h2>{t.beenFind}</h2>
        <div className="searchbar"><Icon n="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t.beenPh} aria-label={t.beenPh} dir="auto" enterKeyHint="search" />
          {q && <button className="iconbtn" onClick={() => setQ("")} aria-label={t.close}><Icon n="x" /></button>}</div>
        <Past q={q} /></section>
      {rated.length > 0 && <section className="rest"><h2>{t.beenRated}</h2><ul className="rows">{rated.map(([id, s]) => (
        <Line key={id} className={`row s-${s.style}`} label={s.title} onAway={() => removeSignal(id)}><div className="what"><strong dir="auto">{s.title}</strong><small>{t[s.a]}{s.venue && s.venue !== s.title && <> · <bdi>{s.venue}</bdi></>}</small></div>
          <button className="iconbtn" aria-label={`${t.remove}: ${s.title}`} title={t.remove} onClick={() => removeSignal(id)}><Icon n="x" size={16} /></button></Line>))}</ul></section>}
    </main>
  );
}
