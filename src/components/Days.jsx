import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { QUIET, STYLES, wildcard } from "../lib/taste.js";
import { addDays, cityNow, fmt, isWeekend } from "../lib/dates.js";
import { styleName } from "../lib/i18n.js";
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

export default function Days({ day, go }) {
  const { nights, picksFor, scores, model, addMissing, now, t, lang } = useApp();
  const [only, setOnly] = useState(null);
  const all = nights[day] || [];
  useEffect(() => setOnly(null), [day]);

  const { picks, wild, rest, started } = useMemo(() => {
    const { date, time } = cityNow();
    // Tonight, things that began over an hour ago move out of the way.
    const hourAgo = `${String(Math.max(0, +time.slice(0, 2) - 1)).padStart(2, "0")}${time.slice(2)}`;
    const gone = e => day === now && e.start && (date > now ? e.date === now || e.start < hourAgo : e.date === now && e.start < hourAgo);
    const live = all.filter(e => !gone(e));
    const picks = picksFor(day).filter(e => !gone(e));
    const wild = wildcard(live, scores, picks, model, day);
    const shown = new Set([...picks, wild].filter(Boolean).map(e => e.id));
    return { picks, wild, rest: live.filter(e => !shown.has(e.id)), started: all.filter(gone) };
  }, [all, picksFor, scores, model, day, now]);

  const counts = useMemo(() => rest.reduce((m, e) => ((m[e.style] = (m[e.style] || 0) + 1), m), {}), [rest]);
  const main = useMemo(() => (model.love.has(QUIET) ? rest : rest.filter(e => e.style !== QUIET)), [rest, model]);
  const list = only && counts[only] ? rest.filter(e => e.style === only) : main;
  const next = addDays(day, 1);

  return (
    <main className="days">
      <Rail day={day} go={go} />
      <header className="dayhead">
        <h1>{dayName(day, now, t, lang)}</h1>
        <p><b>{fmt(day, lang, { day: "numeric", month: "long" })}</b><span className="hl">{t.forYou(picks.length)}</span><span>{t.on(all.length)}</span></p>
      </header>

      {picks.length === 0 && <div className="empty"><h2>{t.nothing}</h2><p>{t.nothingSub}</p></div>}
      {(picks.length > 0 || wild) && (
        <section className="wall">
          {picks.map((e, i) => <Poster key={e.id} ev={e} lead={i === 0} />)}
          {wild && <Poster ev={wild} wild />}
        </section>
      )}

      {rest.length > 0 && (
        <section className="rest">
          <h2>{t.rest}</h2>
          <div className="chips" role="group">
            <button aria-pressed={!only} onClick={() => setOnly(null)}>{t.all} {main.length}</button>
            {STYLES.filter(s => counts[s]).map(s => (
              <button key={s} className={`s-${s}`} aria-pressed={only === s} onClick={() => setOnly(only === s ? null : s)}>
                <i className="dot" />{styleName(s, lang)} {counts[s]}
              </button>
            ))}
          </div>
          <ul className="rows">{list.map(e => <Row key={e.id} ev={e} />)}</ul>
        </section>
      )}
      {started.length > 0 && (
        <details className="started"><summary>{t.started(started.length)}</summary>
          <ul className="rows">{started.map(e => <Row key={e.id} ev={e} />)}</ul></details>
      )}
      <button className="addmore" onClick={() => addMissing()}><b>{t.missing}</b><span>{t.missingSub}</span></button>
      <button className="nextday" onClick={() => { go(next); scrollTo(0, 0); }}>
        <span>{t.next(dayName(next, now, t, lang))}</span><Icon n="arrow" size={28} />
      </button>
    </main>
  );
}
