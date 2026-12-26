import { useMemo } from "react";
import { useApp } from "../ctx.js";
import { fmt, nightOf } from "../lib/dates.js";
import { about, others, sameSubject, subject } from "../lib/subjects.js";
import { canBook } from "../lib/around.js";
import { topicName } from "../lib/i18n.js";
import Icon from "./Icon.jsx";

export function useTopic() {
  const { prefs, setPrefs, toast, t, lang } = useApp();
  return id => {
    const was = prefs.topics?.[id];
    setPrefs(p => { const x = { ...p.topics }; if (was) delete x[id]; else x[id] = Date.now(); return { ...p, topics: x }; });
    toast({ text: was ? t.tGone(topicName(id, lang)) : t.tTell(topicName(id, lang)) });
  };
}
export function FollowKind({ id }) {
  const { prefs, t, lang } = useApp(), flip = useTopic(), on = !!prefs.topics?.[id];
  return <button className="btn ghost bell followkind" aria-pressed={on} onClick={() => flip(id)}><Icon n="bell" size={18} fill={on} />{(on ? t.tellOn : t.tell)(topicName(id, lang))}</button>;
}

/** Follow a subject by any word for it; once followed, more words can be added. */
export function FollowSubject({ s }) {
  const { prefs, setPrefs, toast, t } = useApp(), had = sameSubject(prefs.subjects, s), words = others(s);
  const flip = () => {
    setPrefs(p => ({ ...p, subjects: had ? p.subjects.filter(x => x.q !== had.q) : [...(p.subjects || []), { q: s.name, also: [], t: Date.now() }] }));
    toast({ text: had ? t.tGone(s.name) : t.tSubj(s.name) });
  };
  const more = e => {
    e.preventDefault(); const i = e.target.elements.w, w = i.value.trim();
    if (w) setPrefs(p => ({ ...p, subjects: p.subjects.map(x => (x.q === had.q ? { ...x, also: [...new Set([...(x.also || []), w])].slice(0, 12) } : x)) })); i.value = "";
  };
  return (
    <div className="subj">
      <button className="btn ghost bell followkind" aria-pressed={!!had} onClick={flip}><Icon n="bell" size={18} fill={!!had} /><bdi>{(had ? t.tellOn : t.tell)(`“${s.name}”`)}</bdi></button>
      {words.length > 0 && <p>{t.subjAlso} {words.slice(0, 5).map((w, i) => <span key={w}>{i > 0 && ", "}<bdi>{w}</bdi></span>)}</p>}
      {had && <form onSubmit={more}><input name="w" placeholder={t.subjAdd} aria-label={t.subjAdd} dir="auto" maxLength={40} /><button className="btn ghost">{t.add}</button></form>}
    </div>);
}
/** The subjects they follow: how many are coming and the next one. Tapping shows all, past ones too. */
export function Subjects() {
  const { prefs, events, find, now, t, lang } = useApp(), list = prefs.subjects || [];
  const rows = useMemo(() => list.map(x => {
    const s = subject(x.q, x.also), L = events.filter(e => nightOf(e) >= now && about(e, s) === 2).sort((a, b) => (a.date + (a.start || "") < b.date + (b.start || "") ? -1 : 1));
    return [x.q, L.length, L[0]];
  }), [list, events, now]);
  return (
    <>
      {rows.length > 0 && <ul className="found">{rows.map(([q, n, e]) => (
        <li key={q}><button className="foundname" onClick={() => find(q)}><b><bdi>{q}</bdi></b>
          <small>{e ? <>{t.subjN(n)} · {fmt(nightOf(e), lang, { day: "numeric", month: "short" })}: <bdi>{e.title}</bdi></> : t.subjNone}</small></button></li>))}</ul>}
      <form className="subjform" onSubmit={e => { e.preventDefault(); const q = e.target.elements.s.value.trim(); if (subject(q)) find(q); }}>
        <input name="s" placeholder={t.subjEg} aria-label={t.subjI} dir="auto" maxLength={60} enterKeyHint="search" /><button className="btn ghost">{t.subjGo}</button></form>
    </>);
}

/** In Days: something for them went on sale since they last looked. */
export function OnSale() {
  const { book, setPrefs, go, t } = useApp();
  if (!book.unseen) return null;
  const names = [...new Set(book.news.slice(0, 3).map(x => x.ev.title))];
  return (
    <div className="bookbar onsale" role="status"><b>{t.newT(book.unseen)}<small dir="auto">{names.map((n, i) => <span key={n}>{i > 0 && " · "}<bdi>{n}</bdi></span>)}</small></b>
      <button className="btn" onClick={() => go("book")}>{t.newSee}</button>
      <button className="iconbtn" onClick={() => setPrefs(p => ({ ...p, bookSeen: Date.now() }))} aria-label={t.close}><Icon n="x" /></button></div>);
}

/** A new place they asked about is taking bookings. */
export function Tables() {
  const { around, prefs, setPrefs, t } = useApp();
  const drop = m => setPrefs(p => ({ ...p, wait: Object.fromEntries(Object.entries(p.wait || {}).filter(([k, w]) => k !== m.id && w.n !== (m.name || m.place))) }));
  return canBook(around?.moves || [], prefs.wait).map(m => (
    <div className="bookbar" role="status" key={m.id}><b><bdi>{t.bookNow(`\u2068${m.name || m.place}\u2069`)}</bdi></b>
      <a className="btn" href={m.book} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(() => drop(m), 400)}>{t.bookT}</a>
      <button className="iconbtn" onClick={() => drop(m)} aria-label={t.close}><Icon n="x" /></button></div>));
}
