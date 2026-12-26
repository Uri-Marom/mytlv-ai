import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { deck, genreFamily } from "../lib/taste.js";
import { nightOf, diffDays, fmt } from "../lib/dates.js";
import { styleName, genreName } from "../lib/i18n.js";
import { stop } from "../lib/player.js";
import { Art, Listen } from "./Event.jsx";
import Icon from "./Icon.jsx";
import Why from "./Why.jsx";

const REST = { x: 0, y: 0, on: false };

// answer(v): 1 yes, -1 no, 0 skip, 2 super like (up), -2 super dislike (down).
const UP = 2, DOWN = -2;
const DECK = 15, HAND = 5;

export default function Swipe({ go, verdict }) {
  const { events, nights, picksFor, model, prefs, note, act, open, now, t, lang } = useApp();
  const [round, setRound] = useState(0);
  const [i, setI] = useState(0);
  // Dealt five at a time, so each hand already uses what the last one taught.
  const hand = Math.min(Math.floor(i / HAND), DECK / HAND - 1);
  const dealt = useRef({ round: -1, hands: 0, cards: [] });
  const cards = useMemo(() => {
    const d = dealt.current;
    if (d.round !== round) Object.assign(d, { round, hands: 0, cards: [] });
    // One hand ahead of the card on top, because the next card peeks out.
    while (d.hands < Math.min(DECK / HAND, i % HAND === HAND - 1 ? hand + 2 : hand + 1)) {
      const pool = events.filter(e => nightOf(e) >= now && diffDays(e.date, now) <= 60);
      d.cards = [...d.cards, ...deck(pool, model, prefs.signals, HAND, now + round, d.cards)];
      d.hands++;
    }
    return d.cards;
  }, [round, i]);      // eslint-disable-line
  const [drag, setDrag] = useState(REST);
  const [fly, setFly] = useState(null);
  const [last, setLast] = useState(null);         // the card just answered, to ask why
  const from = useRef(null), moved = useRef(false);
  const ev = cards[i], after = cards[i + 1];
  const week = useMemo(() => (ev ? 0 : Object.keys(nights).filter(d => d >= now && diffDays(d, now) < 7).reduce((n, d) => n + picksFor(d).length, 0)),
    [ev, nights, picksFor, now]);

  const answer = useCallback(v => {
    if (!ev || fly != null) return;
    stop();
    setFly(v);
    setTimeout(() => {
      if (v === UP) act(ev, "super");
      else if (v === DOWN) act(ev, "never");
      else if (v) note(ev, v > 0 ? "like" : "nope");
      setLast(v ? ev.id : null); setI(n => n + 1); setFly(null); setDrag(REST);
    }, 220);
  }, [ev, fly, note, act]);

  useEffect(() => {
    const k = e => {
      if (e.target.closest?.("input") || document.querySelector("dialog[open]")) return;
      if (e.key === "ArrowRight") answer(1);
      if (e.key === "ArrowLeft") answer(-1);
      if (e.key === "ArrowUp") { e.preventDefault(); answer(UP); }
      if (e.key === "ArrowDown") { e.preventDefault(); answer(DOWN); }
      if (e.key === "s") answer(0);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [answer]);
  useEffect(() => stop, []);
  // The details of the top card can be answered from there (see Sheet).
  useEffect(() => { verdict.current = ev ? { id: ev.id, answer } : null; }, [ev, answer, verdict]);
  useEffect(() => () => { verdict.current = null; }, [verdict]);

  const count = Object.keys(prefs.signals).length, asks = last && prefs.signals[last];
  const level = count < 5 ? 0 : count < 20 ? 1 : count < 60 ? 2 : 3;
  const rising = fly === UP || (fly == null && drag.y < 0 && -drag.y > Math.abs(drag.x));
  const falling = fly === DOWN || (fly == null && drag.y > Math.abs(drag.x)), steep = rising || falling;
  const x = fly == null ? drag.x : fly === UP || fly === DOWN ? 0 : fly * 700;
  const y = fly === UP ? -900 : fly === DOWN ? 900 : fly === 0 ? 60 : steep ? drag.y : drag.y * 0.3;
  const style = { transform: `translate(${x}px, ${y}px) rotate(${x / 26}deg)`,
                  transition: drag.on ? "none" : "transform .22s ease-out, opacity .22s", opacity: fly === 0 ? 0 : 1 };
  const genre = genreFamily(ev?.artist?.genre);

  return (
    <main className={`swipe ${i > 0 ? "going" : ""}`}>
      <header className="dayhead"><h1>{t.swipeTitle}</h1><p><span>{t.swipeSub}</span></p></header>
      {!ev ? (
        <div className="empty"><h2>{week ? t.deckDone(week) : t.deckNone}</h2><p>{week ? t.deckDoneSub(events.filter(e => nightOf(e) >= now).length) : t.deckNoneSub}</p>
          <div className="btns">{week > 0 && <button className="btn" onClick={() => go("days")}>{t.seePicks}</button>}
            <button className={week ? "btn ghost" : "btn"} onClick={() => { setRound(r => r + 1); setI(0); setLast(null); }}>{t.again}</button></div>
          <button className="quietbtn" onClick={() => go("been")}>{t.beenGo}</button></div>
      ) : (
        <>
          <div className="deck" dir="ltr">
            {after && <div className={`card under s-${after.style}`} key={after.id}><Art ev={after} big /></div>}
            <div className={`card s-${ev.style}`} key={`top-${ev.id}`} style={style}
              onPointerDown={e => { if (e.target.closest("button,a")) return; from.current = [e.clientX, e.clientY]; moved.current = false; e.currentTarget.setPointerCapture(e.pointerId); }}
              onPointerMove={e => {
                if (!from.current) return;
                const dx = e.clientX - from.current[0], dy = e.clientY - from.current[1];
                if (Math.hypot(dx, dy) > 8) moved.current = true;
                setDrag({ x: dx, y: dy, on: true });
              }}
              onClick={e => { if (!moved.current && fly == null && !e.target.closest("button,a")) open(ev); }}
              onPointerUp={() => { if (!from.current) return; from.current = null; rising && drag.y < -90 ? answer(UP) : falling && drag.y > 90 ? answer(DOWN) : !steep && Math.abs(drag.x) > 90 ? answer(Math.sign(drag.x)) : setDrag(REST); }}
              onPointerCancel={() => { from.current = null; setDrag(REST); }}>
              <Art ev={ev} big />
              <button className="peek" onClick={() => open(ev)}>{t.details}</button>
              <div className="stamp yes" style={{ opacity: steep ? 0 : Math.max(0, Math.min(1, x / 90)) }}>{t.into}</div>
              <div className="stamp super" style={{ opacity: rising ? Math.min(1, -y / 90) : 0 }}>{t.superLike}</div>
              <div className="stamp never" style={{ opacity: falling ? Math.min(1, y / 90) : 0 }}>{t.superNope}</div>
              <div className="stamp no" style={{ opacity: steep ? 0 : Math.max(0, Math.min(1, -x / 90)) }}>{t.notInto}</div>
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
            <button className="round never" onClick={() => answer(-2)} aria-label={t.superNope} title={t.superNope}><Icon n="ban" size={26} /></button>
            <button className="round no" onClick={() => answer(-1)} aria-label={t.notInto} title={t.notInto}><Icon n="x" size={30} /></button>
            <button className="quietbtn" onClick={() => answer(0)}>{t.skip}</button>
            <button className="round yes" onClick={() => answer(1)} aria-label={t.into} title={t.into}><Icon n="heart" size={30} /></button>
            <button className="round super" onClick={() => answer(2)} aria-label={t.superLike} title={t.superLike}><Icon n="star" size={26} fill /></button>
          </div>
        </>
      )}
      {ev && asks ? <div className="lastwhy"><Why key={last} id={last} /></div> : <p className="level"><b>{t.sharp[level]}</b> {ev ? t.cardOf(i + 1, DECK) : t.signals(count)}</p>}
    </main>
  );
}
