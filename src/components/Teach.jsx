import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { deck, genreFamily } from "../lib/taste.js";
import { nightOf, diffDays, fmt } from "../lib/dates.js";
import { styleName, genreName } from "../lib/i18n.js";
import { stop } from "../lib/player.js";
import { Art, Listen } from "./Event.jsx";
import Icon from "./Icon.jsx";

const REST = { x: 0, y: 0, on: false };

export default function Teach({ go }) {
  const { events, model, prefs, note, now, t, lang } = useApp();
  const [round, setRound] = useState(0);
  const [i, setI] = useState(0);
  // Dealt once per round, not re-dealt on every swipe.
  const cards = useMemo(() => deck(events.filter(e => nightOf(e) >= now && diffDays(e.date, now) <= 60), model, prefs.signals, 15, now + round),
    [round]);          // eslint-disable-line
  const [drag, setDrag] = useState(REST);
  const [fly, setFly] = useState(null);
  const from = useRef(null);
  const ev = cards[i], after = cards[i + 1];

  const answer = useCallback(v => {
    if (!ev || fly != null) return;
    stop();
    setFly(v);
    setTimeout(() => {
      if (v) note(ev, v > 0 ? "like" : "nope");
      setI(n => n + 1); setFly(null); setDrag(REST);
    }, 220);
  }, [ev, fly, note]);

  useEffect(() => {
    const k = e => {
      if (e.target.closest?.("input") || document.querySelector("dialog[open]")) return;
      if (e.key === "ArrowRight") answer(1);
      if (e.key === "ArrowLeft") answer(-1);
      if (e.key === "ArrowDown") { e.preventDefault(); answer(0); }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [answer]);
  useEffect(() => stop, []);

  const count = Object.keys(prefs.signals).length;
  const level = count < 5 ? 0 : count < 20 ? 1 : count < 60 ? 2 : 3;
  const x = fly == null ? drag.x : fly * 700;
  const style = { transform: `translate(${x}px, ${fly === 0 ? 400 : drag.y * 0.3}px) rotate(${x / 26}deg)`,
                  transition: drag.on ? "none" : "transform .22s ease-out, opacity .22s", opacity: fly === 0 ? 0 : 1 };
  const genre = genreFamily(ev?.artist?.genre);

  return (
    <main className="teach">
      <header className="dayhead"><h1>{t.teachTitle}</h1><p><span>{t.teachSub}</span></p></header>
      {!ev ? (
        <div className="empty"><h2>{t.deckDone}</h2><p>{t.deckDoneSub}</p>
          <div className="btns"><button className="btn" onClick={() => go("days")}>{t.seePicks}</button>
            <button className="btn ghost" onClick={() => { setRound(r => r + 1); setI(0); }}>{t.again}</button></div></div>
      ) : (
        <>
          <div className="deck" dir="ltr">
            {after && <div className={`card under s-${after.style}`} key={after.id}><Art ev={after} big /></div>}
            <div className={`card s-${ev.style}`} key={`top-${ev.id}`} style={style}
              onPointerDown={e => { if (e.target.closest("button,a")) return; from.current = [e.clientX, e.clientY]; e.currentTarget.setPointerCapture(e.pointerId); }}
              onPointerMove={e => from.current && setDrag({ x: e.clientX - from.current[0], y: e.clientY - from.current[1], on: true })}
              onPointerUp={() => { if (!from.current) return; from.current = null; Math.abs(drag.x) > 90 ? answer(Math.sign(drag.x)) : setDrag(REST); }}
              onPointerCancel={() => { from.current = null; setDrag(REST); }}>
              <Art ev={ev} big />
              <div className="stamp yes" style={{ opacity: Math.max(0, Math.min(1, x / 90)) }}>{t.into}</div>
              <div className="stamp no" style={{ opacity: Math.max(0, Math.min(1, -x / 90)) }}>{t.notInto}</div>
              <div className="cardcap" dir={lang === "he" ? "rtl" : "ltr"}>
                <p className="when"><b>{styleName(ev.style, lang)}{genre && genre !== ev.style && ` / ${genreName(genre, lang)}`}</b>
                  <span>{fmt(nightOf(ev), lang, { weekday: "short", day: "numeric", month: "short" })}</span></p>
                <h2 dir="auto">{ev.title}</h2>
                <p className="where"><bdi>{ev.venue || ev.hood}</bdi></p>
                <Listen ev={ev} label />
              </div>
            </div>
          </div>
          <div className="swipebtns" dir="ltr">
            <button className="round no" onClick={() => answer(-1)} aria-label={t.notInto} title={t.notInto}><Icon n="x" size={30} /></button>
            <button className="quietbtn" onClick={() => answer(0)}>{t.skip}</button>
            <button className="round yes" onClick={() => answer(1)} aria-label={t.into} title={t.into}><Icon n="heart" size={30} /></button>
          </div>
        </>
      )}
      <p className="level"><b>{t.sharp[level]}</b> {t.signals(count)}</p>
    </main>
  );
}
