import { useEffect, useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { fmt } from "../lib/dates.js";
import { styleName } from "../lib/i18n.js";
import { nameKey } from "../lib/link.js";
import Icon from "./Icon.jsx";
import Why from "./Why.jsx";
import { about, lookFor } from "../lib/subjects.js";

const DAY = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
const VERDICTS = [["loved", "star"], ["liked", "heart"], ["bad", "x"]];

/** A night that has been, and how it was. */
export function PastRow({ ev }) {
  const { prefs, rate, t, lang } = useApp();
  const a = prefs.signals[ev.id]?.a;
  return (
    <li className={`row past s-${ev.style}`}>
      <div className="what"><strong dir="auto">{ev.title}</strong>
        <small><i className="dot" />{[ev.venue && <bdi key="v">{ev.venue}</bdi>, ev.date ? fmt(ev.date, lang, DAY) : styleName(ev.style, lang)].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}</small></div>
      <div className="rate" role="group" aria-label={t.howWasIt}>{VERDICTS.map(([v, icon]) => (
        <button key={v} aria-pressed={a === v} className={v} onClick={() => rate(ev, v)}><Icon n={icon} size={16} fill={a === v && v !== "bad"} />{t[v]}</button>))}</div>
      {["loved", "liked", "bad"].includes(a) && <Why id={ev.id} />}
    </li>
  );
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
      {waiting.length > 0 && <section className="rest"><h2>{t.howWasIt}</h2><p>{t.howSub}</p><ul className="rows">{waiting.map(e => (
        <PastRow key={e.id} ev={e} />))}</ul>
        <button className="quietbtn" onClick={() => setPrefs(p => ({ ...p, unasked: [...(p.unasked || []), ...waiting.map(e => e.id)].slice(-300) }))}>{t.beenHide}</button></section>}
      <section className="rest"><h2>{t.beenFind}</h2>
        <div className="searchbar"><Icon n="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t.beenPh} aria-label={t.beenPh} dir="auto" enterKeyHint="search" />
          {q && <button className="iconbtn" onClick={() => setQ("")} aria-label={t.close}><Icon n="x" /></button>}</div>
        <Past q={q} /></section>
      {rated.length > 0 && <section className="rest"><h2>{t.beenRated}</h2><ul className="rows">{rated.map(([id, s]) => (
        <li key={id} className={`row s-${s.style}`}><div className="what"><strong dir="auto">{s.title}</strong><small>{t[s.a]}{s.venue && s.venue !== s.title && <> · <bdi>{s.venue}</bdi></>}</small></div>
          <button className="iconbtn" aria-label={`${t.remove}: ${s.title}`} title={t.remove} onClick={() => removeSignal(id)}><Icon n="x" size={16} /></button></li>))}</ul></section>}
    </main>
  );
}
