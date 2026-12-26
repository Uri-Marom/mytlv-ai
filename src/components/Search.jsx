import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { nightOf } from "../lib/dates.js";
import { nameKey } from "../lib/link.js";
import { styleName, topicNames } from "../lib/i18n.js";
import { findPeople, peopleOf } from "../lib/people.js";
import { Past } from "./Been.jsx";
import { findPlaces } from "../lib/around.js";
import { findTopics } from "../lib/follow.js";
import { FollowKind, FollowSubject } from "./Follow.jsx";
import { about, sameSubject, subject } from "../lib/subjects.js";
import { kindName, hoodName } from "../lib/i18n.js";
import { Row } from "./Event.jsx";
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
  const live = useMemo(() => events.filter(e => nightOf(e) >= now), [events, now]);
  // [event, what it is, everything written about it]
  const index = useMemo(() => live.map(e => {
    const short = [e.title, ...peopleOf(e), e.venue, e.aka, e.also, e.hood, e.artist?.genre, ...e.tags, styleName(e.style, "en"), styleName(e.style, "he"), ...(e.topics || []).flatMap(topicNames)].join(" ").toLowerCase();
    return [e, short, `${short} ${(e.description || "").toLowerCase()}`];
  }), [live]);
  const terms = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const tables = useMemo(() => findPlaces(q, around?.places || []), [q, around]);
  const kinds = useMemo(() => findTopics(q, topicNames), [q]);
  const who = useMemo(() => findPeople(q, live), [q, live]);
  // A subject we know in both languages, or one they follow: what is about it, then what only mentions it, then what has been.
  const typed = useMemo(() => subject(q), [q]), had = sameSubject(prefs.subjects, typed);
  const theme = useMemo(() => (typed && (typed.known || had) ? subject(q, had?.also) : null), [q, typed, had]);
  const [on, passing] = useMemo(() => {
    const L = [[], [], []];
    if (theme) for (const e of live) L[about(e, theme)].push(e);
    return [L[2], L[1]];
  }, [theme, live]);
  const hits = useMemo(() => {
    if (!terms.length) return [];
    const phrase = terms.join(" "), named = new Set(who.filter(h => h.fit >= 2).flatMap(h => h.events));
    const rank = ([e, short, all]) => (named.has(e) ? 0 : short.includes(phrase) ? 1 : all.includes(phrase) ? 2
      : terms.every(w => short.includes(w)) ? 3 : terms.every(w => all.includes(w)) ? 4 : 9);
    const r = index.map(x => [x[0], rank(x)]).filter(x => x[1] < 9);
    // "שיר" and "ראובן" far apart in a long blurb is not what someone typing a name is after.
    const close = r.some(x => x[1] < 3) && terms.length > 1 ? r.filter(x => x[1] < 4) : r;
    return close.map((x, i) => [x[0], x[1], i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
  }, [q, index, who]);        // eslint-disable-line
  return (
    <main className="search">
      <div className="searchbar">
        <Icon n="search" /><input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder={t.search} aria-label={t.search} dir="auto" enterKeyHint="search" />
        <button className="iconbtn" onClick={onClose} aria-label={t.close}><Icon n="x" /></button>
      </div>
      {!theme && <div className="seg when" role="group" aria-label={t.when}><button aria-pressed={!past} onClick={() => setPast(false)}>{t.upcoming}</button><button aria-pressed={past} onClick={() => setPast(true)}>{t.past}</button></div>}
      {!past && who.length > 0 && <ul className="found">{who.map(({ name, events: L }) => { const on = prefs.people.includes(name); return (
        <li key={name}><button className="foundname" onClick={() => setQ(name)}><b><bdi>{name}</bdi></b><small>{t.results(L.length)}</small></button>
          <button className="btn ghost" aria-pressed={on} onClick={() => follow(name, !on)}>{on ? t.following : t.follow}</button></li>); })}</ul>}
      {!past && kinds.length > 0 && <div className="found kindsfound">{kinds.map(id => <FollowKind key={id} id={id} />)}</div>}
      {!past && tables.length > 0 && <ul className="found">{tables.map(p => (
        <li key={p.id}><button className="foundname" onClick={() => showPlace(p.id)}><b><bdi>{p.name}</bdi></b><small>{kindName(p.kind, lang)} · {hoodName(p.hood, lang)}</small></button></li>))}</ul>}
      {typed && (theme || (!past && hits.length > 0 && !who.length && !kinds.length && !tables.length && !findVenue(q))) && <FollowSubject s={theme || typed} />}
      {theme ? <>
        <section className="rest"><h2>{t.upcoming}</h2>{on.length ? <><p className="count">{t.results(on.length)}</p><ul className="rows">{on.slice(0, 80).map(e => <Row key={e.id} ev={e} withDate />)}</ul></> : <p className="hint">{t.subjNothing}</p>}</section>
        {passing.length > 0 && <details className="rest passing"><summary>{t.subjPassing(passing.length)}</summary><ul className="rows">{passing.slice(0, 60).map(e => <Row key={e.id} ev={e} withDate />)}</ul></details>}
        <section className="rest"><h2>{t.past}</h2><Past q={q} theme={theme} /></section>
        <Ask name={q.trim().slice(0, 80)} quiet />
      </> : past ? <Past q={q} /> : terms.length > 0 && (hits.length || !tables.length) && (hits.length
        ? <><p className="count">{t.results(hits.length)}</p><ul className="rows">{hits.slice(0, 80).map(e => <Row key={e.id} ev={e} withDate />)}</ul><Ask name={q.trim().slice(0, 80)} quiet /></>
        : <div className="empty"><h2>{t.searchNone(q)}</h2><button className="quietbtn" onClick={() => setPast(true)}>{t.lookPast}</button><Ask name={q.trim().slice(0, 80)} /></div>)}
    </main>
  );
}
