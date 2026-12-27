import { useEffect, useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { STYLES, learned } from "../lib/taste.js";
import { exportTaste } from "../lib/store.js";
import { downloadIcs } from "../lib/calendar.js";
import { nightOf } from "../lib/dates.js";
import { nameKey } from "../lib/link.js";
import { styleName, genreName, STYLE_HINT, topicName } from "../lib/i18n.js";
import { FOLLOWABLE } from "../lib/follow.js";
import { Subjects, useTopic } from "./Follow.jsx";
import { Row } from "./Event.jsx";
import Icon from "./Icon.jsx";
import { MyPolls } from "./Poll.jsx";
import { read as ownerKey } from "./Requests.jsx";
import { useVenues, VenueList } from "./Missing.jsx";

export function StyleTiles({ love, never, onChange, triState }) {
  const { t, lang } = useApp();
  return (
    <div className="tiles">
      {STYLES.map(s => {
        const st = love.includes(s) ? "love" : never.includes(s) ? "never" : "ok";
        const next = st === "love" ? (triState ? "never" : "ok") : st === "never" ? "ok" : "love";
        return (
          <button key={s} className={`tile s-${s} is-${st}`} aria-label={`${styleName(s, lang)}: ${t[st]}`} aria-pressed={st === "love"}
            onClick={() => onChange({
              love: next === "love" ? [...love, s] : love.filter(x => x !== s),
              never: next === "never" ? [...never, s] : never.filter(x => x !== s) })}>
            <b>{styleName(s, lang)}</b><small>{triState ? t[st] : STYLE_HINT[s][lang]}</small>
          </button>
        );
      })}
    </div>
  );
}

function Freshness() {
  const { updated, reload, t } = useApp();
  const [run, setRun] = useState(null), [state, setState] = useState("idle");
  const hours = updated ? Math.floor((Date.now() - Date.parse(updated)) / 36e5) : null;

  useEffect(() => {
    if (state !== "running") return;
    const started = Date.now();
    const id = setInterval(async () => {
      try {
        const r = await (await fetch("/api/refresh", { cache: "no-store" })).json();
        setRun(r);
        if (r.status === "done" || r.status === "error" || Date.now() - started > 30 * 6e4) {
          setState(r.status === "done" ? "done" : "failed");
          if (r.status === "done") reload(true);
        }
      } catch { /* try again on the next tick */ }
    }, 3000);
    return () => clearInterval(id);
  }, [state, reload]);

  const start = async () => {
    setRun(null);
    const r = await fetch("/api/refresh", { method: "POST" }).catch(() => null);
    const d = await r?.json().catch(() => null);
    if (r?.status === 429) return setState("done");
    if (!r?.ok) return setState("failed");
    setRun(d); setState("running");
  };
  return (
    <section className="panel">
      <h2>{t.data}</h2>
      {hours != null && <p>{t.updated(t.hAgo(hours))}</p>}
      {state === "running"
        ? <div className="bar" role="progressbar" aria-valuenow={run?.pct || 0}><i style={{ width: `${Math.max(4, run?.pct || 0)}%` }} /><span>{t.updating}{run?.current_label && <bdi> · {run.current_label}</bdi>}</span></div>
        : <button className="btn ghost" onClick={start}>{t.updateNow}</button>}
      {state === "failed" && <p>{t.updateFail}</p>}{state === "done" && <p>{t.upToDate}</p>}
    </section>
  );
}

export default function Mine() {
  const { around, loadAround, events, prefs, setPrefs, setVenue, follow, model, toast, forget, addMissing, ask, findVenue, unsave, now, t, lang } = useApp();
  useEffect(() => { if (prefs.food.yes.length && !around?.places) loadAround(); }, []);      // eslint-disable-line
  const flip = useTopic();
  const [asking, setAsking] = useState(false);
  const saved = useMemo(() => events.filter(e => prefs.saved[e.id] && nightOf(e) >= now).sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1)), [events, prefs.saved, now]);
  const venues = useVenues();
  const facts = useMemo(() => learned(model).slice(0, 24), [model]);
  const label = f => (f.kind === "style" ? styleName(f.key, lang) : f.kind === "genre" ? genreName(f.key, lang) : f.kind === "price" ? t.over(f.key) : f.key);
  const copy = async () => {
    await navigator.clipboard.writeText(`${location.origin}/#/taste/${exportTaste(prefs)}`);
    toast({ text: t.copied });
  };
  const invite = async () => {
    const url = `${location.origin}/#/new`;
    try {
      if (navigator.share) await navigator.share({ title: "FOMO", text: t.inviteText, url });
      else { await navigator.clipboard.writeText(`${t.inviteText}\n${url}`); toast({ text: t.copied }); }
    } catch { /* share menu closed */ }
  };
  const Pills = ({ list, off, drop = v => setVenue(v, null) }) => (
    <div className={`pills ${off ? "off" : ""}`}>{list.map(v =>
      <button key={v} onClick={() => drop(v)} aria-label={`${t.remove}: ${v}`}><bdi>{v}</bdi><Icon n="x" size={13} /></button>)}</div>);

  return (
    <main className="mine">
      <header className="dayhead"><h1>{t.savedTitle}</h1></header>
      {saved.length ? (
        <><ul className="rows">{saved.map(e => <Row key={e.id} ev={e} withDate note={prefs.got?.[e.id] && t.gotOn} word={t.remove} onAway={() => unsave(e)} />)}</ul>
          <button className="btn ghost" onClick={() => downloadIcs(saved)}><Icon n="cal" />{t.exportAll}</button></>
      ) : <div className="empty"><h2>{t.savedNone}</h2><p>{t.savedNoneSub}</p></div>}
      <MyPolls />
      <button className="addmore" onClick={() => addMissing()}><b>{t.missing}</b><span>{t.missingSub}</span></button>
      {ownerKey() && <a className="btn ghost" href="#/requests">{t.rqTitle}</a>}
      <a className="addmore" href="#/been"><b>{t.been}</b><span>{t.beenLink}</span></a>
      <VenueList venues={venues} />

      <header className="dayhead second"><h1>{t.taste}</h1><p><span>{t.styleHelp}</span></p></header>
      <StyleTiles love={prefs.love} never={prefs.never} triState onChange={x => setPrefs(p => ({ ...p, ...x }))} />

      <div className="cols">
        <section className="panel">
          <h2>{t.venues}</h2>
          <Pills list={prefs.favs} />
          <form onSubmit={async e => { e.preventDefault(); const i = e.target.elements.v, q = i.value.trim(), v = findVenue(q); if (v) { setVenue(v, "fav"); i.value = ""; } else if (nameKey(q)) { const bad = await ask({ name: q.slice(0, 80) }); if (bad) toast({ text: t[bad] }); else i.value = ""; } }}>
            <input name="v" list="venues" placeholder={t.addVenue} aria-label={t.addVenue} />
            <button className="btn ghost">{t.add}</button>
          </form>
          {prefs.hidden.length > 0 && <><h3>{t.hiddenV}</h3><Pills list={prefs.hidden} off /></>}
          <h3>{t.peopleIFollow}</h3>
          {prefs.people.length ? <Pills list={prefs.people} drop={v => follow(v, false)} /> : <p>{t.peopleNone}</p>}
          {prefs.food.yes.length > 0 && <><h3>{t.placesI}</h3><div className="pills">{prefs.food.yes.map(id => { const n = around?.places?.find(p => p.id === id)?.name || id.slice(2);
            return <button key={id} onClick={() => setPrefs(p => ({ ...p, food: { ...p.food, yes: p.food.yes.filter(x => x !== id) } }))} aria-label={`${t.remove}: ${n}`}><bdi>{n}</bdi><Icon n="x" size={13} /></button>; })}</div></>}
          <h3>{t.subjI}</h3><p>{t.subjSub}</p><Subjects />
          <h3>{t.kindsI}</h3><p>{t.kindsSub}</p>
          <div className="chips kinds">{FOLLOWABLE.map(id => <button key={id} aria-pressed={!!prefs.topics?.[id]} onClick={() => flip(id)}>{topicName(id, lang)}</button>)}</div>
          <h3>{t.perDay}</h3>
          <div className="seg" role="group">{[5, 8, 10, 15].map(n => <button key={n} aria-pressed={prefs.cap === n} onClick={() => setPrefs(p => ({ ...p, cap: n }))}>{n}</button>)}</div>
        </section>
        <section className="panel">
          <h2>{t.learned}</h2>
          {facts.length === 0 && <p>{t.learnedNone}</p>}
          <ul className="facts">{facts.map(f => (
            <li key={f.kind + f.key} className={f.v > 0 ? "up" : "down"}>
              <span>{f.v > 0 ? t.likes : t.dislikes}</span><b><bdi>{label(f)}</bdi></b>
              <button className="iconbtn" aria-label={`${t.forget}: ${label(f)}`} title={t.forget} onClick={() => forget(f)}><Icon n="x" size={14} /></button>
            </li>))}</ul>
        </section>
        <section className="panel">
          <h2>{t.move}</h2><p>{t.moveSub}</p><button className="btn ghost" onClick={copy}>{t.copyLink}</button>
          {asking
            ? <div className="ask"><p>{t.resetQ}</p><button className="btn" onClick={() => { setPrefs(p => ({ ...p, signals: {} })); setAsking(false); }}>{t.yes}</button><button className="btn ghost" onClick={() => setAsking(false)}>{t.no}</button></div>
            : facts.length > 0 && <button className="quietbtn" onClick={() => setAsking(true)}>{t.reset}</button>}
        </section>
        <section className="panel"><h2>{t.invite}</h2><p>{t.inviteSub}</p><button className="btn ghost" onClick={invite}><Icon n="share" />{t.inviteGo}</button></section>
        <Freshness />
      </div>
      <p className="fine"><bdi>FOMO {__VERSION__}</bdi></p>
    </main>
  );
}
