import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { deck, genreFamily, PASSIVE } from "../lib/taste.js";
import { nightOf, diffDays, fmt } from "../lib/dates.js";
import { dealText, foodName, genreName, hoodName, kindName, styleName } from "../lib/i18n.js";
import { placeDeck, rankPlaces } from "../lib/around.js";
import { PlaceArt, usePlaceVote } from "./Place.jsx";
import { stop } from "../lib/player.js";
import { Art, Listen } from "./Event.jsx";
import Away from "./Away.jsx";
import Icon from "./Icon.jsx";
import Why from "./Why.jsx";

const REST = { x: 0, y: 0, on: false };

// answer(v): 1 yes, -1 no, 0 skip, 2 super like (up), -2 super dislike (down).
const UP = 2, DOWN = -2;
const DECK = 15, HAND = 5, PLATES = 10;

/** The top card and its buttons. `face` and `back` are drawn by the deck; `onAnswer` is called when the card has left. */
function Cards({ id, cls, face, back, backCls, onAnswer, onOpen, words, api }) {
  const { t } = useApp();
  const [drag, setDrag] = useState(REST), [fly, setFly] = useState(null);
  const from = useRef(null), moved = useRef(false);
  const answer = useCallback(v => {
    if (fly != null) return;
    stop(); setFly(v);
    setTimeout(() => { onAnswer(v); setFly(null); setDrag(REST); }, 220);
  }, [fly, onAnswer]);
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
  // The details of the top card can be answered from there (see Sheet).
  useEffect(() => { if (!api) return; api.current = { id, answer }; return () => { api.current = null; }; }, [id, answer, api]);

  const rising = fly === UP || (fly == null && drag.y < 0 && -drag.y > Math.abs(drag.x));
  const falling = fly === DOWN || (fly == null && drag.y > Math.abs(drag.x)), steep = rising || falling;
  const x = fly == null ? drag.x : fly === UP || fly === DOWN ? 0 : fly * 700;
  const y = fly === UP ? -900 : fly === DOWN ? 900 : fly === 0 ? 60 : steep ? drag.y : drag.y * 0.3;
  const style = { transform: `translate(${x}px, ${y}px) rotate(${x / 26}deg)`,
                  transition: drag.on ? "none" : "transform .22s ease-out, opacity .22s", opacity: fly === 0 ? 0 : 1 };
  return (
    <>
      <div className="deck" dir="ltr">
        {back && <div className={`card under ${backCls}`}>{back}</div>}
        <div className={`card ${cls}`} key={`top-${id}`} style={style}
          onPointerDown={e => { if (e.target.closest("button,a")) return; from.current = [e.clientX, e.clientY]; moved.current = false; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => {
            if (!from.current) return;
            const dx = e.clientX - from.current[0], dy = e.clientY - from.current[1];
            if (Math.hypot(dx, dy) > 8) moved.current = true;
            setDrag({ x: dx, y: dy, on: true });
          }}
          onClick={e => { if (!moved.current && fly == null && !e.target.closest("button,a")) onOpen(); }}
          onPointerUp={() => { if (!from.current) return; from.current = null; rising && drag.y < -90 ? answer(UP) : falling && drag.y > 90 ? answer(DOWN) : !steep && Math.abs(drag.x) > 90 ? answer(Math.sign(drag.x)) : setDrag(REST); }}
          onPointerCancel={() => { from.current = null; setDrag(REST); }}>
          {face}
          <button className="peek" onClick={onOpen}>{t.details}</button>
          <div className="stamp yes" style={{ opacity: steep ? 0 : Math.max(0, Math.min(1, x / 90)) }}>{words.yes}</div>
          <div className="stamp super" style={{ opacity: rising ? Math.min(1, -y / 90) : 0 }}>{t.superLike}</div>
          <div className="stamp never" style={{ opacity: falling ? Math.min(1, y / 90) : 0 }}>{t.superNope}</div>
          <div className="stamp no" style={{ opacity: steep ? 0 : Math.max(0, Math.min(1, -x / 90)) }}>{t.notInto}</div>
        </div>
      </div>
      <div className="swipebtns" dir="ltr">
        <button className="round never" onClick={() => answer(DOWN)} aria-label={t.superNope} title={t.superNope}><Icon n="ban" size={26} /></button>
        <button className="round no" onClick={() => answer(-1)} aria-label={t.notInto} title={t.notInto}><Icon n="x" size={30} /></button>
        <button className="quietbtn" onClick={() => answer(0)}>{words.skip}</button>
        <button className="round yes" onClick={() => answer(1)} aria-label={words.yes} title={words.yes}><Icon n="heart" size={30} /></button>
        <button className="round super" onClick={() => answer(UP)} aria-label={t.superLike} title={t.superLike}><Icon n="star" size={26} fill /></button>
      </div>
    </>
  );
}

export const Switch = ({ food }) => { const { t } = useApp(); return (
  <nav className="seg when">{[["", t.outT], ["/eat", t.modes.eat]].map(([k, l]) => <a key={k} href={`#/swipe${k}`} aria-current={food === !!k ? "page" : undefined} onClick={e => { e.preventDefault(); history.replaceState(null, "", `#/swipe${k}`); dispatchEvent(new HashChangeEvent("hashchange")); }}>{l}</a>)}</nav>); };

/** Places to eat and drink: the same gestures, a taste of its own. */
function Plates({ go }) {
  const { around, loadAround, prefs, setPrefs, showPlace, now, t, lang } = useApp();
  const [round, setRound] = useState(0), [i, setI] = useState(0), vote = usePlaceVote();
  const places = around?.places, dealt = useRef({ round: -1, cards: [] }), next = useRef([]);
  const cards = useMemo(() => {
    const d = dealt.current;
    if (!places) return [];
    if (d.round !== round) Object.assign(d, { round, cards: next.current });          // what was suggested comes first
    while (d.cards.length < PLATES && d.cards.length < i + 2) {        // one ahead, so each card uses the last answers
      const [p] = placeDeck(places, prefs.food, 1, now + round, d.cards);
      if (!p) break;
      d.cards.push(p);
    }
    return [...d.cards];
  }, [places, round, i]);      // eslint-disable-line
  const p = cards[i], after = cards[i + 1], yes = prefs.food.yes.length;
  const found = useMemo(() => {
    if (p || !places) return [];
    const r = rankPlaces(places, prefs.food), n = {};
    return places.filter(x => !prefs.food.yes.includes(x.id) && r.get(x.id).score > 0).sort((a, b) => r.get(b.id).score - r.get(a.id).score)
      .filter(x => { const k = x.cuisine || x.kind; return (n[k] = (n[k] || 0) + 1) < 3; }).slice(0, 5).map(x => [x, r.get(x.id).like]);
  }, [p, places]);       // eslint-disable-line
  // Go on swiping: first the suggestions they have not answered in the list.
  const more = () => { const f = prefs.food; next.current = found.map(x => x[0]).filter(x => !f.yes.includes(x.id) && !f.no.includes(x.id)); setRound(r => r + 1); setI(0); };
  const onAnswer = useCallback(v => {
    if (v) vote(p, v, true); else setPrefs(x => ({ ...x, food: { ...x.food, pass: [...(x.food.pass || []), p.id].slice(-300) } }));
    setI(n => n + 1);
  }, [p]);       // eslint-disable-line
  const where = x => <p className="where"><bdi>{[kindName(x.kind, lang), hoodName(x.hood, lang)].filter(Boolean).join(" · ")}</bdi></p>;

  if (!places) return around?.bad ? <div className="empty"><p>{t.cityFail}</p><button className="btn ghost" onClick={loadAround}>{t.retry}</button></div> : <p className="hint" role="status">{t.cityWait}</p>;
  return !p ? (
    <div className="empty done"><h2>{yes ? t.eatDone : t.deckNone}</h2><p>{yes ? t.eatDoneSub : t.deckNoneSub}</p>
      {yes > 0 && <ul className="rows found5">{found.map(([x, like]) => { const y = prefs.food.yes.includes(x.id), n = prefs.food.no.includes(x.id); return <Away className={`row place ${n ? "nah" : ""}`} key={`${x.id}${n}`} label={x.name} x={false} onAway={() => vote(x, -1)}><button className="rowhit" onClick={() => showPlace(x.id)}><span className="what"><strong dir="auto">{x.name}</strong><small>{[foodName(x.cuisine, lang) || kindName(x.kind, lang), hoodName(x.hood, lang)].filter(Boolean).join(" · ")}</small>{like && <small className="reason">{t.because(like.name)}</small>}</span></button>
        <button className={`iconbtn nope ${n ? "on" : ""}`} aria-pressed={n} aria-label={`${t.no2}: ${x.name}`} title={t.no2} onClick={() => vote(x, n ? 0 : -1, true)}><Icon n="x" /></button>
        <button className={`iconbtn heart ${y ? "on" : ""}`} aria-pressed={y} aria-label={`${t.yes2}: ${x.name}`} title={t.yes2} onClick={() => vote(x, y ? 0 : 1)}><Icon n="heart" fill={y} /></button></Away>; })}</ul>}
      <div className="btns"><button className="btn" onClick={more}><Icon n="swipe" size={18} />{t.goOn}</button>
        {yes > 0 && <button className="btn ghost" onClick={() => go(`day/${now}/eat`)}>{t.seeEat}</button>}</div></div>
  ) : (
    <>
      <Cards id={p.id} cls={`plate k-${p.kind}`} backCls={`plate k-${after?.kind}`} words={{ yes: t.yesP, skip: t.skip }} onAnswer={onAnswer} onOpen={() => showPlace(p.id)}
        back={after && <PlaceArt p={after} />}
        face={<><PlaceArt p={p} /><div className="cardcap" dir={lang === "he" ? "rtl" : "ltr"}>{where(p)}{p.chef && <p><bdi>{p.chef}</bdi></p>}{p.happy && <p className="deal"><b>{t.happy}</b> <bdi>{dealText(p.happy.deal, lang)}</bdi></p>}</div></>} />
      <p className="level">{t.cardOf(i + 1, PLATES)}</p>
    </>
  );
}

export default function Swipe({ go, verdict, food }) {
  const { t } = useApp();
  return (
    <main className={`swipe ${food ? "plates" : ""}`}>
      <header className="dayhead"><h1>{food ? t.eatQ : t.swipeTitle}</h1><p><span>{food ? t.eatQs : t.swipeSub}</span></p></header>
      {food ? <Plates go={go} /> : <Nights go={go} verdict={verdict} />}
    </main>
  );
}

function Nights({ go, verdict }) {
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
  const [last, setLast] = useState(null);         // the card just answered, to ask why
  const ev = cards[i], after = cards[i + 1];
  const week = useMemo(() => (ev ? 0 : Object.keys(nights).filter(d => d >= now && diffDays(d, now) < 7).reduce((n, d) => n + picksFor(d).length, 0)),
    [ev, nights, picksFor, now]);

  const onAnswer = useCallback(v => {
    if (v === UP) act(ev, "super");
    else if (v === DOWN) act(ev, "never");
    else if (v) note(ev, v > 0 ? "like" : "nope");
    setLast(v ? ev.id : null); setI(n => n + 1);
  }, [ev, note, act]);
  useEffect(() => stop, []);

  const count = Object.values(prefs.signals).filter(s => !PASSIVE.has(s.a)).length, asks = last && prefs.signals[last];
  const level = count < 5 ? 0 : count < 20 ? 1 : count < 60 ? 2 : 3;
  const genre = genreFamily(ev?.artist?.genre);

  return (
    <>
      {!ev ? (
        <div className="empty"><h2>{week ? t.deckDone(week) : t.deckNone}</h2><p>{week ? t.deckDoneSub(events.filter(e => nightOf(e) >= now).length) : t.deckNoneSub}</p>
          <div className="btns">{week > 0 && <button className="btn" onClick={() => go("days")}>{t.seePicks}</button>}
            <button className={week ? "btn ghost" : "btn"} onClick={() => { setRound(r => r + 1); setI(0); setLast(null); }}>{t.again}</button></div>
          <button className="quietbtn" onClick={() => go("been")}>{t.beenGo}</button></div>
      ) : (
        <Cards id={ev.id} api={verdict} cls={`s-${ev.style}`} backCls={`s-${after?.style}`} words={{ yes: t.into, skip: t.skip }} onAnswer={onAnswer} onOpen={() => open(ev)}
          back={after && <Art ev={after} big whole />}
          face={<><Art ev={ev} big whole />
            <div className="cardcap" dir={lang === "he" ? "rtl" : "ltr"}>
              <h2 dir="auto">{ev.title}</h2>
              <div className="capfoot"><div>
                <p className="where"><b>{fmt(nightOf(ev), lang, { weekday: "short", day: "numeric", month: "short" })}</b> · <bdi>{ev.venue || ev.hood}</bdi></p>
                <p>{styleName(ev.style, lang)}{genre && genre !== ev.style && ` / ${genreName(genre, lang)}`}</p></div>
                <Listen ev={ev} label /></div>
            </div></>} />
      )}
      {ev && asks ? <div className="lastwhy"><Why key={last} id={last} /></div> : <p className="level"><b>{t.sharp[level]}</b> {ev ? t.cardOf(i + 1, DECK) : t.signals(count)}</p>}
    </>
  );
}
