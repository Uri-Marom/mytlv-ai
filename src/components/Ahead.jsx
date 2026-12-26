import { useMemo } from "react";
import { useApp } from "../ctx.js";
import { AHEAD, ahead, outOf } from "../lib/taste.js";
import { addDays, fmt, isWeekend } from "../lib/dates.js";
import { styleName } from "../lib/i18n.js";
import { MODES, modeOf } from "../lib/modes.js";
import { Modes, Rail, dayName } from "./Days.jsx";
import { Rows, useReason } from "./Event.jsx";
import { Tables } from "./Follow.jsx";
import Icon from "./Icon.jsx";

const DATED = MODES.filter(m => m.styles);

/** What it is, why it is here, and whether there is another chance. */
function About({ ev, more }) {
  const { t, lang } = useApp(), why = useReason(ev);
  return <bdi>{[...new Set([styleName(ev.style, lang), why, more > 0 && t.moreDates(more)])].filter(Boolean).join(" · ")}</bdi>;
}

/** Two weeks on one page: only what fits their taste, a few a day. The rest of a day is one tap away. */
export default function Ahead({ mode, go, to }) {
  const { prefs, events, nights, scores, now, t, lang } = useApp(), styles = modeOf(mode)?.styles, kind = styles ? mode : null;
  // Settled like a day's picks: a ♥ or a no does not shuffle the page.
  const plan = useMemo(() => ahead(nights, scores, now, prefs.saved, styles),
    [events, mode, prefs.love, prefs.never, prefs.favs, prefs.hidden, prefs.people, prefs.topics, prefs.subjects, now]);     // eslint-disable-line
  const out = useMemo(() => outOf(prefs.signals), [prefs.signals]);
  const days = plan.map(d => ({ ...d, list: d.list.filter(e => !out(e)) })).filter(d => d.list.length), n = days.reduce((s, d) => s + d.list.length, 0);
  const D = { day: "numeric", month: "short" };
  return (
    <main className="days ahead">
      <Rail day="next" go={go} />
      <header className="dayhead"><h1>{t.twoWeeks}</h1>
        <p><b><bdi>{fmt(now, lang, D)} – {fmt(addDays(now, AHEAD - 1), lang, D)}</bdi></b><span className="hl">{t.forYou(n)}</span></p></header>
      <Modes mode={kind} list={DATED} pick={m => go("next", m)} />
      <Tables />
      {!prefs.swept && n > 0 && <p className="hint touchonly">{t.swipeAway}</p>}
      {days.map(({ day, list, more, dates }) => (
        <section className={`rest ${isWeekend(day) ? "we" : ""}`} key={day}>
          <h2><button onClick={() => { go(day, kind); scrollTo(0, 0); }} aria-label={`${fmt(day, lang, { weekday: "long", day: "numeric", month: "long" })}: ${t.wholeDay}`}>
            <span>{dayName(day, now, t, lang)}</span><small>{fmt(day, lang, D)}</small><em>{more > 0 ? t.moreForYou(more) : t.wholeDay}<Icon n="arrow" size={16} /></em></button></h2>
          <Rows list={list} note={e => <About ev={e} more={dates.get(e.id)} />} />
        </section>))}
      {n === 0 && <div className="empty"><h2>{t.nothing}</h2><p>{t.nothingSub}</p><button className="btn" onClick={() => to("swipe")}>{t.obGo}</button></div>}
    </main>);
}
