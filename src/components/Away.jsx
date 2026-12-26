import { useRef, useState } from "react";
import { useApp } from "../ctx.js";
import Icon from "./Icon.jsx";

const START = 10, FLICK = 0.5;      // px before it counts as sideways · px per ms

/** A list row that goes away when swiped left. Up and down still scrolls, a tap still opens.
 *  With a mouse or keyboard there is a ✕ instead (`x={false}` when the row has its own).
 *  `label`: what is being removed. `word`: what swiping means here. */
export default function Away({ onAway, label, word, x: cross = true, className = "", children }) {
  const { prefs, setPrefs, t } = useApp(), says = word || t.nope;
  const box = useRef(null), from = useRef(null), dragged = useRef(false);
  const latest = useRef(onAway); latest.current = onAway;      // two rows removed in a hurry: each must see the other's change
  const [x, setX] = useState(null), [going, setGoing] = useState(false);      // x: null = at rest

  const leave = () => {
    if (going) return;
    const li = box.current;
    li.style.height = `${li.offsetHeight}px`; li.getBoundingClientRect();      // a height to shrink from
    setGoing(true); if (!prefs.swept) setPrefs(p => ({ ...p, swept: true }));
    setTimeout(() => latest.current(), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320);
  };
  const down = e => { if (going || !e.isPrimary || e.button || e.target.closest(".why-row")) return; from.current = { x: e.clientX, y: e.clientY, t: e.timeStamp }; dragged.current = false; };
  const move = e => {
    const f = from.current; if (!f) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    if (!dragged.current) {
      if (Math.abs(dy) > START && Math.abs(dy) > Math.abs(dx)) { from.current = null; return; }
      if (dx > -START || -dx < Math.abs(dy)) return;
      dragged.current = true; e.currentTarget.setPointerCapture(e.pointerId);
    }
    setX(Math.min(0, dx));
  };
  const up = e => {
    const f = from.current; from.current = null;
    if (!f || !dragged.current) return;
    const dx = e.clientX - f.x, far = -dx > Math.min(150, box.current.offsetWidth * 0.35), fast = -dx > 50 && -dx / (e.timeStamp - f.t) > FLICK;
    if (far || fast) leave();
    setX(null); setTimeout(() => { dragged.current = false; });
  };
  const cancel = () => { from.current = null; setX(null); };

  return (
    <li ref={box} className={`away ${going ? "going" : ""} ${x != null ? "held" : ""}`}>
      <span className="awaybg" aria-hidden="true"><Icon n="x" size={18} />{says}</span>
      <div className={className} style={x != null && !going ? { transform: `translateX(${x}px)` } : undefined}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onDragStart={e => e.preventDefault()}
        onClickCapture={e => { if (dragged.current) { dragged.current = false; e.preventDefault(); e.stopPropagation(); } }}>
        {children}
        {cross && <button className="iconbtn awayx" aria-label={`${says}: ${label}`} title={says} onClick={leave}><Icon n="x" /></button>}
      </div>
    </li>);
}
