import { useEffect, useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { away, clock, comingMoves, comingNights, happyAt, matches, openAt, rankPlaces, similar, sortShows } from "../lib/around.js";
import { cityNow, fmt } from "../lib/dates.js";
import { dealText, foodName, hoodName, kindName } from "../lib/i18n.js";
import { nameKey } from "../lib/link.js";
import { walkMins } from "../lib/near.js";
import Icon from "./Icon.jsx";

const D = { weekday: "short", day: "numeric", month: "short" }, KINDS = ["wine", "cocktail", "bar", "beer", "eat", "cafe"];
const dayName = (i, lang) => fmt(`2026-12-${20 + i}`, lang, { weekday: "short" });      // 20 Dec 2026 was a Sunday
const daysText = (days, lang) => { const s = [...days].sort(), run = s.length > 2 && s.at(-1) - s[0] === s.length - 1; return run ? `${dayName(s[0], lang)}–${dayName(s.at(-1), lang)}` : s.map(i => dayName(i, lang)).join(", "); };

export default function City({ arg }) {
  const { around, loadAround, t } = useApp();
  const art = arg === "art";
  return (
    <main className="cityview">
      <header className="dayhead"><h1>{t.cityT}</h1></header>
      <div className="seg when" role="group" aria-label={t.cityT}>{[["food", t.eat], ["art", t.art]].map(([k, l]) => (
        <button key={k} aria-pressed={art === (k === "art")} onClick={() => history.replaceState(null, "", `#/city/${k}`) || dispatchEvent(new HashChangeEvent("hashchange"))}>{l}</button>))}</div>
      {!around ? <p className="hint" role="status">{t.cityWait}</p>
        : around.bad ? <div className="empty"><p>{t.cityFail}</p><button className="btn ghost" onClick={loadAround}>{t.retry}</button></div>
        : art ? <Shows list={around.shows} /> : <Food data={around} focus={arg?.startsWith("p-") ? decodeURIComponent(arg) : null} />}
    </main>
  );
}

function Food({ data, focus }) {
  const { prefs, setPrefs, events, open, toast, now, t, lang } = useApp();
  const [shown, setShown] = useState(focus), [me, setMe] = useState(null), [geo, setGeo] = useState("off");
  const [kind, setKind] = useState(null), [openOnly, setOpenOnly] = useState(false), [q, setQ] = useState(""), [n, setN] = useState(20), [allMoves, setAllMoves] = useState(false);
  const { places, groups } = data, food = prefs.food || { yes: [], no: [] };
  const c = useMemo(() => clock(), [now, data]);     // eslint-disable-line
  const by = useMemo(() => new Map(places.map(p => [nameKey(p.name.replace(/\(.*\)/, "")), p])), [places]);
  // A ♥ must not move anything under the finger: the order follows the taste they came in with, until they ask.
  const [settled, setSettled] = useState(food);
  const fresh = JSON.stringify(settled) !== JSON.stringify(food);
  const ranks = useMemo(() => rankPlaces(places, settled), [places, settled]);
  const score = p => ranks.get(p.id).score - (me ? Math.min(6, (away(p, me) ?? 5000) / 500) : 0);
  const best = L => L.filter(p => !food.no.includes(p.id)).map(p => [p, score(p)]).filter(x => x[1] > -50).sort((a, b) => b[1] - a[1]).map(x => x[0]);

  // Jump to a place from a chip, the search or a link.
  const show = id => { setShown(id); setTimeout(() => document.getElementById("focus")?.scrollIntoView({ block: "start", behavior: "smooth" }), 60); };
  useEffect(() => { if (focus) show(focus); }, [focus]);
  const locate = () => { setGeo("asking"); navigator.geolocation?.getCurrentPosition(p => { setMe([p.coords.latitude, p.coords.longitude]); setGeo("on"); }, () => setGeo("denied"), { timeout: 9000, maximumAge: 3e5 }); };
  const vote = (p, key) => {
    const was = food[key].includes(p.id), other = key === "yes" ? "no" : "yes", before = prefs.food;
    setPrefs(x => ({ ...x, food: { ...food, [other]: food[other].filter(i => i !== p.id), [key]: was ? food[key].filter(i => i !== p.id) : [...food[key], p.id] } }));
    if (key === "no" && !was) toast({ text: t.noted, actions: [{ label: t.undo, run: () => setPrefs(x => ({ ...x, food: before })) }] });
  };

  const happy = places.map(p => [p, happyAt(p, c)]).filter(x => x[1] && x[1].st !== "over");
  const on = best(happy.filter(x => x[1].st === "on").map(x => x[0])), later = best(happy.filter(x => x[1].st === "later").map(x => x[0]));
  const nights = comingNights(data.nights, now), moves = comingMoves(data.moves, now), few = moves.filter((m, i) => m.type !== "opening" || i < 6).slice(0, 8);
  const picks = best(places.filter(p => !settled.yes.includes(p.id))).slice(0, 8), mine = places.filter(p => settled.yes.includes(p.id));
  const list = best(places).filter(p => (!kind || p.kind === kind) && (!openOnly || openAt(p, c)) && matches(p, q));
  const focused = places.find(p => p.id === shown);

  const Place = ({ p, why, as }) => {
    const h = happyAt(p, c), d = away(p, me), like = why && ranks.get(p.id).like, sameWho = like && like.group && like.group === p.group;
    const facts = [kindName(p.kind, lang), foodName(p.cuisine, lang), hoodName(p.hood, lang), d != null && t.walk?.(walkMins(d)), "₪".repeat(p.price || 0)].filter(Boolean);
    return (
      <li className="row place" id={as} key={p.id}>
        <button className="rowhit" aria-expanded={shown === p.id && !!as} onClick={() => (as ? setShown(null) : show(p.id))}>
          <span className="what"><strong dir="auto">{p.name}</strong><small>{facts.join(" · ")}</small>
            {like ? <small className="reason">{(sameWho ? t.byOf : t.likeOf)(like.name)}</small> : null}
            {h && h.st !== "over" && <small className={`deal ${h.st}`}><bdi>{dealText(p.happy.deal, lang)}</bdi> · {h.st === "on" ? t.till(h.to) : `${h.from}–${h.to}`}</small>}</span></button>
        <button className={`iconbtn heart ${food.yes.includes(p.id) ? "on" : ""}`} aria-pressed={food.yes.includes(p.id)} aria-label={`${t.yes2}: ${p.name}`} title={t.yes2} onClick={() => vote(p, "yes")}><Icon n="heart" fill={food.yes.includes(p.id)} /></button>
      </li>);
  };
  const Chips = ({ list: L }) => <div className="datechips">{L.map(x => (typeof x === "string" ? <span key={x}>{x}</span> : <button key={x.id} onClick={() => show(x.id)}><bdi>{x.name}</bdi></button>))}</div>;
  const Full = ({ p }) => {
    const g = groups.find(x => x.id === p.group), hours = p.hours?.[c.dow];
    const others = g ? g.places.filter(x => nameKey(x.replace(/\(.*\)/, "")) !== nameKey(p.name.replace(/\(.*\)/, ""))).map(x => by.get(nameKey(x.replace(/\(.*\)/, ""))) || x) : [];
    return (
      <section className="placecard" id="focus" aria-label={p.name}>
        <header><h2 dir="auto">{p.name}</h2><button className="iconbtn" onClick={() => setShown(null)} aria-label={t.close}><Icon n="x" /></button></header>
        <p>{[kindName(p.kind, lang), foodName(p.cuisine, lang), p.chef, p.per && t.perHead(p.per)].filter(Boolean).join(" · ")}</p>
        <p><bdi>{p.addr}</bdi>{p.hood && ` · ${hoodName(p.hood, lang)}`}</p>
        <p>{t.today2}: {hours ? <bdi>{hours[0]}–{hours[1]}</bdi> : t.shut}{p.rating && <> · ★ {p.rating}</>}</p>
        {p.happy && <p className="deal on"><b>{t.happy}</b> <bdi>{dealText(p.happy.deal, lang)}</bdi> · <bdi>{p.happy.at.map(x => x.join("–")).join(", ")}</bdi> · {daysText(p.happy.days, lang)}</p>}
        <div className="btns">
          <button className="btn" aria-pressed={food.yes.includes(p.id)} onClick={() => vote(p, "yes")}><Icon n="heart" fill={food.yes.includes(p.id)} size={18} />{t.yes2}</button>
          <button className="btn ghost" aria-pressed={food.no.includes(p.id)} onClick={() => vote(p, "no")}>{t.no2}</button>
          <a className="btn ghost" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name} ${p.addr || ""} תל אביב`)}`} target="_blank" rel="noopener noreferrer"><Icon n="pin" size={18} />{t.route}</a>
          {p.ig && <a className="btn ghost" href={p.ig} target="_blank" rel="noopener noreferrer">Instagram</a>}
          <a className="btn ghost" href={p.url} target="_blank" rel="noopener noreferrer">{t.detailsC}</a>
        </div>
        {others.length > 0 && <><h3><a href={g.src} target="_blank" rel="noopener noreferrer">{t.sameWho(lang === "he" ? g.he : g.en)}</a></h3>{Chips({ list: others })}</>}
        <h3>{t.sameVibe}</h3>{Chips({ list: similar(p, places) })}
      </section>);
  };

  const happyHour = (
      <section className="rest"><h2>{on.length ? t.hhNow : t.hhLater}</h2>
        {on.length || later.length ? <ul className="rows">{(on.length ? on : later).slice(0, 8).map(p => Place({ p }))}</ul> : <p>{t.hhNone}</p>}</section>);

  return (
    <>
      <p className="lede">{t.eatSub}</p>
      {navigator.geolocation && <button className="toggle near" aria-pressed={geo === "on"} disabled={geo === "asking"} onClick={locate}><Icon n="pin" size={18} />{geo === "asking" ? t.finding : t.nearMe}</button>}
      {focused && Full({ p: focused })}

      {on.length > 0 && happyHour}
      {moves.length > 0 && <section className="rest"><h2>{t.moves}</h2><p>{t.movesSub}</p>
        <ul className="rows notes">{(allMoves ? moves : few).map(m => (
          <li key={m.id} className={`row note ${m.type}`}><a className="rowhit" href={m.src} target="_blank" rel="noopener noreferrer">
            <span className="kind">{t[m.type]}</span>
            <span className="what"><strong dir="auto">{m.title || m.place}</strong>{(m.he || m.what) && <small>{m[lang] || m.what}</small>}
              <small>{m.type === "closing" ? `${m.exact ? t.lastDay : t.endOf} ${fmt(m.date, lang, D)}` : m.type === "opening" ? fmt(m.date, lang, { day: "numeric", month: "short" }) : ""}{m.via && ` · ${t.via(m.via)}`}</small></span></a></li>))}</ul>
        {!allMoves && moves.length > few.length && <button className="quietbtn" onClick={() => setAllMoves(true)}>{t.moreC}</button>}</section>}

      {nights.length > 0 && <section className="rest"><h2>{t.specials}</h2><p>{t.specialsSub}</p>
        <ul className="rows notes">{nights.map(x => {
          const ev = x.event && events.find(e => e.id === x.event), body = <><span className="kind">{x.days ? daysText(x.days, lang) : fmt(x.on, lang, { day: "numeric", month: "short" })}</span>
            <span className="what"><strong dir="auto">{x[lang] || x.title}</strong><small><bdi>{x.place}</bdi> · {t[x.type]}{x.start && <> · <bdi>{x.start}{x.end && `–${x.end}`}</bdi></>}{!x.days && ` · ${fmt(x.on, lang, { weekday: "short" })}`}</small></span></>;
          return <li key={x.id} className="row note">{ev ? <button className="rowhit" onClick={() => open(ev)}>{body}</button> : <a className="rowhit" href={x.src} target="_blank" rel="noopener noreferrer">{body}</a>}</li>; })}</ul></section>}

      {!on.length && happyHour}

      <section className="rest"><h2>{mine.length ? t.forYouC : t.start}</h2><ul className="rows">{picks.map(p => Place({ p, why: true }))}</ul>
        {fresh && <button className="btn ghost" onClick={() => setSettled(food)}>{t.resort}</button>}</section>

      <section className="rest"><h2>{t.allC}</h2>
        <div className="searchbar"><Icon n="search" /><input value={q} onChange={e => { setQ(e.target.value); setN(20); }} placeholder={t.findPlace} aria-label={t.findPlace} dir="auto" enterKeyHint="search" /></div>
        <div className="chips"><button aria-pressed={openOnly} onClick={() => setOpenOnly(x => !x)}>{t.openNow}</button>{KINDS.map(k => <button key={k} aria-pressed={kind === k} onClick={() => { setKind(kind === k ? null : k); setN(20); }}>{kindName(k, lang)}</button>)}</div>
        <p className="count">{t.allN(list.length)}</p>
        {list.length ? <ul className="rows">{list.slice(0, n).map(p => Place({ p }))}</ul> : <p>{t.noneHere}</p>}
        {list.length > n && <button className="btn ghost" onClick={() => setN(n + 30)}>{t.moreC}</button>}</section>
      <p className="credit">{t.credit} <a href="https://www.happytlv.com/" target="_blank" rel="noopener noreferrer">HappyTLV</a> · {t.openings} <a href="https://delivapp.com/il/he/local" target="_blank" rel="noopener noreferrer">DelivApp Local</a></p>
    </>
  );
}

function Shows({ list }) {
  const { prefs, setPrefs, t, lang } = useApp(), now = cityNow().date;      // museums go by the calendar, not by the night
  const [kind, setKind] = useState(null), see = prefs.see || [];
  const [first] = useState(see);           // same here: a ♥ marks, it does not move
  const s = useMemo(() => sortShows(list.filter(x => !kind || x.kind === kind), now), [list, kind, now]);
  const all = [...s.last, ...s.on, ...s.soon, ...s.long];
  const keep = id => setPrefs(p => ({ ...p, see: (p.see || []).includes(id) ? p.see.filter(x => x !== id) : [...(p.see || []), id] }));
  const M = { day: "numeric", month: "short" }, when = x => { const y = x.to && x.to.slice(0, 4) !== now.slice(0, 4) && x.to.slice(0, 4) - now.slice(0, 4) > 0 && x.left > 200 ? { ...M, year: "numeric" } : M;
    return x.from > now ? t.from(fmt(x.from, lang, M)) : x.left != null && x.left <= 14 ? `${t.daysLeft(x.left)} · ${t.until(fmt(x.to, lang, M))}` : x.to ? t.until(fmt(x.to, lang, y)) : ""; };
  const Group = ({ title, list: L }) => L.length > 0 && <section className="rest" key={title}><h2>{title}</h2><ul className="shows">{L.map(x => (
    <li key={x.id}><a href={x.url} target="_blank" rel="noopener noreferrer">
      <Pic x={x} /><span className="what"><b className={x.left != null && x.left <= 14 && !(x.from > now) ? "hl" : ""}>{when(x)}</b><strong dir="auto">{x.title}</strong>{x.artist && <small dir="auto">{x.artist}</small>}<small><bdi>{x.venue}</bdi></small></span></a>
      <button className={`iconbtn heart ${see.includes(x.id) ? "on" : ""}`} aria-pressed={see.includes(x.id)} aria-label={`${t.wantSee}: ${x.title}`} title={t.wantSee} onClick={() => keep(x.id)}><Icon n="heart" fill={see.includes(x.id)} /></button></li>))}</ul></section>;
  const mine = all.filter(x => first.includes(x.id)), rest = L => L.filter(x => !first.includes(x.id));
  return (
    <>
      <p className="lede">{t.artSub}</p>
      <div className="chips"><button aria-pressed={!kind} onClick={() => setKind(null)}>{t.everything}</button>{["museum", "gallery", "indie"].map(k => <button key={k} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{t[k]}</button>)}</div>
      {Group({ title: t.wantSee, list: mine })}{Group({ title: t.lastDays, list: rest(s.last) })}{Group({ title: t.onNowC, list: rest(s.on) })}{Group({ title: t.openSoon, list: rest(s.soon) })}{Group({ title: t.longRun, list: rest(s.long) })}
      {!all.length && <p className="hint">{t.noneHere}</p>}
    </>
  );
}
function Pic({ x }) {
  const [bad, setBad] = useState(false);
  return x.image && !bad ? <img src={x.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span className={`nopic k-${x.kind}`} aria-hidden="true"><i dir="auto">{x.title}</i></span>;
}
