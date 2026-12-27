import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { seriesKey, PICK } from "../lib/taste.js";
import { nightOf, fmt, diffDays } from "../lib/dates.js";
import { googleUrl, downloadIcs } from "../lib/calendar.js";
import { styleName } from "../lib/i18n.js";
import { Art, Listen, Rows, price, useReason } from "./Event.jsx";
import { takeClip } from "../lib/player.js";
import Icon from "./Icon.jsx";
import Toast from "./Toast.jsx";
import Why from "./Why.jsx";
import { AskFriends } from "./Poll.jsx";
import { pack } from "../lib/poll.js";
import { peopleOf } from "../lib/people.js";

const APPLE = /iPhone|iPad|Macintosh/;
const SHORT = { weekday: "short", day: "numeric", month: "short" };

const PLAYER = {
  yt: id => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`,
  vimeo: id => `https://player.vimeo.com/video/${id}?autoplay=1&playsinline=1`,
  tiktok: id => `https://www.tiktok.com/player/v1/${id}?autoplay=1&rel=0`,
  spotify: id => `https://open.spotify.com/embed/${id}`,
  mp4: id => id,
  bunny: id => `https://player.mediadelivery.net/embed/${id}?autoplay=true&muted=false`,
};
const Clip = ({ sound, title }) => (sound.site === "mp4"
  ? <video className="clip" src={sound.id} title={title} controls autoPlay playsInline />
  : <iframe className={`clip ${sound.site}`} src={PLAYER[sound.site](sound.id)} title={title} allowFullScreen
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" />);

export default function Sheet({ ev, onClose, verdict }) {
  const { events, scores, prefs, act, note, setGot, toast, setVenue, removeCustom, open, find, now, t, lang } = useApp();
  const ref = useRef(null), body = useRef(null);
  const reason = useReason(ev);
  useEffect(() => { const d = ref.current; if (!d.open) d.showModal(); body.current.focus({ preventScroll: true }); return () => d.close(); }, []);
  const [clip, setClip] = useState(null);         // id of the event whose clip is showing
  useEffect(() => { body.current?.scrollTo(0, 0); setClip(takeClip(ev.id) ? ev.id : null); }, [ev.id]);
  const sound = ev.artist?.preview ? null : ev.sound;
  // Reading about it for a few seconds is a small sign of interest.
  useEffect(() => { const id = setTimeout(() => note(ev, "look"), 5000); return () => clearTimeout(id); }, [ev.id]);     // eslint-disable-line

  const { dates, like } = useMemo(() => {
    const k = seriesKey(ev), live = events.filter(e => nightOf(e) >= now && e.id !== ev.id);
    const gap = e => Math.abs(diffDays(e.date, ev.date)) + (e.venue === ev.venue ? 0 : 3);
    return {
      dates: live.filter(e => seriesKey(e) === k).slice(0, 12),
      like: live.filter(e => seriesKey(e) !== k && scores.get(e.id).score > -50 && ((ev.venue && e.venue === ev.venue) || (e.style === ev.style && scores.get(e.id).score > PICK)))
        .sort((a, b) => gap(a) - gap(b)).slice(0, 5),
    };
  }, [ev, events, scores, now]);

  // Opened from the swipe deck: decide right here, and the card behind flies off.
  const judging = verdict.current?.id === ev.id;
  const decide = v => { const { answer } = verdict.current; onClose(); setTimeout(() => answer(v), 160); };

  const saved = !!prefs.saved[ev.id], fav = prefs.favs.includes(ev.venue), p = price(ev, t);
  const url = ev.ticket || ev.link, who = peopleOf(ev);
  const share = async () => {
    note(ev, "share");
    const link = `${location.origin}/#/e/${ev.id}`;
    const text = [ev.title, ev.venue, fmt(nightOf(ev), lang, SHORT), ev.start].filter(Boolean).join(" · ");
    try {
      if (navigator.share) await navigator.share({ title: ev.title, text, url: link });
      else { await navigator.clipboard.writeText(`${text}\n${link}`); toast({ text: t.copied }); }
    } catch { /* share menu closed */ }
  };

  return (
    <dialog className={`sheet s-${ev.style} ${judging ? "judging" : ""}`} ref={ref} aria-label={ev.title}
      onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => e.target === ref.current && onClose()}>
      <div className="sheetbody" ref={body} tabIndex={-1}>
        <button className="iconbtn closer" onClick={onClose} aria-label={t.close}><Icon n="x" /></button>
        {clip === ev.id && PLAYER[sound?.site]
          ? <Clip sound={sound} title={sound.track || t.watch} />
          : <Art key={ev.id} ev={ev} big />}
        <div className="sheetmain">
          <p className="when"><b>{fmt(nightOf(ev), lang, { weekday: "long", day: "numeric", month: "long" })}</b>
            <b><bdi>{ev.start}{ev.end && ev.end !== ev.start ? `–${ev.end}` : ""}</bdi></b>{p && <span>{p}</span>}</p>
          <h2 dir="auto">{ev.title}</h2>
          <p className="where"><bdi>{ev.venue}</bdi>{ev.hood && ev.hood !== ev.venue && <span> · {ev.hood}</span>}</p>
          <p className="tags"><span className="tag">{styleName(ev.style, lang)}</span>{ev.artist?.genre && <span>{ev.artist.genre}</span>}{reason && reason !== ev.artist?.genre && <span className="why"><bdi>{reason}</bdi></span>}</p>

          <div className="cta">
            {url && <a className="btn" href={url} target="_blank" rel="noopener noreferrer" onClick={() => note(ev, "open")}>{ev.ticket ? t.tickets : t.more}</a>}
            <button className={`btn ghost ${saved ? "on" : ""}`} aria-pressed={saved} onClick={() => { act(ev, "save"); if (judging && !saved) decide(1); }}><Icon n={judging ? "mine" : "heart"} fill={saved} />{saved ? t.saved : t.save}</button>
          </div>
          {!judging && !ev.mine && (saved || prefs.got?.[ev.id]) && <button className="btn ghost gotbtn" aria-pressed={!!prefs.got?.[ev.id]} onClick={() => setGot(ev, !prefs.got?.[ev.id])}>{prefs.got?.[ev.id] ? t.gotOn : t.gotIt}</button>}
          {clip !== ev.id && <Listen ev={ev} label onClip={() => { setClip(ev.id); body.current.scrollTo({ top: 0, behavior: "smooth" }); }} />}
          {ev.artist?.preview && <p className="fine">{t.preview}{ev.artist.url && <> · <a href={ev.artist.url} target="_blank" rel="noopener noreferrer"><bdi>{ev.artist.track}</bdi></a></>}</p>}
          {sound && <p className="fine">{sound.kind === "clip" ? (sound.site === "dm" ? t.clipDm : t.clipNote[sound.note] || t.clipFrom) : sound.kind === "vibe" ? t.vibeNote : t.preview}{sound.track && <> · <a href={sound.url} target="_blank" rel="noopener noreferrer"><bdi>{sound.track}</bdi></a></>}</p>}

          {!judging && <AskFriends key={ev.id} option={pack(ev)} onDone={() => note(ev, "share")} />}

          {!judging && <Why id={ev.id} />}

          {ev.description && <p className="desc" dir="auto">{ev.description}</p>}

          {who.length > 0 && <section className="who"><h3>{t.whoIn}</h3><div className="datechips">
            {who.slice(0, 24).map(n => <button key={n} onClick={() => find(n)}><bdi>{prefs.people.includes(n) && "★ "}{n}</bdi></button>)}</div></section>}

          <ul className="tools">
            <li>{APPLE.test(navigator.userAgent)
              ? <button onClick={() => { note(ev, "cal"); downloadIcs([ev], `fomo-${ev.id}`); }}><Icon n="cal" />{t.addCal}</button>
              : <a href={googleUrl(ev)} target="_blank" rel="noopener noreferrer" onClick={() => note(ev, "cal")}><Icon n="cal" />{t.addCal}</a>}</li>
            {ev.venue && <li><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.venue + " תל אביב")}`} target="_blank" rel="noopener noreferrer"><Icon n="pin" />{t.map}</a></li>}
            {!ev.mine && <li><button onClick={share}><Icon n="share" />{t.share}</button></li>}
            {ev.mine
              ? <li><button onClick={() => { onClose(); removeCustom(ev); }}><Icon n="x" />{t.remove}</button></li>
              : !judging && <li><button onClick={() => { onClose(); act(ev, "nope"); }}><Icon n="x" />{t.nope}</button></li>}
          </ul>

          {ev.venue && !ev.mine && (
            <div className="venueacts">
              <button aria-pressed={fav} onClick={() => setVenue(ev.venue, fav ? null : "fav")}><bdi>{fav ? t.unfav(ev.venue) : t.favVenue(ev.venue)}</bdi></button>
              {!fav && <button onClick={() => { setVenue(ev.venue, "hide"); judging ? decide(0) : onClose(); }}><bdi>{t.hideVenue(ev.venue)}</bdi></button>}
            </div>
          )}

          {dates.length > 0 && <section><h3>{t.otherDates}</h3><div className="datechips">
            {dates.map(d => <button key={d.id} onClick={() => open(d)}>{fmt(nightOf(d), lang, SHORT)} · {d.start}</button>)}</div></section>}
          {like.length > 0 && <section><h3>{t.similar}</h3><Rows list={like} withDate /></section>}
        </div>
        {judging && (
          <div className="swipebtns verdict" dir="ltr">
            <button className="round never" onClick={() => decide(-2)} aria-label={t.superNope} title={t.superNope}><Icon n="ban" size={24} /></button>
            <button className="round no" onClick={() => decide(-1)} aria-label={t.notInto} title={t.notInto}><Icon n="x" size={26} /></button>
            <button className="quietbtn" onClick={() => decide(0)}>{t.skip}</button>
            <button className="round yes" onClick={() => decide(1)} aria-label={t.into} title={t.into}><Icon n="heart" size={26} /></button>
            <button className="round super" onClick={() => decide(2)} aria-label={t.superLike} title={t.superLike}><Icon n="star" size={24} fill /></button>
          </div>
        )}
      </div>
      <Toast quiet={ev.id} />
    </dialog>
  );
}
