import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { PICK } from "../lib/taste.js";
import { nameKey } from "../lib/link.js";
import { sortTime } from "../lib/dates.js";
import { catchable, metres, walkMins, inTown, nowMins, span } from "../lib/near.js";
import { createMap, fallbackMap } from "../lib/map.js";
import { Row } from "./Event.jsx";
import Icon from "./Icon.jsx";

const far = (m, t) => { const w = walkMins(m); return w <= 30 ? t.walk(w) : t.km((m / 1000).toFixed(1)); };

function Canvas({ pins, me, active, frame, onTap }) {
  const { lang } = useApp();
  const el = useRef(null), tap = useRef(onTap), [map, setMap] = useState(null);
  tap.current = onTap;
  useEffect(() => {
    let gone = false, cur = null;
    const node = el.current;
    const use = m => { if (gone) return m.destroy(); cur = m; setMap(m); };
    const opts = { lang, onTap: id => tap.current(id), onReject: () => {
      if (gone) return;
      cur?.destroy(); node.replaceChildren(); node.removeAttribute("style");
      fallbackMap(node, opts).then(use);
    } };
    createMap(node, opts).then(use);
    return () => { gone = true; cur?.destroy(); setMap(null); };
  }, [lang]);
  useEffect(() => { map?.pins(pins); }, [map, pins]);
  useEffect(() => { map?.me(me); }, [map, me]);
  useEffect(() => { if (map && frame.points.length) map.fit(frame.points); }, [map, frame]);
  useEffect(() => { const p = active && pins.find(x => x.id === active); if (p) map?.pan(p.at); }, [map, active]);   // eslint-disable-line
  return <div className="map" dir="ltr" ref={el} />;
}

export default function MapView() {
  const { events, scores, prefs, t } = useApp();
  const [tick, setTick] = useState(() => new Date());
  useEffect(() => { const id = setInterval(() => setTick(new Date()), 6e4); return () => clearInterval(id); }, []);
  const [mode, setMode] = useState(() => (catchable(events, "now").length ? "now" : "today"));
  const [mine, setMine] = useState(false);
  const [active, setActive] = useState(null);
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

  const list = useMemo(() => {
    const now = nowMins(tick);
    const like = e => prefs.saved[e.id] || e.mine || scores.get(e.id)?.score > PICK;
    const L = catchable(events, mode, tick)
      .filter(({ ev }) => (mine ? like(ev) : scores.get(ev.id)?.score > -50))
      .map(({ ev, st }) => { const at = where(ev); return { ev, st, at, like: like(ev), m: me && at ? metres(me, at) : null, wait: st === "soon" ? span(ev)[0] - now : 0 }; });
    return L.sort((a, b) => (me ? (a.m ?? 1e9) - (b.m ?? 1e9) : 0) || (sortTime(a.ev) < sortTime(b.ev) ? -1 : 1));
  }, [events, scores, prefs.saved, mode, mine, tick, me, where]);

  const pins = useMemo(() => {
    const by = new Map();
    for (const x of list) if (x.at) by.set(x.ev.venue, [...(by.get(x.ev.venue) || []), x]);
    return [...by].map(([v, xs]) => {
      const top = xs.reduce((a, b) => ((scores.get(b.ev.id)?.score ?? 0) > (scores.get(a.ev.id)?.score ?? 0) ? b : a));
      return { id: v, at: xs[0].at, n: xs.length, style: top.ev.style, pick: xs.some(x => x.like), active: v === active, label: `${v}: ${top.ev.title}` };
    });
  }, [list, scores, active]);

  // Re-frame when the question changes, not on every minute's tick.
  const frame = useMemo(() => {
    const pts = pins.map(p => p.at);
    if (!me) return { points: pts };
    const close = [...pts].sort((a, b) => metres(me, a) - metres(me, b)).slice(0, 6);
    return { points: [me, ...close] };
  }, [me, mode, mine, pins.length > 0]);   // eslint-disable-line

  useEffect(() => setActive(null), [mode, mine]);
  const here = active && list.filter(x => x.ev.venue === active);
  const shown = here?.length ? here : list;
  const off = here?.length ? 0 : list.filter(x => !x.at).length;
  const note = x => [x.st === "on" ? t.onNow : x.st === "soon" ? t.inMin(x.wait) : null, x.m != null && far(x.m, t)].filter(Boolean).join(" · ");

  return (
    <main className="mapview">
      <header className="dayhead"><h1>{t.mapTitle}</h1></header>
      <div className="mapbar">
        <div className="seg wideseg" role="group">
          {["now", "today"].map(m => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "now" ? t.rightNow : t.today}</button>)}
        </div>
        <button className="toggle" aria-pressed={mine} onClick={() => setMine(x => !x)}>{t.myKind}</button>
      </div>
      {geo === "denied" && <p className="hint">{t.geoDenied}</p>}
      {geo === "away" && <p className="hint">{t.geoAway}</p>}
      <div className="mapgrid">
        <div className="mapbox">
          <Canvas pins={pins} me={me} active={active} frame={frame} onTap={v => setActive(a => (a === v ? null : v))} />
          <button className="toggle near" aria-pressed={geo === "on"} disabled={geo === "asking"} onClick={locate}><Icon n="pin" size={18} />{geo === "asking" ? t.finding : t.nearMe}</button>
        </div>
        <section className="maplist">
          {here?.length > 0 && (
            <div className="spothead">
              <h2><bdi>{active}</bdi></h2>
              <div className="btns">
                <a className="btn" href={`https://www.google.com/maps/dir/?api=1&destination=${here[0].at.join(",")}`} target="_blank" rel="noopener noreferrer">{t.directions}</a>
                <button className="btn ghost" onClick={() => setActive(null)}>{t.allPlaces}</button>
              </div>
            </div>)}
          {!here?.length && list.length > 0 && <p className="count">{mode === "now" ? t.nNow(list.length) : t.nToday(list.length)}{me ? ` · ${t.closest}` : ""}</p>}
          {list.length === 0 && <div className="empty"><h2>{mode === "now" ? t.noneNow : t.noneToday}</h2>
            {mode === "now" && <button className="btn" onClick={() => setMode("today")}>{t.seeToday}</button>}</div>}
          <ul className="rows">{shown.map(x => <Row key={x.ev.id} ev={x.ev} note={note(x)} />)}</ul>
          {off > 0 && <p className="hint">{t.offMap(off)}</p>}
        </section>
      </div>
    </main>
  );
}
