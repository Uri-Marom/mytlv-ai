import { useApp } from "../ctx.js";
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
