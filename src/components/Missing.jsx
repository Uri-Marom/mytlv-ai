import { useMemo, useState } from "react";
import { useApp } from "../ctx.js";
import { cleanLink, nameFromLink, nameKey } from "../lib/link.js";
import Icon from "./Icon.jsx";

/** Venue names that have something listed, for autocomplete. */
export function useVenues() {
  const { events } = useApp();
  return useMemo(() => [...new Set(events.filter(e => !e.mine).map(e => e.venue).filter(Boolean))].sort(), [events]);
}
export const VenueList = ({ venues }) => <datalist id="venues">{venues.map(v => <option key={v} value={v} />)}</datalist>;

/** Ask for a place to be listed, or put a single night on your own wall. */
export default function Missing({ prefill }) {
  const { addCustom, prefs, setPrefs, setVenue, toast, now, t } = useApp();
  const venues = useVenues();
  const blank = { title: "", venue: "", date: now, start: "21:00", link: "" };
  const [f, setF] = useState({ ...blank, ...prefill });
  const [tab, setTab] = useState(prefill?.tab || "place");
  const [err, setErr] = useState(null), [busy, setBusy] = useState(false);
  const set = k => e => { setErr(null); setF({ ...f, [k]: e.target.value }); };
  const find = name => venues.find(v => nameKey(v) === nameKey(name));
  const asking = f.title.trim() || nameFromLink(cleanLink(f.link));
  const listed = tab === "place" && nameKey(asking) ? find(asking) : null;

  const submit = async e => {
    e.preventDefault();
    const link = cleanLink(f.link);
    if (link === null) return setErr("badLink");
    if (tab === "event") return addCustom({ ...f, link });
    if (listed) { setVenue(listed, "fav"); return setF(blank); }
    const name = asking;
    if (!nameKey(name)) return setErr("needOne");
    setBusy(true);
    const r = await fetch("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, link }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return setErr(r?.status === 429 ? "askMany" : "askFail");
    setPrefs(p => ({ ...p, asked: [{ name, link, t: Date.now() }, ...p.asked.filter(a => nameKey(a.name) !== nameKey(name))] }));
    setF(blank);
    toast({ text: t.askedFor(name) });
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
          </>}
        <label className="wide">{tab === "place" ? t.pLink : t.sLink}
          <input inputMode="url" autoCapitalize="none" autoCorrect="off" value={f.link} onChange={set("link")} placeholder={tab === "place" ? "@kulialma / example.com" : "https://"} dir="ltr" /></label>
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
