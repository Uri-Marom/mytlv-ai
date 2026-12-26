import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { PICK } from "../lib/taste.js";
import { nameKey } from "../lib/link.js";
import { sortTime } from "../lib/dates.js";
import { catchable, metres, walkMins, inTown, nowMins, span } from "../lib/near.js";
import { createMap, fallbackMap } from "../lib/map.js";
import { SIGNS, signOf } from "../lib/pins.js";
import { Row, Art, price } from "./Event.jsx";
import Icon from "./Icon.jsx";

const NARROW = "(max-width: 1019px)";
function useNarrow() {
  const [on, set] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => { const m = matchMedia(NARROW), f = () => set(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return on;
}
const directions = at => `https://www.google.com/maps/dir/?api=1&destination=${at.join(",")}`;

const Sign = ({ k }) => <i className={`sign sg-${k}`} aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round"><path d={SIGNS[k]} /></svg></i>;

/** Phone: one card per place under the map. Swiping moves the map; tapping a pin brings its card. */
function Cards({ places, chosen, onChoose, onAll, note }) {
  const { open, t } = useApp();
  const box = useRef(null), target = useRef(null), timer = useRef(0), last = useRef(null);
  useEffect(() => {
    if (!chosen || last.current === chosen) return;       // this swipe is what chose it
    const el = [...box.current.children].find(x => x.dataset.id === chosen);
    if (!el) return;
    const a = el.getBoundingClientRect(), b = box.current.getBoundingClientRect();
    target.current = { id: chosen, until: Date.now() + 1500 }; last.current = chosen;
    box.current.scrollBy({ left: a.left + a.width / 2 - b.left - b.width / 2, behavior: "smooth" });
  }, [chosen]);
  // After a pin tap the row glides to its card. Cards passed on the way don't count.
  const settle = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!box.current) return;
      const b = box.current.getBoundingClientRect(), mid = b.left + b.width / 2;
      const off = el => { const r = el.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - mid); };
      const el = [...box.current.children].reduce((x, y) => (off(y) < off(x) ? y : x));
      const goal = target.current;
      if (goal && el.dataset.id !== goal.id && Date.now() < goal.until) return settle();
      target.current = null;
      if (goal) return;
      if (el.dataset.id !== chosen) { last.current = el.dataset.id; onChoose(el.dataset.id); }
    }, 130);
  };
  return (
    <div className="cards" ref={box} onScroll={settle} onPointerDown={() => { target.current = null; }} onWheel={() => { target.current = null; }}>
      {places.map(({ id, at, xs }) => (
        <article key={id} data-id={id} className={`pcard sg-${signOf(xs[0].ev.style)} ${id === chosen ? "on" : ""}`}>
          <header>
            <Sign k={signOf(xs[0].ev.style)} /><h2><bdi>{id}</bdi></h2>
            <a className="go" href={directions(at)} target="_blank" rel="noopener noreferrer"><Icon n="arrow" size={18} />{t.directions}</a>
          </header>
          <div className="cardrow">{xs.slice(0, 1).map(x => (
            <button key={x.ev.id} className="cardev" onClick={() => open(x.ev)}>
              <Art ev={x.ev} />
              <span><strong dir="auto">{x.ev.title}</strong>
                <small>{[x.ev.start, note(x), price(x.ev, t)].filter(Boolean).join(" · ")}</small></span>
            </button>))}
          {xs.length > 1 && <button className="more" onClick={() => onAll(id)} aria-label={t.moreHere(xs.length - 1)}>+{xs.length - 1}</button>}</div>
        </article>))}
    </div>
  );
}

const far = (m, t) => { const w = walkMins(m); return w <= 30 ? t.walk(w) : t.km((m / 1000).toFixed(1)); };

function Canvas({ pins, me, active, frame, onTap }) {
  const { lang } = useApp();
  const el = useRef(null), tap = useRef(onTap), split = useRef(false), [map, setMap] = useState(null);
  tap.current = onTap;
  useEffect(() => {
    let gone = false, cur = null;
    const node = Object.assign(document.createElement("div"), { className: "mapin" });     // a fresh one per map
    el.current.append(node);
    const use = m => { if (gone) return m.destroy(); cur = m; setMap(m); };
    const opts = { lang, onTap: (id, apart) => { split.current = apart; tap.current(id); }, onReject: () => {
      if (gone) return;
      cur?.destroy(); node.replaceChildren(); node.removeAttribute("style");
      fallbackMap(node, opts).then(use);
    } };
    createMap(node, opts).then(use);
    return () => { gone = true; cur?.destroy(); node.remove(); setMap(null); };
  }, [lang]);
  useEffect(() => { map?.pins(pins); }, [map, pins]);
  useEffect(() => { map?.me(me); }, [map, me]);
  useEffect(() => { if (map && frame.points.length) map.fit(frame.points); }, [map, frame]);
  useEffect(() => { const p = active && pins.find(x => x.ids.includes(active)); if (p && !split.current) map?.pan(p.at); split.current = false; }, [map, active]);   // eslint-disable-line
  return <div className="map" dir="ltr" ref={el} />;
}

export default function MapView() {
  const { events, scores, prefs, t } = useApp();
  const [tick, setTick] = useState(() => new Date());
  useEffect(() => { const id = setInterval(() => setTick(new Date()), 6e4); return () => clearInterval(id); }, []);
  const [mode, setMode] = useState(() => (catchable(events, "now").length ? "now" : "today"));
  const [mine, setMine] = useState(false);
  const [active, setActive] = useState(null), [kind, setKind] = useState(null);
  const narrow = useNarrow(), [asList, setAsList] = useState(false);
  const [me, setMe] = useState(null), [geo, setGeo] = useState("off");     // off · asking · on · denied · away

  // The location never leaves the phone: distances are worked out here.
  const locate = useCallback(() => {
    if (!navigator.geolocation) return setGeo("denied");
    setGeo("asking");
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => { const p = [c.latitude, c.longitude]; if (inTown(p)) { setMe(p); setGeo("on"); } else setGeo("away"); },
      () => setGeo("denied"), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }, []);
  useEffect(() => { navigator.permissions?.query({ name: "geolocation" }).then(p => p.state === "granted" && locate(), () => {}); }, [locate]);

  const where = useMemo(() => {
    const m = new Map(events.filter(e => e.at).map(e => [nameKey(e.venue), e.at]));
    return e => e.at || (e.venue && m.get(nameKey(e.venue))) || null;     // nights you added yourself
  }, [events]);

  const every = useMemo(() => {
    const now = nowMins(tick);
    const like = e => prefs.saved[e.id] || e.mine || scores.get(e.id)?.score > PICK;
    const L = catchable(events, mode, tick)
      .filter(({ ev }) => (mine ? like(ev) : scores.get(ev.id)?.score > -50))
      .map(({ ev, st }) => { const at = where(ev); return { ev, st, at, like: like(ev), m: me && at ? metres(me, at) : null, wait: st === "soon" ? span(ev)[0] - now : 0 }; });
    return L.sort((a, b) => (me ? (a.m ?? 1e9) - (b.m ?? 1e9) : 0) || (sortTime(a.ev) < sortTime(b.ev) ? -1 : 1));
  }, [events, scores, prefs.saved, mode, mine, tick, me, where]);

  // The chips are also the legend: each kind that is on, with its sign and how many.
  const kinds = useMemo(() => Object.keys(SIGNS).map(k => [k, every.filter(x => signOf(x.ev.style) === k).length]).filter(x => x[1]), [every]);
  const only = kinds.some(x => x[0] === kind) ? kind : null;
  const list = useMemo(() => (only ? every.filter(x => signOf(x.ev.style) === only) : every), [every, only]);

  const places = useMemo(() => {
    const by = new Map();
    for (const x of list) if (x.at) { const p = by.get(x.ev.venue); if (p) p.xs.push(x); else by.set(x.ev.venue, { id: x.ev.venue, at: x.at, xs: [x] }); }
    const best = x => scores.get(x.ev.id)?.score ?? 0;
    const out = [...by.values()].map(p => ({ ...p, xs: p.xs.sort((a, b) => best(b) - best(a)), like: p.xs.some(x => x.like) }));
    return me ? out : out.sort((a, b) => best(b.xs[0]) - best(a.xs[0]));        // no location: best first
  }, [list, scores, me]);
  // On a phone the first card is showing before anything is tapped.
  const chosen = places.some(p => p.id === active) ? active : null;
  const lit = chosen || (narrow ? places[0]?.id : null);

  // Venues in the same building share a pin; their cards stay separate.
  const pins = useMemo(() => {
    const spots = [];
    for (const p of places) { const s = spots.find(q => metres(q.at, p.at) < 20); if (s) s.ps.push(p); else spots.push({ at: p.at, ps: [p] }); }
    return spots.map(({ at, ps }) => {
      const top = ps.find(p => p.id === lit) || ps[0];
      return { at, sign: signOf(top.xs[0].ev.style), pick: ps.some(p => p.like), active: ps.some(p => p.id === lit), litId: lit, name: top.id + (ps.length > 1 ? ` +${ps.length - 1}` : ""), label: `${top.id}: ${top.xs[0].ev.title}`, ids: ps.map(p => p.id) };
    });
  }, [places, lit]);

  // Re-frame when the question changes, not on every minute's tick.
  const frame = useMemo(() => {
    const pts = pins.map(p => p.at);
    if (!me) {                       // the city, not the one hall far outside it
      const mid = i => pts.map(p => p[i]).sort((a, b) => a - b)[pts.length >> 1], c = [mid(0), mid(1)];
      return { points: [...pts].sort((a, b) => metres(c, a) - metres(c, b)).slice(0, Math.max(3, Math.ceil(pts.length * 0.7))) };
    }
    const close = [...pts].sort((a, b) => metres(me, a) - metres(me, b)).slice(0, 6);
    return { points: [me, ...close] };
  }, [me, mode, mine, only, pins.length > 0]);   // eslint-disable-line

  useEffect(() => { setActive(null); }, [mode, mine, only]);
  const here = chosen && list.filter(x => x.ev.venue === chosen);
  const side = useRef(null);
  useEffect(() => { if (chosen && !narrow) side.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [chosen, narrow]);
  const shown = here?.length ? here : list;
  const off = here?.length ? 0 : list.filter(x => !x.at).length;
  const note = x => [x.st === "on" ? t.onNow : x.st === "soon" ? t.inMin(x.wait) : null, x.m != null && far(x.m, t)].filter(Boolean).join(" · ");

  return (
    <main className={`mapview ${narrow && !asList ? "full" : ""}`}>
      <header className="dayhead"><h1>{t.mapTitle}</h1></header>
      <div className="mapbar">
        <div className="seg wideseg" role="group">
          {["now", "today"].map(m => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "now" ? t.rightNow : t.today}</button>)}
        </div>
        {narrow && !asList && <button className="toggle" onClick={() => { setActive(null); setAsList(true); }}>{t.asList(list.length)}</button>}
      </div>
      {(kinds.length > 0 || mine) && <div className="mapkinds" role="group" aria-label={t.modeT}>
        <button className="minekind" aria-pressed={mine} onClick={() => setMine(x => !x)}><Icon n="heart" size={18} fill />{t.myKind}</button>
        {kinds.map(([k, n]) => <button key={k} aria-pressed={only === k} onClick={() => setKind(only === k ? null : k)}><Sign k={k} />{t.modes[k]} <small>{n}</small></button>)}
      </div>}
      {geo === "denied" && <p className="hint">{t.geoDenied}</p>}
      {geo === "away" && <p className="hint">{t.geoAway}</p>}
      {narrow && asList && <button className="btn ghost listback" onClick={() => { setAsList(false); setActive(null); }}><Icon n="map" />{t.showMap}</button>}
      <div className="mapgrid">
        {!(narrow && asList) && <div className="mapbox">
          <Canvas pins={pins} me={me} active={chosen} frame={frame} onTap={v => setActive(a => (a === v && !narrow ? null : v))} />
          <button className="toggle near" aria-pressed={geo === "on"} disabled={geo === "asking"} onClick={locate} aria-label={t.nearMe}><Icon n="pin" size={18} />{narrow && geo === "on" ? null : geo === "asking" ? t.finding : t.nearMe}</button>
        </div>}
        {narrow && !asList && places.length > 0 && <Cards key={mode + mine + only + !!me} places={places} chosen={chosen} onChoose={setActive} onAll={v => { setActive(v); setAsList(true); scrollTo(0, 0); }} note={note} />}
        {(!narrow || asList || places.length === 0) && <section className="maplist" ref={side}>
          {here?.length > 0 && (
            <div className="spothead">
              <h2><bdi>{chosen}</bdi></h2>
              <div className="btns">
                <a className="btn" href={directions(here[0].at)} target="_blank" rel="noopener noreferrer">{t.directions}</a>
                <button className="btn ghost" onClick={() => setActive(null)}>{t.allPlaces}</button>
              </div>
            </div>)}
          {!here?.length && list.length > 0 && <p className="count">{mode === "now" ? t.nNow(list.length) : t.nToday(list.length)}{me ? ` · ${t.closest}` : ""}</p>}
          {list.length === 0 && <div className="empty"><h2>{mode === "now" ? t.noneNow : t.noneToday}</h2>
            {mode === "now" && <button className="btn" onClick={() => setMode("today")}>{t.seeToday}</button>}</div>}
          <ul className="rows">{shown.map(x => <Row key={x.ev.id} ev={x.ev} note={note(x)} />)}</ul>
          {off > 0 && <p className="hint">{t.offMap(off)}</p>}
        </section>}
      </div>
    </main>
  );
}
