import { useEffect, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { canBook } from "../lib/around.js";
import { PICK } from "../lib/taste.js";
import { peopleOf } from "../lib/people.js";
import { nightOf, fmt } from "../lib/dates.js";
import { topicName } from "../lib/i18n.js";
import { FOLLOWABLE } from "../lib/follow.js";
import { Row, useReason } from "./Event.jsx";
import { Subjects, Tables, useTopic } from "./Follow.jsx";
import Icon from "./Icon.jsx";

/** Tickets, and once they have them, a tick. */
function Buy({ ev }) {
  const { prefs, note, setGot, t } = useApp(), have = !!prefs.got?.[ev.id];
  return (
    <span className="buy">
      {!have && <a className="btn" href={ev.ticket || ev.link} target="_blank" rel="noopener noreferrer" onClick={() => note(ev, "open")}>{ev.ticket ? t.tickets : t.more}</a>}
      <button className="btn ghost" aria-pressed={have} onClick={() => setGot(ev, !have)}>{have ? t.gotOn : t.gotIt}</button>
    </span>);
}
function Item({ ev, why, isNew, quick, buy = true, away, mine }) {
  const { act, unsave, t, lang } = useApp(), reason = useReason(ev);
  const about = !why ? reason : why[0] === "back" ? t.whyBack : why[0] === "date" ? t.whyDate : why[0] === "topic" ? t.reason.topic(topicName(why[1], lang)) : why[0] === "subject" ? t.reason.topic(why[1]) : why[0] === "venue" ? null : t.reason.follow(why[1]);
  return <Row ev={ev} withDate word={mine && t.remove} onAway={away ? () => act(ev, "nope") : mine ? () => unsave(ev) : null} note={<>{isNew && <b className="newtag">{t.newTag}</b>}{about && <bdi>{about}</bdi>}{quick && <span className="quick">{t.sellsOut}</span>}</>}>{buy && <Buy ev={ev} />}</Row>;
}
function Part({ title, sub, children, n }) {
  return n > 0 && <section className="rest"><h2>{title}</h2><p>{sub}</p><ul className="rows">{children}</ul></section>;
}

/** Everything they would want to book, in the order it matters: just went on sale, wanted but no tickets yet, worth booking ahead. */
export default function Book() {
  const { book, around, events, scores, prefs, setPrefs, now, t, lang, open } = useApp(), flip = useTopic();
  const [since] = useState(prefs.bookSeen || 0), [more, setMore] = useState(false);
  useEffect(() => { setPrefs(p => ({ ...p, bookSeen: Date.now() })); }, []);     // eslint-disable-line
  // The order they arrived with: a swipe removes a row and moves nothing else.
  const seat = useRef(new Map()); for (const x of book.news) if (!seat.current.has(x.ev.id)) seat.current.set(x.ev.id, seat.current.size);
  const sorted = [...book.news].sort((a, b) => seat.current.get(a.ev.id) - seat.current.get(b.ev.id));
  const news = more ? sorted : sorted.slice(0, 8), ready = new Set(canBook(around?.moves || [], prefs.wait).map(m => m.id));
  const waits = Object.entries(prefs.wait || {}).filter(([id]) => !ready.has(id)).map(([, w]) => w.n);
  const live = events.filter(e => nightOf(e) >= now).sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1));
  const next = f => list => list.map(v => ({ v, next: live.find(e => f(e, v)) })).sort((a, b) => ((a.next?.date || "9") < (b.next?.date || "9") ? -1 : 1));
  const groups = [[t.yourPeople, t.yourPeopleSub, next((e, v) => peopleOf(e).includes(v))(prefs.people)], [t.yours, t.yoursSub, next((e, v) => e.venue === v && scores.get(e.id).score > PICK)(prefs.favs)]];
  return (
    <main className="book">
      <header className="dayhead"><h1>{t.book}</h1><p>{t.bookSub}</p></header>
      <Tables />
      <section className="rest"><h2>{t.onSale}</h2><p>{t.onSaleSub}{news.length > 0 && <span className="touchonly">. {t.swipeAway}</span>}</p>
        {news.length ? <ul className="rows">{news.map(x => <Item key={x.ev.id} ev={x.ev} why={x.why} isNew={x.t > since} quick={book.quick.has(x.ev.venue)} away />)}</ul> : <p className="hint">{t.onSaleNone}</p>}
        {book.news.length > news.length && <button className="btn ghost" onClick={() => setMore(true)}>{t.onSaleMore(book.news.length - news.length)}</button>}
      </section>
      <Part title={t.need} sub={t.needSub} n={book.need.length}>{book.need.map(e => <Item key={e.id} ev={e} quick={book.quick.has(e.venue)} mine />)}</Part>
      <Part title={t.soldT} sub={t.outSub} n={book.out.length}>{book.out.map(e => <Item key={e.id} ev={e} buy={false} mine />)}</Part>
      <Part title={t.ahead} sub={t.aheadSub} n={book.ahead.length}>{book.ahead.map(e => <Item key={e.id} ev={e} quick={book.quick.has(e.venue)} away />)}</Part>
      <Part title={t.gotT} sub={t.gotSub} n={book.got.length}>{book.got.map(e => <Item key={e.id} ev={e} />)}</Part>
      {waits.length > 0 && <section className="rest"><h2>{t.waitT}</h2><p>{waits.map((n, i) => <span key={n}>{i > 0 && " · "}<bdi>{n}</bdi></span>)}</p></section>}
      <section className="rest"><h2>{t.subjI}</h2><p>{t.subjSub}</p><Subjects /></section>
      <section className="rest follows"><h2>{t.kindsI}</h2><p>{t.kindsSub}</p>
        <div className="chips kinds">{FOLLOWABLE.map(id => <button key={id} aria-pressed={!!prefs.topics?.[id]} onClick={() => flip(id)}>{topicName(id, lang)}</button>)}</div></section>
      {groups.map(([title, sub, list]) => list.length > 0 && (
        <section className="rest yours" key={title}>
          <h2>{title}</h2><p>{sub}</p>
          <ul>{list.map(({ v, next }) => (
            <li key={v} className={next ? `s-${next.style}` : "quiet"}>
              {next ? (
                <button onClick={() => open(next)}>
                  <b><bdi>{v}</bdi></b><span dir="auto">{next.title}</span>
                  <em>{fmt(nightOf(next), lang, { weekday: "short", day: "numeric", month: "short" })} · {next.start}</em>
                </button>
              ) : <div><b><bdi>{v}</bdi></b><span>{t.quiet}</span></div>}
            </li>))}</ul>
        </section>
      ))}
    </main>);
}
