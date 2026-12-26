import { useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { cleanLink, nameFromLink, nameKey } from "../lib/link.js";
import { MODES } from "../lib/modes.js";
import Icon from "./Icon.jsx";

/** Venue names that have something listed, for autocomplete. */
export function useVenues() {
  const { events } = useApp();
  return useMemo(() => [...new Set(events.filter(e => !e.mine).map(e => e.venue).filter(Boolean))].sort(), [events]);
}
export const VenueList = ({ venues }) => <datalist id="venues">{venues.map(v => <option key={v} value={v} />)}</datalist>;

/** Ask for a place to be listed, or put a single night on your own wall. */
export default function Missing({ prefill }) {
  const { addCustom, ask, findVenue: find, prefs, setPrefs, setVenue, now, t } = useApp();
  const venues = useVenues();
  const blank = { title: "", venue: "", date: now, start: "21:00", link: "", kind: "music", all: true };
  const [f, setF] = useState({ ...blank, ...prefill });
  const [tab, setTab] = useState(prefill?.tab || "place");
  const [err, setErr] = useState(null), [busy, setBusy] = useState(false);
  const set = k => e => { setErr(null); setF({ ...f, [k]: e.target.value }); };
  const asking = f.title.trim() || nameFromLink(cleanLink(f.link));
  const kinds = MODES.filter(m => m.styles);
  const listed = tab === "place" && nameKey(asking) ? find(asking) : null;

  const submit = async e => {
    e.preventDefault();
    const link = cleanLink(f.link);
    if (link === null) return setErr("badLink");
    if (tab === "event") return addCustom({ ...f, venue: find(f.venue) || f.venue, link });
    if (listed) { setVenue(listed, "fav"); return setF(blank); }
    const name = asking;
    if (!nameKey(name)) return setErr("needOne");
    setBusy(true);
    const bad = await ask({ name, link });
    setBusy(false);
    if (bad) return setErr(bad);
    setF(blank);
  };

  return (
    <main className="missing">
      <header className="dayhead"><h1>{t.missing}</h1></header>
      <div className="seg wideseg" role="group">
        {["place", "event"].map(k => <button key={k} type="button" aria-pressed={tab === k} onClick={() => { setTab(k); setErr(null); }}>{k === "place" ? t.aPlace : t.aNight}</button>)}
      </div>
      <p className="hint">{tab === "place" ? t.placeSub : t.spottedSub}</p>
      <form className="spot" onSubmit={submit}>
        {tab === "place"
          ? <label className="wide">{t.pName}<input value={f.title} onChange={set("title")} dir="auto" list="venues" maxLength={80} /></label>
          : <>
            <label>{t.sTitle}<input required value={f.title} onChange={set("title")} dir="auto" /></label>
            <label>{t.sWhere}<input value={f.venue} onChange={set("venue")} dir="auto" list="venues" /></label>
            <label>{t.sDate}<input type="date" required min={now} value={f.date} onChange={set("date")} /></label>
            <label>{t.sTime}<input type="time" value={f.start} onChange={set("start")} /></label>
            <div className="wide chips" role="group" aria-label={t.sKind}>{kinds.map(m => <button key={m.id} type="button" aria-pressed={f.kind === m.id} onClick={() => setF({ ...f, kind: m.id })}>{t.modes[m.id]}</button>)}</div>
          </>}
        <label className="wide">{tab === "place" ? t.pLink : t.sLink}
          <input inputMode="url" autoCapitalize="none" autoCorrect="off" value={f.link} onChange={set("link")} placeholder={tab === "place" ? "@kulialma / example.com" : "https://"} dir="ltr" /></label>
        {tab === "event" && <label className="wide tick"><input type="checkbox" checked={f.all} onChange={e => setF({ ...f, all: e.target.checked })} /><span>{t.sAll}<small>{t.sAllSub}</small></span></label>}
        {err && <p className="wide err" role="alert">{t[err]}</p>}
        {listed && <p className="wide">{t.already(listed)}</p>}
        <button className="btn" disabled={busy}>{tab === "event" ? t.add : listed ? t.favVenue(listed) : t.ask}</button>
      </form>
      <VenueList venues={venues} />

      {prefs.asked.length > 0 && (
        <section className="panel">
          <h2>{t.askedTitle}</h2>
          <ul className="asked">{prefs.asked.map(a => {
            const v = find(a.name);
            return (
              <li key={a.name}>
                <div><b><bdi>{a.name}</bdi></b>{a.link && <a href={a.link} target="_blank" rel="noreferrer"><bdi>{a.link.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</bdi></a>}</div>
                {v && !prefs.favs.includes(v) ? <button className="btn ghost" onClick={() => setVenue(v, "fav")}>{t.nowListed}</button> : <span>{v ? t.listedNow : t.waiting}</span>}
                <button className="iconbtn" aria-label={`${t.remove}: ${a.name}`} onClick={() => setPrefs(p => ({ ...p, asked: p.asked.filter(x => x !== a) }))}><Icon n="x" size={14} /></button>
              </li>);
          })}</ul>
        </section>
      )}
    </main>
  );
}
