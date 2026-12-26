import { useApp } from "../ctx.js";
import { whyOptions } from "../lib/taste.js";
import { styleName, genreName } from "../lib/i18n.js";

/** "Because of": optional. Naming the reason makes one like or dislike count for that alone. */
export default function Why({ id }) {
  const { prefs, setWhy, t, lang } = useApp();
  const s = prefs.signals[id];
  if (!s || s.a === "open") return null;
  const on = s.why || [], label = ([k, v]) => (k === "style" ? styleName(v, lang) : k === "genre" ? genreName(v, lang) : k === "theme" ? t.theme : v);
  const all = whyOptions(s);
  if (all.length < 2) return null;
  return (
    <div className="why-row" role="group" aria-label={s.v > 0 ? t.whyYes : t.whyNo}>
      <b>{s.v > 0 ? t.whyYes : t.whyNo}</b>
      {all.map(([k, v]) => { const key = k === "person" || k === "tag" ? `${k}:${v}` : k;
        return <button key={key} aria-pressed={on.includes(key)} onClick={() => setWhy(id, key)}><bdi>{label([k, v])}</bdi></button>; })}
    </div>
  );
}
