import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { nightOf } from "../lib/dates.js";
import { nameKey } from "../lib/link.js";
import { styleName } from "../lib/i18n.js";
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

export default function Search({ onClose }) {
  const { events, now, t } = useApp();
  const [q, setQ] = useState("");
  const input = useRef(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const k = e => e.key === "Escape" && !document.querySelector("dialog[open]") && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  const index = useMemo(() => events.filter(e => nightOf(e) >= now).map(e => [e,
    [e.title, e.venue, e.aka, e.also, e.hood, e.artist?.name, e.artist?.genre, ...e.tags, styleName(e.style, "en"), styleName(e.style, "he"), e.description]
      .join(" ").toLowerCase()]), [events, now]);
  const terms = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const hits = terms.length ? index.filter(([, s]) => terms.every(w => s.includes(w))).map(x => x[0]) : [];
  return (
    <main className="search">
      <div className="searchbar">
        <Icon n="search" /><input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder={t.search} aria-label={t.search} dir="auto" enterKeyHint="search" />
        <button className="iconbtn" onClick={onClose} aria-label={t.close}><Icon n="x" /></button>
      </div>
      {terms.length > 0 && (hits.length
        ? <><p className="count">{t.results(hits.length)}</p><ul className="rows">{hits.slice(0, 80).map(e => <Row key={e.id} ev={e} withDate />)}</ul><Ask name={q.trim().slice(0, 80)} quiet /></>
        : <div className="empty"><h2>{t.searchNone(q)}</h2><Ask name={q.trim().slice(0, 80)} /></div>)}
    </main>
  );
}
