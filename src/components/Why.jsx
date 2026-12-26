import { useApp } from "../ctx.js";
import { PASSIVE, whyOptions } from "../lib/taste.js";
import { traits } from "../lib/around.js";
import { foodName, hoodName, kindName, vibeName, styleName, genreName } from "../lib/i18n.js";

/** "Because of": optional. Naming the reason makes one like or dislike count for that alone. */
export default function Why({ id }) {
  const { prefs, setWhy, t, lang } = useApp();
  const s = prefs.signals[id];
  if (!s || PASSIVE.has(s.a)) return null;
  const on = s.why || [], label = ([k, v]) => (k === "style" ? styleName(v, lang) : k === "genre" ? genreName(v, lang) : k === "theme" ? t.theme : t.whyNot[k] || v);
  const said = new Set(), all = whyOptions(s).filter(x => { const l = label(x).toLowerCase(), k = x[0] === "tag" ? [l] : x[0] === "style" ? [l, styleName(x[1], "en").toLowerCase()] : [l]; return !said.has(l) && k.forEach(y => said.add(y)) === undefined; });
  if (all.length < 2) return null;
  return (
    <div className="why-row" role="group" aria-label={s.v > 0 ? t.whyYes : t.whyNo}>
      <b>{s.v > 0 ? t.whyYes : t.whyNo}</b>
      {all.map(([k, v]) => { const key = k === "person" || k === "tag" ? `${k}:${v}` : k;
        return <button key={key} aria-pressed={on.includes(key)} onClick={() => setWhy(id, key)}><bdi>{label([k, v])}</bdi></button>; })}
    </div>
  );
}

/** The same for a place to eat or drink. */
export function WhyPlace({ p }) {
  const { prefs: { food }, setPrefs, setMsg, t, lang } = useApp(), on = food.why?.[p.id] || [];
  const name = { cuisine: foodName, kind: kindName, vibe: vibeName, hood: hoodName, price: v => "₪".repeat(v) };
  const all = traits(p).filter(([k]) => name[k] && !(k === "kind" && p.cuisine)).map(([k, v]) => [`${k}:${v}`, name[k](v, lang)]).filter(x => x[1]);
  if (!food.no.includes(p.id) || !all.length) return null;
  const flip = key => { setPrefs(x => ({ ...x, food: { ...x.food, why: { ...x.food.why, [p.id]: on.includes(key) ? on.filter(y => y !== key) : [...on, key] } } })); setMsg(m => m && { ...m }); };
  return <div className="why-row" role="group" aria-label={t.whyNo}><b>{t.whyNo}</b>{all.map(([k, l]) => <button key={k} aria-pressed={on.includes(k)} onClick={() => flip(k)}><bdi>{l}</bdi></button>)}</div>;
}
