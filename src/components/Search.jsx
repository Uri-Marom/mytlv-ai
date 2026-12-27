import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { addDays, diffDays, fmt, longGone, nightOf, weekendOf } from "../lib/dates.js";
import { answer, indexOf, readAsk } from "../lib/ask.js";
import { nameKey } from "../lib/link.js";
import { topicNames } from "../lib/i18n.js";
import { findPeople } from "../lib/people.js";
import { Past } from "./Been.jsx";
import { findPlaces } from "../lib/around.js";
import { findTopics } from "../lib/follow.js";
import { FollowKind, FollowSubject } from "./Follow.jsx";
import { about, sameSubject, subject } from "../lib/subjects.js";
import { kindName, hoodName } from "../lib/i18n.js";
import { Rows } from "./Event.jsx";
import Icon from "./Icon.jsx";

/** One tap sends the request; a link can follow. */
function Ask({ name, quiet }) {
  const { ask, addMissing, prefs, t } = useApp();
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  useEffect(() => setErr(null), [name]);
  if (!nameKey(name)) return null;
  const sent = prefs.asked.find(a => nameKey(a.name) === nameKey(name));
  if (sent) return <p className="asksent" role="status"><b>✓ <bdi>{t.askedFor(name)}</bdi></b>{!sent.link && <button className="quietbtn" onClick={() => addMissing({ title: name })}>{t.addLink}</button>}</p>;
  const send = async () => { setBusy(true); setErr(await ask({ name })); setBusy(false); };
  return <div className="askbox">{quiet && <p>{t.notIt}</p>}
    <button className={`btn ${quiet ? "ghost" : ""}`} disabled={busy} onClick={send}><bdi>{t.askFor(name)}</bdi></button>
    {err && <p className="err" role="alert">{t[err]}</p>}</div>;
}

/** Any day, the coming week, the weekend, or a date. */
export function WhenBar({ days, onPick, single }) {
  const { now, t, lang } = useApp();
  const weekend = weekendOf(now), is = L => !!days && days.join() === L.join(), week = Array.from({ length: 7 }, (_, i) => [addDays(now, i)]);
  const bar = useRef(null), key = (days || []).join();
  useEffect(() => { bar.current?.querySelector('[aria-pressed="true"], .on')?.scrollIntoView({ inline: "center", block: "nearest" }); }, [key]);
  const other = days && !is(weekend) && !week.some(is) ? days : null;
  return (
    <div className="chips whenbar" ref={bar} role="group" aria-label={t.when}>
      {!single && <button aria-pressed={!days} onClick={() => onPick(null)}>{t.anyDay}</button>}
      {week.map((d, i) => <button key={d[0]} type="button" aria-pressed={is(d)} onClick={() => onPick(is(d) && !single ? null : d)}>{i === 0 ? t.tonight : i === 1 ? t.tomorrow : fmt(d[0], lang, { weekday: "long" })}</button>)}
      {!single && weekend.length > 1 && <button aria-pressed={is(weekend)} onClick={() => onPick(is(weekend) ? null : weekend)}>{t.weekendW}</button>}
      <label className={other ? "on" : ""}><span>{other ? other.map(d => fmt(d, lang, { day: "numeric", month: "numeric" })).join(", ") : t.otherDay}</span>
        <input type="date" aria-label={t.otherDay} min={now} value={other?.[0] || ""} onChange={e => { const d = e.target.value; (d || !single) && onPick(d && diffDays(d, now) >= 0 ? [d] : null); }} /></label>
    </div>);
}

export default function Search({ start, onClose }) {
  const { events, prefs, follow, findVenue, around, showPlace, now, t, lang } = useApp();
  const [q, setQ] = useState(start), [past, setPast] = useState(false);
  const input = useRef(null);
  useEffect(() => { if (!start) input.current?.focus(); }, []);     // eslint-disable-line
  useEffect(() => {
    const k = e => e.key === "Escape" && !document.querySelector("dialog[open]") && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  const live = useMemo(() => events.filter(e => nightOf(e) >= now && !longGone(e, now)), [events, now]);
  const index = useMemo(() => indexOf(live), [live]);
  // "Teder or Radical on Saturday": the day and the places are read from the words; a day can be tapped too.
  const [pick, setPick] = useState(null);
  const read = useMemo(() => readAsk(q, index, now), [q, index, now]);
  const days = read.days || pick, one = read.alts.length < 2, text = one ? read.alts[0] || "" : "";
  const onDay = L => (days ? L.filter(e => days.includes(nightOf(e))) : L);
  const setDay = d => { if (read.days) setQ(read.rest); setPick(d); };
  const tables = useMemo(() => (one ? [text] : read.alts).flatMap(x => findPlaces(x, around?.places || [])), [read, around]);
  const kinds = useMemo(() => (days ? [] : findTopics(text, topicNames)), [text, days]);
  const who = useMemo(() => findPeople(text, live), [text, live]);
  // A subject we know in both languages, or one they follow: what is about it, then what only mentions it, then what has been.
  const typed = useMemo(() => subject(text), [text]), had = sameSubject(prefs.subjects, typed);
  const theme = useMemo(() => (typed && (typed.known || had) ? subject(text, had?.also) : null), [text, typed, had]);
  const [on, passing] = useMemo(() => {
    const L = [[], [], []];
    if (theme) for (const e of live) L[about(e, theme)].push(e);
    return [L[2], L[1]];
  }, [theme, live]);
  const { hits, none } = useMemo(() => answer({ days, alts: read.alts }, index, new Set(who.filter(h => h.fit >= 2).flatMap(h => h.events))), [read, days, index, who]);     // eslint-disable-line
  const coming = onDay(on), mention = onDay(passing);
  return (
    <main className="search">
      <div className="searchbar">
        <Icon n="search" /><input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder={t.search} aria-label={t.search} dir="auto" enterKeyHint="search" />
        <button className="iconbtn" onClick={onClose} aria-label={t.close}><Icon n="x" /></button>
      </div>
      {!past && <WhenBar days={days} onPick={setDay} />}
      {!q.trim() && !days && <p className="egline"><button onClick={() => setQ(t.askEg)}><span>{t.askEgT}</span> <bdi>{t.askEg}</bdi></button></p>}
      {!theme && !days && <div className="seg when" role="group" aria-label={t.when}><button aria-pressed={!past} onClick={() => setPast(false)}>{t.upcoming}</button><button aria-pressed={past} onClick={() => setPast(true)}>{t.past}</button></div>}
      {!past && who.length > 0 && <ul className="found">{who.map(({ name, events: L }) => { const on = prefs.people.includes(name); return (
        <li key={name}><button className="foundname" onClick={() => setQ(name)}><b><bdi>{name}</bdi></b><small>{t.results(L.length)}</small></button>
          <button className="btn ghost" aria-pressed={on} onClick={() => follow(name, !on)}>{on ? t.following : t.follow}</button></li>); })}</ul>}
      {!past && kinds.length > 0 && <div className="found kindsfound">{kinds.map(id => <FollowKind key={id} id={id} />)}</div>}
      {!past && tables.length > 0 && <ul className="found">{tables.map(p => (
        <li key={p.id}><button className="foundname" onClick={() => showPlace(p.id)}><b><bdi>{p.name}</bdi></b><small>{kindName(p.kind, lang)} · {hoodName(p.hood, lang)}</small></button></li>))}</ul>}
      {typed && (theme || (!past && hits.length > 0 && !who.length && !kinds.length && !tables.length && !findVenue(q))) && <FollowSubject s={theme || typed} />}
      {theme ? <>
        <section className="rest"><h2>{t.upcoming}</h2>{coming.length ? <><p className="count">{t.results(coming.length)}</p><Rows list={coming.slice(0, 80)} withDate /></> : <p className="hint">{t.subjNothing}</p>}</section>
        {mention.length > 0 && <details className="rest passing"><summary>{t.subjPassing(mention.length)}</summary><Rows list={mention.slice(0, 60)} withDate /></details>}
        <section className="rest"><h2>{t.past}</h2><Past q={text} theme={theme} /></section>
        <Ask name={q.trim().slice(0, 80)} quiet />
      </> : past && !days ? <Past q={q} /> : (read.alts.length > 0 || days) && (hits.length || none.length > 0 || !tables.length) && (hits.length || (days && none.length > 0)
        ? <>{hits.length > 0 && <p className="count">{days ? t.resultsOn(hits.length) : t.results(hits.length)}</p>}<Rows key={(days || []).join()} list={hits.slice(0, 80)} withDate />
          {none.map(x => <section className="rest nextup" key={x.what}><h2>{t.noneThat(x.what)}</h2>{x.next.length > 0 ? <><p>{t.nextThere}</p><Rows list={x.next} withDate /></> : <p>{t.noneAtAll}</p>}</section>)}
          {one && text && <Ask name={text.slice(0, 80)} quiet />}</>
        : <div className="empty"><h2>{q.trim() ? t.searchNone(q) : t.noneDay}</h2><button className="quietbtn" onClick={() => setPast(true)}>{t.lookPast}</button><Ask name={text.slice(0, 80)} /></div>)}
    </main>
  );
}
