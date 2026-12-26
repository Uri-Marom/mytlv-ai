import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { QUIET, STYLES, wildcard } from "../lib/taste.js";
import { addDays, cityNow, dow, fmt, isWeekend } from "../lib/dates.js";
import { styleName } from "../lib/i18n.js";
import { canBook } from "../lib/around.js";
import { MODES, modeOf, nextWith } from "../lib/modes.js";
import { pickTop } from "../lib/taste.js";
import ArtShows from "./Art.jsx";
import Eat from "./Eat.jsx";
import { Poster, Row } from "./Event.jsx";
import Icon from "./Icon.jsx";

const RAIL = 60;

function dayName(iso, now, t, lang) {
  if (iso === now) return t.tonight;
  if (iso === addDays(now, 1)) return t.tomorrow;
  return fmt(iso, lang, { weekday: "long" });
}

function Rail({ day, go }) {
  const { nights, picksFor, now, lang } = useApp();
  const ref = useRef(null), first = useRef(true);
  const days = useMemo(() => Array.from({ length: RAIL }, (_, i) => addDays(now, i)), [now]);
  useEffect(() => {
    const box = ref.current, el = box?.querySelector("[aria-current]");
    if (!el) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    box.scrollBy({ left: a.left + a.width / 2 - b.left - b.width / 2, behavior: first.current ? "auto" : "smooth" });
    first.current = false;
  }, [day, lang]);
  return (
    <nav className="rail" ref={ref}>
      {days.map(d => {
        const n = picksFor(d).length, num = +d.slice(8);
        return (
          <button key={d} className={`tab ${isWeekend(d) ? "we" : ""} ${nights[d] ? "" : "none"}`}
            aria-current={d === day ? "date" : undefined} onClick={() => go(d)}
            aria-label={fmt(d, lang, { weekday: "long", day: "numeric", month: "long" })}>
            <small>{fmt(d, lang, num === 1 ? { month: "short" } : { weekday: "short" })}</small>
            <b>{num}</b>
            <span className="pips" aria-hidden="true">{Array.from({ length: Math.min(n, 8) }, (_, i) => <i key={i} />)}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** What do you feel like? */
function Modes({ mode, pick }) {
  const { t } = useApp(), ref = useRef(null);
  useEffect(() => { const b = ref.current, el = mode && b.querySelector("[aria-pressed=true]"); if (el) { const x = el.getBoundingClientRect(), y = b.getBoundingClientRect(); if (x.left < y.left || x.right > y.right) b.scrollBy({ left: x.left + x.width / 2 - y.left - y.width / 2 }); } }, [mode]);
  return <div className="chips modes" role="group" aria-label={t.modeT} ref={ref}>{[{ id: null }, ...MODES].map(m => (
    <button key={m.id || "all"} aria-pressed={mode === m.id} onClick={() => pick(mode === m.id ? null : m.id)}>{t.modes[m.id || "all"]}</button>))}</div>;
}

/** A new place they asked about is taking bookings. */
function Booking() {
  const { around, prefs, setPrefs, t } = useApp();
  const drop = m => setPrefs(p => ({ ...p, wait: Object.fromEntries(Object.entries(p.wait || {}).filter(([k, w]) => k !== m.id && w.n !== (m.name || m.place))) }));
  return canBook(around?.moves || [], prefs.wait).map(m => (
    <div className="bookbar" role="status" key={m.id}><b><bdi>{t.bookNow(`\u2068${m.name || m.place}\u2069`)}</bdi></b>
      <a className="btn" href={m.book} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(() => drop(m), 400)}>{t.bookT}</a>
      <button className="iconbtn" onClick={() => drop(m)} aria-label={t.close}><Icon n="x" /></button></div>));
}

export default function Days({ day, mode, go, to }) {
  const { around, loadAround, prefs, nights, picksFor: allPicks, scores, model, addMissing, now, t, lang } = useApp();
  const styles = modeOf(mode)?.styles, undated = mode && !styles;
  const [only, setOnly] = useState(null);
  const all = useMemo(() => (nights[day] || []).filter(e => !styles || styles.includes(e.style)), [nights, day, mode]);     // eslint-disable-line
  // Asked for one kind of thing: the picks are the best of that kind, not what is left of the usual ones.
  const picksFor = useMemo(() => (styles ? () => pickTop(all, scores, prefs.cap) : allPicks), [all, scores, prefs.cap, allPicks, mode]);     // eslint-disable-line
  useEffect(() => setOnly(null), [day, mode]);

  const { picks, wild, rest, started } = useMemo(() => {
    const { date, time } = cityNow();
    // Tonight, things that began over an hour ago move out of the way.
    const hourAgo = `${String(Math.max(0, +time.slice(0, 2) - 1)).padStart(2, "0")}${time.slice(2)}`;
    const gone = e => day === now && e.start && (date > now ? e.date === now || e.start < hourAgo : e.date === now && e.start < hourAgo);
    const live = all.filter(e => !gone(e));
    const picks = picksFor(day).filter(e => !gone(e));
    const wild = styles ? null : wildcard(live, scores, picks, model, day);
    const shown = new Set([...picks, wild].filter(Boolean).map(e => e.id));
    return { picks, wild, rest: live.filter(e => !shown.has(e.id)), started: all.filter(gone) };
  }, [all, picksFor, scores, model, day, now]);

  const counts = useMemo(() => rest.reduce((m, e) => ((m[e.style] = (m[e.style] || 0) + 1), m), {}), [rest]);
  const main = useMemo(() => (model.love.has(QUIET) || styles ? rest : rest.filter(e => e.style !== QUIET)), [rest, model, mode]);     // eslint-disable-line
  const list = only && counts[only] ? rest.filter(e => e.style === only) : main;
  const next = addDays(day, 1), kinds = styles ? STYLES.filter(s => counts[s]) : [], later = styles && !all.length ? nextWith(nights, day, styles) : null;

  return (
    <main className="days">
      <Rail day={day} go={go} />
      <header className="dayhead">
        <h1>{dayName(day, now, t, lang)}</h1>
        <p><b>{fmt(day, lang, { day: "numeric", month: "long" })}</b>{!undated && <><span className="hl">{t.forYou(picks.length)}</span><span>{t.on(all.length)}</span></>}</p>
      </header>
      <Modes mode={mode} pick={m => go(day, m)} />
      <Booking />
      {undated && (!around ? <p className="hint" role="status">{t.cityWait}</p>
        : around.bad ? <div className="empty"><p>{t.cityFail}</p><button className="btn ghost" onClick={loadAround}>{t.retry}</button></div>
        : mode === "art" ? <div className="cityview"><ArtShows key={day} list={around.shows} day={day === now ? cityNow().date : day} /></div> : <Eat key={day} data={around} day={day} go={to} />)}
      {!undated && <>

      {styles && !all.length ? <div className="empty"><h2>{t.modeNone(t.modes[mode])}</h2>{later && <button className="btn" onClick={() => go(later)}>{t.modeNext(fmt(later, lang, { weekday: "long", day: "numeric", month: "long" }))}</button>}</div>
        : picks.length === 0 && !styles && <div className="empty"><h2>{t.nothing}</h2><p>{t.nothingSub}</p></div>}
      {(picks.length > 0 || wild) && (
        <section className="wall">
          {picks.map((e, i) => <Poster key={e.id} ev={e} lead={i === 0} />)}
          {wild && <Poster ev={wild} wild />}
        </section>
      )}

      {rest.length > 0 && (
        <section className="rest">
          <h2>{picks.length || !styles ? t.rest : t.modes[mode]}</h2>
          {kinds.length > 1 && <div className="chips" role="group">
            <button aria-pressed={!only} onClick={() => setOnly(null)}>{t.all} {main.length}</button>
            {kinds.map(s => (
              <button key={s} className={`s-${s}`} aria-pressed={only === s} onClick={() => setOnly(only === s ? null : s)}>
                <i className="dot" />{styleName(s, lang)} {counts[s]}
              </button>
            ))}
          </div>}
          <ul className="rows">{list.map(e => <Row key={e.id} ev={e} />)}</ul>
        </section>
      )}
      {mode === "out" && (around?.nights || []).some(x => x.type === "market" && x.days?.includes(dow(day))) && (
        <section className="rest"><h2>{t.standing}</h2><ul className="rows notes">{around.nights.filter(x => x.type === "market" && x.days?.includes(dow(day))).map(x => (
          <li key={x.id} className="row note"><a className="rowhit" href={x.src} target="_blank" rel="noopener noreferrer"><span className="kind"><bdi>{x.start}</bdi></span><span className="what"><strong dir="auto">{x[lang]}</strong><small><bdi>{x.place}</bdi></small></span></a></li>))}</ul></section>)}
      {started.length > 0 && (
        <details className="started"><summary>{t.started(started.length)}</summary>
          <ul className="rows">{started.map(e => <Row key={e.id} ev={e} />)}</ul></details>
      )}
      </>}
      <button className="addmore" onClick={() => addMissing()}><b>{t.missing}</b><span>{t.missingSub}</span></button>
      <button className="nextday" onClick={() => { go(next); scrollTo(0, 0); }}>
        <span>{t.next(dayName(next, now, t, lang))}</span><Icon n="arrow" size={28} />
      </button>
    </main>
  );
}
