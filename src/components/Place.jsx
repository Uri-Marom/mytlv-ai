import { useEffect, useMemo, useRef } from "react";
import { useApp } from "../ctx.js";
import { clock, similar } from "../lib/around.js";
import { fmt } from "../lib/dates.js";
import { dealText, foodName, hoodName, kindName, vibeName } from "../lib/i18n.js";
import { nameKey } from "../lib/link.js";
import Icon from "./Icon.jsx";
import Toast from "./Toast.jsx";
import { AskFriends } from "./Poll.jsx";
import { packPlace } from "../lib/poll.js";
import Table from "./Table.jsx";

const dayName = (i, lang) => fmt(`2026-12-${20 + i}`, lang, { weekday: "short" });      // 20 Dec 2026 was a Sunday
export const daysText = (days, lang) => { const s = [...days].sort(), run = s.length > 2 && s.at(-1) - s[0] === s.length - 1; return run ? `${dayName(s[0], lang)}–${dayName(s.at(-1), lang)}` : s.map(i => dayName(i, lang)).join(", "); };

/** vote(place, 2 | 1 | 0 | -1 | -2): love, like, no opinion, not for me, never. */
export function usePlaceVote() {
  const { prefs, setPrefs, toast, t } = useApp();
  return (p, v, quiet) => {
    const before = prefs.food, { [p.id]: _, ...why } = before.why || {}, off = L => (L || []).filter(i => i !== p.id);
    setPrefs(x => ({ ...x, food: { ...x.food, why, yes: v > 0 ? [...off(x.food.yes), p.id] : off(x.food.yes), no: v < 0 ? [...off(x.food.no), p.id] : off(x.food.no),
      top: Math.abs(v) === 2 ? [...off(x.food.top), p.id] : off(x.food.top), pass: off(x.food.pass) } }));
    if (v < 0 && !quiet) toast({ text: t.noted, place: p, actions: [{ label: t.undo, run: () => setPrefs(x => ({ ...x, food: before })) }] });
  };
}

/** A place in place of a poster: it has no picture of its own, so its name is the picture. */
export function PlaceArt({ p }) {
  const { t, lang } = useApp();
  return (
    <div className={`placeart k-${p.kind}`}>
      <strong dir="auto">{p.name}</strong>
      <ul>{[foodName(p.cuisine, lang), ...(p.vibe || []).slice(0, 4).map(v => vibeName(v, lang)), p.per ? t.perHead(p.per) : "₪".repeat(p.price || 0), p.rating && `★ ${p.rating}`].filter(Boolean).map(x => <li key={x}>{x}</li>)}</ul>
    </div>);
}

/** Everything about one place, over whatever was open. */
export default function PlaceSheet({ id, onClose }) {
  const { around, prefs, showPlace, t, lang } = useApp();
  const { places, groups } = around, p = places.find(x => x.id === id), food = prefs.food, vote = usePlaceVote();
  const ref = useRef(null), body = useRef(null), c = clock();
  const by = useMemo(() => new Map(places.map(x => [nameKey(x.name.replace(/\(.*\)/, "")), x])), [places]);
  useEffect(() => { const d = ref.current; if (!d) return; if (!d.open) d.showModal(); body.current.focus({ preventScroll: true }); return () => d.close(); }, []);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [id]);
  if (!p) return null;
  const g = groups.find(x => x.id === p.group), hours = p.hours?.[c.dow], bare = s => nameKey(s.replace(/\(.*\)/, "")), yes = food.yes.includes(p.id), no = food.no.includes(p.id);
  const others = g ? g.places.filter(x => bare(x) !== bare(p.name)).map(x => by.get(bare(x)) || x) : [];
  const Chips = ({ list }) => <div className="datechips">{list.map(x => (typeof x === "string" ? <span key={x}>{x}</span> : <button key={x.id} onClick={() => showPlace(x.id)}><bdi>{x.name}</bdi></button>))}</div>;
  return (
    <dialog className="sheet placesheet" ref={ref} aria-label={p.name} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => e.target === ref.current && onClose()}>
      <div className="sheetbody" ref={body} tabIndex={-1}>
        <button className="iconbtn closer" onClick={onClose} aria-label={t.close}><Icon n="x" /></button>
        <div className="placecard">
          <h2><bdi>{p.name}</bdi></h2>
          <p>{[kindName(p.kind, lang), foodName(p.cuisine, lang), p.chef, p.per ? t.perHead(p.per) : "₪".repeat(p.price || 0)].filter(Boolean).join(" · ")}</p>
          <p><bdi>{p.addr}</bdi>{p.hood && !p.hood.split(" ").some(w => w.length > 3 && p.addr?.includes(w)) && ` · ${hoodName(p.hood, lang)}`}</p>
          <p>{t.today2}: {hours ? <bdi>{hours[0]}–{hours[1]}</bdi> : t.shut}{p.rating && <> · ★ {p.rating}</>}</p>
          {p.vibe?.length > 0 && <p>{p.vibe.map(v => vibeName(v, lang)).filter(Boolean).join(" · ")}</p>}
          {p.happy && <p className="deal on"><b>{t.happy}</b> <bdi>{dealText(p.happy.deal, lang)}</bdi> · <bdi>{p.happy.at.map(x => x.join("–")).join(", ")}</bdi> · {daysText(p.happy.days, lang)}</p>}
          <div className="btns">
            <button className="btn" aria-pressed={yes} onClick={() => vote(p, yes ? 0 : 1)}><Icon n="heart" fill={yes} size={18} />{t.yes2}</button>
            <button className="btn ghost" aria-pressed={no} onClick={() => vote(p, no ? 0 : -1, true)}><Icon n="x" size={16} />{t.no2}</button>
            <a className="btn ghost" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name} ${p.addr || ""} תל אביב`)}`} target="_blank" rel="noopener noreferrer"><Icon n="pin" size={18} />{t.route}</a>
            {p.ig && <a className="btn ghost" href={p.ig} target="_blank" rel="noopener noreferrer">Instagram</a>}
            <a className="btn ghost" href={p.url} target="_blank" rel="noopener noreferrer">{t.detailsC}</a>
          </div>
          <Table key={p.id} p={p} day={location.hash.match(/day\/(\d{4}-\d\d-\d\d)/)?.[1]} />
          <AskFriends key={`v${p.id}`} option={packPlace(p)} leave={onClose} />
          {others.length > 0 && <><h3><a href={g.src} target="_blank" rel="noopener noreferrer">{t.sameWho(lang === "he" ? g.he : g.en)}</a></h3><Chips list={others} /></>}
          <h3>{t.sameVibe}</h3><Chips list={similar(p, places)} />
        </div>
        <Toast />
      </div>
    </dialog>
  );
}
