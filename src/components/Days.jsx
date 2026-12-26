import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { QUIET, STYLES, outOf, wildcard } from "../lib/taste.js";
import { addDays, cityNow, dow, longGone, fmt, isWeekend, synopsis } from "../lib/dates.js";
import { styleName, topicName } from "../lib/i18n.js";
import { MODES, modeOf, nextWith } from "../lib/modes.js";
import { pickTop } from "../lib/taste.js";
import ArtShows from "./Art.jsx";
import Eat from "./Eat.jsx";
import { FollowKind, OnSale, Tables } from "./Follow.jsx";
import { TOPICS, isAbout } from "../lib/follow.js";
import { Poster, Row, Rows } from "./Event.jsx";
import Icon from "./Icon.jsx";

export const RAIL = 60;

export function dayName(iso, now, t, lang) {
  if (iso === now) return t.tonight;
  if (iso === addDays(now, 1)) return t.tomorrow;
  return fmt(iso, lang, { weekday: "long" });
}

export function Rail({ day, go }) {
  const { nights, top, prefs, now, t, lang } = useApp();
  const ref = useRef(null), first = useRef(true);
  const days = useMemo(() => Array.from({ length: RAIL }, (_, i) => addDays(now, i)), [now]);
  useEffect(() => {
    const box = ref.current, el = box?.querySelector(".tab[aria-current]:not(.two)");
    if (!el) { first.current = false; return; }
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    box.scrollBy({ left: a.left + a.width / 2 - b.left - b.width / 2, behavior: first.current ? "auto" : "smooth" });
    first.current = false;
  }, [day, lang]);
  return (
    <nav className="rail" ref={ref}>
      <button className="tab two" aria-current={day === "next" ? "page" : undefined} onClick={() => go("next")} aria-label={`${t.twoWeeks}: ${t.eatNew}`}><small>{t.twoA}</small><b>14</b><span>{t.twoB}</span></button>
      {days.map(d => {
        const mine = (nights[d] || []).some(e => prefs.saved[e.id]), n = (top[d] || []).filter(id => !prefs.saved[id]).length, num = +d.slice(8);
        return (
          <button key={d} className={`tab ${isWeekend(d) ? "we" : ""} ${nights[d] ? "" : "none"}`}
            aria-current={d === day ? "date" : undefined} onClick={() => go(d)}
            aria-label={[fmt(d, lang, { weekday: "long", day: "numeric", month: "long" }), mine && t.savedDay, n > 0 && t.standOut(n)].filter(Boolean).join(", ")}>
            <small>{fmt(d, lang, num === 1 ? { month: "short" } : { weekday: "short" })}</small>
            <b>{num}</b>
            <span className="pips" aria-hidden="true">{mine && <Icon n="heart" size={11} fill />}{Array.from({ length: Math.min(n, 3) }, (_, i) => <i key={i} />)}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** What do you feel like? */
export function Modes({ mode, pick, list = MODES }) {
  const { t } = useApp(), ref = useRef(null);
  useEffect(() => { const b = ref.current, el = mode && b.querySelector("[aria-pressed=true]"); if (el) { const x = el.getBoundingClientRect(), y = b.getBoundingClientRect(); if (x.left < y.left || x.right > y.right) b.scrollBy({ left: x.left + x.width / 2 - y.left - y.width / 2 }); } }, [mode]);
  return <div className="chips modes" role="group" aria-label={t.modeT} ref={ref}>{[{ id: null }, ...list].map(m => (
    <button key={m.id || "all"} aria-pressed={mode === m.id} onClick={() => pick(mode === m.id ? null : m.id)}>{t.modes[m.id || "all"]}</button>))}</div>;
}

export default function Days({ day, mode, go, to }) {
  const { around, loadAround, prefs, events, nights, picksFor: allPicks, top, scores, model, addMissing, now, t, lang } = useApp();
  const styles = modeOf(mode)?.styles, undated = mode && !styles;
  const [only, setOnly] = useState(null), [topic, setTopic] = useState(null);
  const every = useMemo(() => (nights[day] || []).filter(e => !styles || styles.includes(e.style)), [nights, day, mode]);     // eslint-disable-line
  const [all, removed] = useMemo(() => { const out = outOf(prefs.signals); return [every.filter(e => !out(e)), every.filter(out)]; }, [every, prefs.signals]);
  // Asked for one kind of thing: the picks are the best of that kind, not what is left of the usual ones.
  const picksFor = useMemo(() => (styles ? () => pickTop(all, scores, prefs.cap) : allPicks), [all, scores, prefs.cap, allPicks, mode]);     // eslint-disable-line
  useEffect(() => { setOnly(null); setTopic(null); }, [day, mode]);
  useEffect(() => setTopic(null), [only]);

  // The picks this day opened with. A like or a no teaches for next time, and does not shuffle the page now.
  const settled = useMemo(() => { const picks = picksFor(day); return { picks, wild: styles ? null : wildcard(all, scores, picks, model, day) }; },
    [day, mode, events, prefs.love, prefs.never, prefs.favs, prefs.hidden, prefs.people, prefs.topics, prefs.subjects, prefs.cap, now]);     // eslint-disable-line

  const { picks, wild, rest, started } = useMemo(() => {
    const gone = e => longGone(e, now);        // tonight, they move out of the way
    const live = all.filter(e => !gone(e));
    const here = new Set(live.map(e => e.id)), first = settled.picks.filter(e => !gone(e)), picks = first.filter(e => here.has(e.id));
    // One was turned down: the next best takes the last place.
    if (picks.length < first.length) picks.push(...picksFor(day).filter(e => here.has(e.id) && !first.includes(e) && e !== settled.wild).slice(0, first.length - picks.length));
    const w = settled.wild, wild = !w ? null : here.has(w.id) && !picks.includes(w) ? w : wildcard(live, scores, picks, model, day);
    const shown = new Set([...picks, wild].filter(Boolean).map(e => e.id));
    return { picks, wild, rest: live.filter(e => !shown.has(e.id)), started: all.filter(gone) };
  }, [all, settled, day, now]);     // eslint-disable-line

  const counts = useMemo(() => (styles ? all.filter(e => !started.includes(e)) : rest).reduce((m, e) => ((m[e.style] = (m[e.style] || 0) + 1), m), {}), [rest]);
  const main = useMemo(() => (model.love.has(QUIET) || styles ? rest : rest.filter(e => e.style !== QUIET)), [rest, model, mode]);     // eslint-disable-line
  // The regular cinemas stay out of the way in "All", but it says they are there.
  const cinemas = styles || model.love.has(QUIET) ? [] : rest.filter(e => e.style === QUIET), film = mode === "film" ? synopsis : undefined;
  // Looking at one kind: all of it, picks included, so nothing seems to be missing.
  const chosen = only ? all.filter(e => e.style === only && !started.includes(e)) : [], topics = only ? TOPICS.filter(x => x !== "festival" && chosen.some(e => isAbout(e, x))) : [];
  const list = only && counts[only] ? chosen.filter(e => !topic || isAbout(e, topic)) : main;
  const best = styles ? 0 : (top[day] || []).filter(id => !prefs.saved[id]).length;      // the dots on the strip, in words
  const next = addDays(day, 1), kinds = styles ? STYLES.filter(s => counts[s]) : [], later = styles && !all.length ? nextWith(nights, day, styles) : null;

  return (
    <main className="days">
      <Rail day={day} go={go} />
      <header className="dayhead">
        <h1>{dayName(day, now, t, lang)}</h1>
        <p><b>{fmt(day, lang, { day: "numeric", month: "long" })}</b>{!undated && <><span className="hl">{t.forYou(picks.length)}</span>{best > 0 && <span className="best"><i />{t.standOut(best)}</span>}<span>{t.on(all.length)}</span></>}</p>
      </header>
      <Modes mode={mode} pick={m => go(day, m)} />
      <Tables />
      <OnSale />
      {undated && (!around ? <p className="hint" role="status">{t.cityWait}</p>
        : around.bad ? <div className="empty"><p>{t.cityFail}</p><button className="btn ghost" onClick={loadAround}>{t.retry}</button></div>
        : mode === "art" ? <div className="cityview"><ArtShows key={day} list={around.shows} day={day === now ? cityNow().date : day} /></div> : <Eat key={day} data={around} day={day} go={to} />)}
      {!undated && <>

      {styles && !all.length ? <div className="empty"><h2>{t.modeNone(t.modes[mode])}</h2>{later && <button className="btn" onClick={() => go(later)}>{t.modeNext(fmt(later, lang, { weekday: "long", day: "numeric", month: "long" }))}</button>}</div>
        : picks.length === 0 && !styles && <div className="empty"><h2>{t.nothing}</h2><p>{t.nothingSub}</p></div>}
      {(picks.length > 0 || wild) && !only && (
        <section className="wall">
          {picks.map((e, i) => <Poster key={e.id} ev={e} lead={i === 0} />)}
          {wild && <Poster ev={wild} wild />}
        </section>
      )}

      {cinemas.length > 0 && <details className="started cinemas"><summary>{t.atCinema(cinemas.length)}<small dir="auto">{cinemas.map(e => e.title).join(" · ")}</small></summary>
        <Rows list={cinemas} note={synopsis} /></details>}

      {(rest.length > 0 || kinds.length > 0) && (
        <section className="rest">
          <h2>{only ? styleName(only, lang) : picks.length || !styles ? t.rest : t.modes[mode]}</h2>
          {kinds.length > 1 && <div className="chips" role="group">
            <button aria-pressed={!only} onClick={() => setOnly(null)}>{t.all} {main.length}</button>
            {kinds.map(s => (
              <button key={s} className={`s-${s}`} aria-pressed={only === s} onClick={() => setOnly(only === s ? null : s)}>
                <i className="dot" />{styleName(s, lang)} {counts[s]}
              </button>
            ))}
          </div>}
          {topics.length > 0 && <div className="chips topics" role="group"><button aria-pressed={!topic} onClick={() => setTopic(null)}>{t.whole}</button>{topics.map(x => <button key={x} aria-pressed={topic === x} onClick={() => setTopic(topic === x ? null : x)}>{topicName(x, lang)}</button>)}</div>}
          {(only || kinds.length === 1) && <FollowKind id={topic || only || kinds[0]} />}
          {!prefs.swept && list.length > 0 && <p className="hint touchonly">{t.swipeAway}</p>}
          <Rows list={list} note={film} />
        </section>
      )}
      {mode === "out" && (around?.nights || []).some(x => x.type === "market" && x.days?.includes(dow(day))) && (
        <section className="rest"><h2>{t.standing}</h2><ul className="rows notes">{around.nights.filter(x => x.type === "market" && x.days?.includes(dow(day))).map(x => (
          <li key={x.id} className="row note"><a className="rowhit" href={x.src} target="_blank" rel="noopener noreferrer"><span className="kind"><bdi>{x.start}</bdi></span><span className="what"><strong dir="auto">{x[lang]}</strong><small><bdi>{x.place}</bdi></small></span></a></li>))}</ul></section>)}
      {started.length > 0 && (
        <details className="started"><summary>{t.started(started.length)}</summary>
          <Rows list={started} note={film} /></details>
      )}
      {removed.length > 0 && <details className="started removed"><summary>{t.removedN(removed.length)}</summary><ul className="rows">{removed.map(e => <Row key={e.id} ev={e} out />)}</ul></details>}
      </>}
      <button className="addmore" onClick={() => addMissing()}><b>{t.missing}</b><span>{t.missingSub}</span></button>
      <button className="nextday" onClick={() => { go(next); scrollTo(0, 0); }}>
        <span>{t.next(dayName(next, now, t, lang))}</span><Icon n="arrow" size={28} />
      </button>
    </main>
  );
}
