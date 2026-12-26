import { useState } from "react";
import { useApp } from "../ctx.js";
import { fmt } from "../lib/dates.js";
import { tabitLink, tableNights, tableTimes } from "../lib/table.js";

const near = (list, want) => list.reduce((a, b) => (Math.abs(parseInt(b) * 60 + +b.slice(3) - want) < Math.abs(parseInt(a) * 60 + +a.slice(3) - want) ? b : a), list[0]);

/** Pick a night, a time and how many; Tabit opens on that table. Others: a link to their booking page. */
export default function Table({ p, day }) {
  const { prefs, setPrefs, t, lang } = useApp();
  const nights = p.tabit ? tableNights(p) : [];
  const [night, setNight] = useState(nights.includes(day) ? day : nights[0]), [time, setTime] = useState(null), seats = prefs.seats || 2;
  if (!p.tabit || !night) { const url = p.book || (p.tabit && `https://tabitisrael.co.il/online-reservations/create-reservation?step=search&orgId=${p.tabit}`); return url ? <div className="btns"><a className="btn" href={url} target="_blank" rel="noopener noreferrer">{t.bookT}</a></div> : null; }
  const times = tableTimes(p, night), at = times.includes(time) ? time : near(times, 1200);
  const put = n => setPrefs(x => ({ ...x, seats: Math.min(12, Math.max(1, n)) }));
  return (
    <section className="tableform">
      <h3>{t.bookT}</h3>
      <div className="fields">
        <label><span>{t.tbDay}</span><select value={night} onChange={e => setNight(e.target.value)}>{nights.map(d => <option key={d} value={d}>{fmt(d, lang, { weekday: "short", day: "numeric", month: "short" })}</option>)}</select></label>
        <label><span>{t.tbTime}</span><select value={at} onChange={e => setTime(e.target.value)}>{times.map(x => <option key={x}>{x}</option>)}</select></label>
        <div className="seats" role="group" aria-label={t.tbSeats}><span>{t.tbSeats}</span><div><button onClick={() => put(seats - 1)} disabled={seats <= 1} aria-label={t.tbLess}>−</button><b aria-live="polite">{seats}</b><button onClick={() => put(seats + 1)} disabled={seats >= 12} aria-label={t.tbMore}>+</button></div></div>
      </div>
      <a className="btn" href={tabitLink(p.tabit, night, at, seats)} target="_blank" rel="noopener noreferrer">{t.tbGo}</a>
      <p className="fine">{t.tbNote}</p>
    </section>);
}
