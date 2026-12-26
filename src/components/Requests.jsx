import { useCallback, useEffect, useState } from "react";
import { useApp } from "../ctx.js";
import { fmt } from "../lib/dates.js";

const KEY = "fomo_owner";
export const read = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

/** The owner's private view of what people asked for. Opened once with
 *  #/requests/<key>; the key is then remembered on this device. */
export default function Requests({ code }) {
  const { findVenue, t, lang } = useApp();
  const [key] = useState(() => code || read());
  const [data, setData] = useState(null), rows = data?.requests, nights = data?.nights || [], [err, setErr] = useState(null), [busy, setBusy] = useState(null);

  const call = useCallback(async opts => {
    const r = await fetch("/api/requests", { cache: "no-store", ...opts, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" } }).catch(() => null);
    if (r?.ok) return r.json();
    throw new Error(r?.status === 401 ? "rqLocked" : "rqFail");
  }, [key]);
  const load = useCallback(() => {
    setErr(null);
    return call().then(x => { setData(x); try { localStorage.setItem(KEY, key); } catch { /* private mode */ } }, e => setErr(e.message));
  }, [call, key]);
  useEffect(() => {
    if (code) history.replaceState(null, "", "#/requests");       // keep the key out of the address bar
    load();
  }, [load]);     // eslint-disable-line

  const mark = async (id, status, what = "id") => {
    setBusy(what + id); setErr(null);
    try { setData(await call({ method: "PATCH", body: JSON.stringify({ [what]: id, status }) })); } catch (e) { setErr(e.message); }
    setBusy(null);
  };
  const listed = r => findVenue(r.name);
  const Group = ({ title, status, acts }) => {
    const list = rows.filter(r => r.status === status);
    return list.length > 0 && (
      <section className="panel"><h2>{title} <small>{list.length}</small></h2>
        <ul className="asked wants">{list.map(r => (
          <li key={r.id}>
            <div><b><bdi>{r.name}</bdi></b>
              {r.link && <a href={r.link} target="_blank" rel="noopener noreferrer"><bdi>{r.link.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</bdi></a>}
              <small>{[t.rqAsks(r.asks), new Date(r.created_at).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "short" }), listed(r) && t.listedNow, r.note].filter(Boolean).join(" · ")}</small></div>
            <span className="btns">{acts.map(([s, label, main]) => <button key={s} className={`btn ${main ? "" : "ghost"}`} disabled={busy === "id" + r.id} onClick={() => mark(r.id, s)}>{label}</button>)}</span>
          </li>))}</ul>
      </section>);
  };

  const Nights = ({ title, status, acts }) => {
    const list = nights.filter(n => n.status === status);
    return list.length > 0 && (
      <section className="panel"><h2>{title} <small>{list.length}</small></h2>
        <ul className="asked wants">{list.map(n => (
          <li key={n.id}>
            <div><b><bdi>{n.title}</bdi></b>
              {n.link && <a href={n.link} target="_blank" rel="noopener noreferrer"><bdi>{n.link.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</bdi></a>}
              <small>{[fmt(n.date, lang, { weekday: "short", day: "numeric", month: "short" }), n.start, n.venue, t.modes[n.kind], n.asks > 1 && t.rqAsks(n.asks)].filter(Boolean).join(" · ")}</small></div>
            <span className="btns">{acts.map(([s, label, main]) => <button key={s} className={`btn ${main ? "" : "ghost"}`} disabled={busy === "night" + n.id} onClick={() => mark(n.id, s, "night")}>{label}</button>)}</span>
          </li>))}</ul>
      </section>);
  };

  return (
    <main className="missing">
      <header className="dayhead"><h1>{t.rqTitle}</h1></header>
      {err && <p className="err" role="alert">{t[err]}</p>}
      {err === "rqFail" && <button className="btn ghost" onClick={load}>{t.retry}</button>}
      {rows && <>
        <Nights title={t.rnOpen} status="open" acts={[["yes", t.rnYes, true], ["no", t.rqNo]]} />
        <Nights title={t.rnLive} status="yes" acts={[["no", t.rnDown]]} />
        <p className="hint">{t.rqSub}</p>
        {rows.length === 0 && nights.length === 0 && <div className="empty"><h2>{t.rqNone}</h2></div>}
        <Group title={t.rqOpen} status="open" acts={[["yes", t.rqYes, true], ["no", t.rqNo]]} />
        <Group title={t.rqGo} status="yes" acts={[["open", t.rqBack]]} />
        <Group title={t.listedNow} status="added" acts={[["open", t.rqBack]]} />
        <Group title={t.rqSkipped} status="no" acts={[["open", t.rqBack]]} />
      </>}
    </main>
  );
}
