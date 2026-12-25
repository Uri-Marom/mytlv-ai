import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { nightOf } from "../lib/dates.js";
import { styleName } from "../lib/i18n.js";
import { Row } from "./Event.jsx";
import Icon from "./Icon.jsx";

export default function Search({ onClose }) {
  const { events, addMissing, now, t } = useApp();
  const [q, setQ] = useState("");
  const input = useRef(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const k = e => e.key === "Escape" && !document.querySelector("dialog[open]") && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  const index = useMemo(() => events.filter(e => nightOf(e) >= now).map(e => [e,
    [e.title, e.venue, e.hood, e.artist?.name, e.artist?.genre, ...e.tags, styleName(e.style, "en"), styleName(e.style, "he"), e.description]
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
        ? <><p className="count">{t.results(hits.length)}</p><ul className="rows">{hits.slice(0, 80).map(e => <Row key={e.id} ev={e} withDate />)}</ul></>
        : <div className="empty"><h2>{t.searchNone(q)}</h2><button className="btn" onClick={() => addMissing({ title: q.trim() })}>{t.askFor(q.trim())}</button></div>)}
    </main>
  );
}
