import { useCallback, useEffect, useState } from "react";
import { useApp } from "../ctx.js";
import { nameKey } from "../lib/link.js";
import { useVenues } from "./Missing.jsx";

const KEY = "fomo_owner";
export const read = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

/** The owner's private view of what people asked for. Opened once with
 *  #/requests/<key>; the key is then remembered on this device. */
export default function Requests({ code }) {
  const { t, lang } = useApp();
  const venues = useVenues();
  const [key] = useState(() => code || read());
  const [rows, setRows] = useState(null), [err, setErr] = useState(null), [busy, setBusy] = useState(null);

  const call = useCallback(async opts => {
    const r = await fetch("/api/requests", { cache: "no-store", ...opts, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" } }).catch(() => null);
    if (r?.ok) return (await r.json()).requests;
    throw new Error(r?.status === 401 ? "rqLocked" : "rqFail");
  }, [key]);
  const load = useCallback(() => {
    setErr(null);
    return call().then(x => { setRows(x); try { localStorage.setItem(KEY, key); } catch { /* private mode */ } }, e => setErr(e.message));
  }, [call, key]);
  useEffect(() => {
    if (code) history.replaceState(null, "", "#/requests");       // keep the key out of the address bar
    load();
  }, [load]);     // eslint-disable-line

  const mark = async (id, status) => {
    setBusy(id); setErr(null);
    try { setRows(await call({ method: "PATCH", body: JSON.stringify({ id, status }) })); } catch (e) { setErr(e.message); }
    setBusy(null);
  };
  const listed = r => venues.some(v => nameKey(v) === nameKey(r.name));
  const Group = ({ title, status, acts }) => {
    const list = rows.filter(r => r.status === status);
    return list.length > 0 && (
      <section className="panel"><h2>{title} <small>{list.length}</small></h2>
        <ul className="asked wants">{list.map(r => (
          <li key={r.id}>
            <div><b><bdi>{r.name}</bdi></b>
              {r.link && <a href={r.link} target="_blank" rel="noopener noreferrer"><bdi>{r.link.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</bdi></a>}
              <small>{[t.rqAsks(r.asks), new Date(r.created_at).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "short" }), listed(r) && t.listedNow, r.note].filter(Boolean).join(" · ")}</small></div>
            <span className="btns">{acts.map(([s, label, main]) => <button key={s} className={`btn ${main ? "" : "ghost"}`} disabled={busy === r.id} onClick={() => mark(r.id, s)}>{label}</button>)}</span>
          </li>))}</ul>
      </section>);
  };

  return (
    <main className="missing">
      <header className="dayhead"><h1>{t.rqTitle}</h1></header>
      {err && <p className="err" role="alert">{t[err]}</p>}
      {err === "rqFail" && <button className="btn ghost" onClick={load}>{t.retry}</button>}
      {rows && <>
        <p className="hint">{t.rqSub}</p>
        {rows.length === 0 && <div className="empty"><h2>{t.rqNone}</h2></div>}
        <Group title={t.rqOpen} status="open" acts={[["yes", t.rqYes, true], ["no", t.rqNo]]} />
        <Group title={t.rqGo} status="yes" acts={[["open", t.rqBack]]} />
        <Group title={t.listedNow} status="added" acts={[["open", t.rqBack]]} />
        <Group title={t.rqSkipped} status="no" acts={[["open", t.rqBack]]} />
      </>}
    </main>
  );
}
