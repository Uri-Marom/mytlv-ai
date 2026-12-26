import { useMemo } from "react";
import { useApp } from "../ctx.js";
import { pickTop, seriesKey, PICK } from "../lib/taste.js";
import { nightOf, diffDays, weekendOf, fmt } from "../lib/dates.js";
import { peopleOf } from "../lib/people.js";
import { Poster, Row } from "./Event.jsx";

const Strip = ({ title, sub, events }) => events.length > 0 && (
  <section className="strip">
    <h2>{title}</h2><p>{sub}</p>
    <div className="reel">{events.map(e => <Poster key={e.id} ev={e} withDate />)}</div>
  </section>
);

export default function Radar() {
  const { events, scores, prefs, now, t, lang, open, lastSeen } = useApp();
  const s = useMemo(() => {
    const live = events.filter(e => nightOf(e) >= now).sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1));
    const we = weekendOf(now), d = e => diffDays(nightOf(e), now);
    const used = new Set();
    const take = (list, n) => {
      const out = pickTop(list.filter(e => !used.has(seriesKey(e))), scores, n);
      out.forEach(e => used.add(seriesKey(e)));
      return out;
    };
    return {
      soon: live.filter(e => prefs.saved[e.id] && d(e) <= 3),
      fresh: lastSeen ? take(live.filter(e => e.added && Date.parse(e.added) > lastSeen), 10) : [],
      weekend: take(live.filter(e => we.includes(nightOf(e))), 10),
      ahead: take(live.filter(e => d(e) > 7 && d(e) <= 90 && !we.includes(nightOf(e))), 12).sort((a, b) => (a.date < b.date ? -1 : 1)),
      venues: prefs.favs.map(v => ({ v, next: live.find(e => e.venue === v && scores.get(e.id).score > PICK) }))
        .sort((a, b) => ((a.next?.date || "9") < (b.next?.date || "9") ? -1 : 1)),
      people: prefs.people.map(v => ({ v, next: live.find(e => peopleOf(e).includes(v)) }))
        .sort((a, b) => ((a.next?.date || "9") < (b.next?.date || "9") ? -1 : 1)),
    };
  }, [events, scores, prefs.saved, prefs.favs, prefs.people, now, lastSeen]);

  return (
    <main className="radar">
      <header className="dayhead"><h1>{t.radar}</h1></header>
      {s.soon.length > 0 && <section className="rest"><h2>{t.soon}</h2><p>{t.soonSub}</p>
        <ul className="rows">{s.soon.map(e => <Row key={e.id} ev={e} withDate />)}</ul></section>}
      <Strip title={t.fresh} sub={t.freshSub} events={s.fresh} />
      <Strip title={t.weekend} sub={t.weekendSub} events={s.weekend} />
      <Strip title={t.ahead} sub={t.aheadSub} events={s.ahead} />
      {[[t.yourPeople, t.yourPeopleSub, s.people], [t.yours, t.yoursSub, s.venues]].map(([title, sub, list]) => list.length > 0 && (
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
    </main>
  );
}
