import { useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { sortShows } from "../lib/around.js";
import { fmt } from "../lib/dates.js";
import Away from "./Away.jsx";
import Icon from "./Icon.jsx";

/** Exhibitions open on a day, the ones about to close first. */
export default function Art({ list, day }) {
  const { prefs, setPrefs, hush, t, lang } = useApp(), now = day, quiet = prefs.hush || {};
  const [kind, setKind] = useState(null), see = prefs.see || [];
  const [first] = useState(see);           // same here: a ♥ marks, it does not move
  const s = useMemo(() => sortShows(list.filter(x => (!kind || x.kind === kind) && !quiet[x.id] && !quiet[`at:${x.venue}`]), now), [list, kind, now, prefs.hush]);     // eslint-disable-line
  const all = [...s.last, ...s.on, ...s.soon, ...s.long];
  const keep = id => setPrefs(p => ({ ...p, see: (p.see || []).includes(id) ? p.see.filter(x => x !== id) : [...(p.see || []), id] }));
  const M = { day: "numeric", month: "short" }, when = x => { const y = x.to && x.to.slice(0, 4) !== now.slice(0, 4) && x.to.slice(0, 4) - now.slice(0, 4) > 0 && x.left > 200 ? { ...M, year: "numeric" } : M;
    return x.from > now ? t.from(fmt(x.from, lang, M)) : x.left != null && x.left <= 14 ? `${t.daysLeft(x.left)} · ${t.until(fmt(x.to, lang, M))}` : x.to ? t.until(fmt(x.to, lang, y)) : ""; };
  const Group = ({ title, list: L }) => L.length > 0 && <section className="rest" key={title}><h2>{title}</h2><ul className="shows">{L.map(x => (
    <Away key={x.id} className="row show" label={x.title} onAway={() => hush(x.id, t.hushed, x.venue ? [{ id: `at:${x.venue}`, label: t.hideHere }] : [])}><a href={x.url} target="_blank" rel="noopener noreferrer">
      <Pic x={x} /><span className="what"><b className={x.left != null && x.left <= 14 && !(x.from > now) ? "hl" : ""}>{when(x)}</b><strong dir="auto">{x.title}</strong>{x.artist && <small dir="auto">{x.artist}</small>}<small><bdi>{x.venue}</bdi></small></span></a>
      <button className={`iconbtn heart ${see.includes(x.id) ? "on" : ""}`} aria-pressed={see.includes(x.id)} aria-label={`${t.wantSee}: ${x.title}`} title={t.wantSee} onClick={() => keep(x.id)}><Icon n="heart" fill={see.includes(x.id)} /></button></Away>))}</ul></section>;
  const hiddenAt = Object.keys(quiet).filter(k => k.startsWith("at:") && list.some(x => `at:${x.venue}` === k));
  const mine = all.filter(x => first.includes(x.id)), rest = L => L.filter(x => !first.includes(x.id));
  return (
    <>
      <p className="lede">{t.artSub}</p>
      <div className="chips"><button aria-pressed={!kind} onClick={() => setKind(null)}>{t.everything}</button>{["museum", "gallery", "indie"].map(k => <button key={k} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{t[k]}</button>)}</div>
      {Group({ title: t.wantSee, list: mine })}{Group({ title: t.lastDays, list: rest(s.last) })}{Group({ title: t.onNowC, list: rest(s.on) })}{Group({ title: t.openSoon, list: rest(s.soon) })}{Group({ title: t.longRun, list: rest(s.long) })}
      {!all.length && <p className="hint">{t.noneHere}</p>}
      {hiddenAt.length > 0 && <div className="pills off" aria-label={t.hiddenV}>{hiddenAt.map(k => <button key={k} aria-label={`${t.bringBack}: ${k.slice(3)}`} onClick={() => setPrefs(p => { const h = { ...p.hush }; delete h[k]; return { ...p, hush: h }; })}><bdi>{k.slice(3)}</bdi><Icon n="x" size={13} /></button>)}</div>}
    </>
  );
}
function Pic({ x }) {
  const [bad, setBad] = useState(false);
  return x.image && !bad ? <img src={x.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span className={`nopic k-${x.kind}`} aria-hidden="true"><i dir="auto">{x.title}</i></span>;
}
