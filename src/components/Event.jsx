import { useMemo, useState } from "react";
import { outOf } from "../lib/taste.js";
import { useApp } from "../ctx.js";
import { styleName, genreName, topicName } from "../lib/i18n.js";
import { nightOf, fmt } from "../lib/dates.js";
import { stop, toggle, usePlaying, wantClip } from "../lib/player.js";
import { small } from "../lib/img.js";
import Away from "./Away.jsx";
import Icon from "./Icon.jsx";

export function price(ev, t) {
  if (ev.tags?.includes("Sold Out")) return t.soldOut;
  if (ev.price_min == null) return "";
  if (ev.price_min === 0 && !ev.price_max) return t.free;
  return ev.price_max && ev.price_max !== ev.price_min ? `₪${ev.price_min}–${ev.price_max}` : `₪${ev.price_min}`;
}

export function useReason(ev) {
  const { scores, t, lang } = useApp();
  const r = scores.get(ev.id)?.reason;
  if (!r) return null;
  const [k, arg] = r;
  if (k === "style" || k === "fav") return null;      // the tag and the ★ already say it
  return t.reason[k === "subject" ? "topic" : k](k === "style" ? styleName(arg, lang) : k === "genre" ? genreName(arg, lang) : k === "topic" ? topicName(arg, lang) : arg);
}

/** The flyer: shrunk, else the original, else a typeset poster. `whole`: never cropped, on a blurred copy of itself. */
export function Art({ ev, big, whole }) {
  const [bad, setBad] = useState(0);
  const tries = ev.image ? [...new Set([small(ev.image), ev.image])] : [];
  if (tries[bad]) {
    const img = <img className={whole ? "" : "art"} src={tries[bad]} alt="" loading="lazy" decoding="async" draggable="false"
      referrerPolicy="no-referrer" onError={() => setBad(n => n + 1)} />;
    return whole ? <div className="art whole"><img className="haze" src={tries[bad]} alt="" draggable="false" referrerPolicy="no-referrer" />{img}</div> : img;
  }
  const n = ev.title.length;
  return (
    <div className={`art type ${n < 16 ? "t-xl" : n < 32 ? "t-l" : n < 60 ? "t-m" : "t-s"} ${big ? "big" : ""}`} aria-hidden="true">
      <b dir="auto">{ev.title}</b>
      <i dir="auto">{ev.venue || ""}</i>
    </div>
  );
}

/** Something to hear: the act, a clip of the show, or what the night is made of.
 *  A "vibe" is only a sample of the genre, so it needs its words next to it. */
export function Listen({ ev, label, onClip }) {
  const { t, lang, open, note } = useApp();
  const now = usePlaying();
  const s = ev.sound, clip = !ev.artist?.preview && s?.kind === "clip";
  const url = ev.artist?.preview || s?.preview;
  if (!url && !clip) return null;
  if (s?.kind === "vibe" && !label) return null;
  const on = !clip && now === url, name = lang === "he" ? s?.he || s?.name : s?.name;
  const text = on ? t.stop : clip ? (s.site === "spotify" ? t.hear : s.note !== "maker" && ["film", "stage"].includes(ev.style) ? t.trailer : t.watch) : ev.artist?.preview ? t.listen(ev.artist.name)
    : s.kind === "vibe" ? t.vibe(name) : s.score ? t.score : t.listen(name);
  // Dailymotion only plays inside sites registered with it, so its trailers open there.
  if (clip && s.site === "dm") return (
    <a className={`listen ${label ? "wide" : ""}`} href={s.url} target="_blank" rel="noopener noreferrer" aria-label={text} title={text}
      onClick={e => { e.stopPropagation(); stop(); }}><Icon n="play" size={16} />{label && <span>{text} ↗</span>}</a>
  );
  return (
    <button className={`listen ${on ? "on" : ""} ${label ? "wide" : ""}`} aria-label={text} title={text}
      onClick={e => { e.stopPropagation(); if (!on) note(ev, "hear"); if (!clip) return toggle(url); stop(); if (onClip) return onClip(); wantClip(ev.id); open(ev); }}>
      <Icon n={on ? "stop" : "play"} size={16} />{label && <span>{text}</span>}
    </button>
  );
}

export function Heart({ ev }) {
  const { prefs, act, t } = useApp();
  const on = !!prefs.saved[ev.id];
  return (
    <button className={`iconbtn heart ${on ? "on" : ""}`} aria-pressed={on} aria-label={`${on ? t.saved : t.save}: ${ev.title}`}
      onClick={e => { e.stopPropagation(); act(ev, "save"); }}>
      <Icon n="heart" fill={on} />
    </button>
  );
}

/** Venue name, starred when you follow it. */
export function Place({ ev }) {
  const { prefs } = useApp();
  return <bdi>{prefs.favs.includes(ev.venue) && <span className="star">★ </span>}{ev.venue || ev.hood || ""}</bdi>;
}

const when = (ev, lang, withDate) =>
  [withDate && fmt(nightOf(ev), lang, { weekday: "short", day: "numeric", month: "short" }), ev.start].filter(Boolean).join(" · ");

export function Poster({ ev, lead, wild, withDate }) {
  const { open, act, t, lang } = useApp();
  const reason = useReason(ev);
  return (
    <article className={`poster s-${ev.style} ${lead ? "lead" : ""}`}>
      <button className="hit" onClick={() => open(ev)} aria-label={ev.title}><Art ev={ev} big={lead} /></button>
      <div className="over">
        <span className="tag">{wild ? t.wildcard : styleName(ev.style, lang)}</span>
        <Listen ev={ev} />
      </div>
      <div className="cap" onClick={() => open(ev)}>
        <p className="when"><b>{when(ev, lang, withDate)}</b><span>{price(ev, t)}</span></p>
        <h3 dir="auto">{ev.title}</h3>
        <p className="where"><Place ev={ev} /></p>
        <div className="foot">
          <span className="why">{!wild && reason && <bdi>{reason}</bdi>}</span>
          <span className="acts">
            <button className="iconbtn" aria-label={`${t.nope}: ${ev.title}`} title={t.nope}
              onClick={e => { e.stopPropagation(); act(ev, "nope"); }}><Icon n="x" /></button>
            <Heart ev={ev} />
          </span>
        </div>
      </div>
    </article>
  );
}

/** `onAway`: the row can be swiped left to remove it. */
export function Row({ ev, withDate, note, onAway, word, out, children }) {
  const { open, forgive, t, lang } = useApp();
  const p = price(ev, t);
  const cls = `row s-${ev.style} ${out ? "nah" : ""}`, body = (
    <>
      <button className="rowhit" onClick={() => open(ev)}>
        <span className="time">
          {withDate && <em>{fmt(nightOf(ev), lang, { weekday: "short", day: "numeric", month: "numeric" })}</em>}
          {ev.start || "–"}
        </span>
        <span className="what">
          <strong dir="auto">{ev.title}</strong>
          <small><i className="dot" />{ev.venue || ev.hood ? <Place ev={ev} /> : styleName(ev.style, lang)}{p && <> · {p}</>}</small>
          {note && <small className={`rownote ${typeof note === "string" && note.length > 60 ? "about" : ""}`}>{note}</small>}
        </span>
      </button>
      {out ? <button className="btn ghost" onClick={() => forgive(ev)}>{t.bringBack}</button> : <><Listen ev={ev} /><Heart ev={ev} /></>}
      {children}
    </>
  );
  return onAway && !out ? <Away className={cls} onAway={onAway} label={ev.title} word={word}>{body}</Away> : <li className={cls}>{body}</li>;
}

/** A list of events. Swipe one left: gone, with reasons to pick from. What was already
 *  turned down before this list opened stays, faded, so a search can still find it. */
export function Rows({ list, withDate, note }) {
  const { events, prefs: { signals }, act } = useApp();
  const out = useMemo(() => outOf(signals), [signals]);
  const [before] = useState(() => new Set(events.filter(out).map(e => e.id)));
  return <ul className="rows">{list.filter(e => before.has(e.id) || !out(e)).map(e => (
    <Row key={e.id} ev={e} withDate={withDate} note={note?.(e)} out={out(e)} onAway={e.mine ? null : () => act(e, "nope")} />))}</ul>;
}
