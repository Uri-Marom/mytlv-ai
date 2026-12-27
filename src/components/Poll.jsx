import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../ctx.js";
import { answer, indexOf, readAsk } from "../lib/ask.js";
import { findPlaces } from "../lib/around.js";
import { downloadIcs } from "../lib/calendar.js";
import { fmt, longGone, nightOf, synopsis, weekendOf } from "../lib/dates.js";

import { FINALISTS, POLL_ID, cleanOption, leaders, mine, optionKey, pack, packPlace, ranked, withVote } from "../lib/poll.js";
import { Art, Listen, price } from "./Event.jsx";
import Icon from "./Icon.jsx";

const fresh = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");
const SAY = { "too many": "pollMany", gone: "pollGone", link: "badLink" };
const send = (me, body) => fetch("/api/polls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, key: me.key, name: me.name }) })
  .then(async r => { const d = await r.json().catch(() => null); if (!r.ok || !d) throw new Error(SAY[d?.error] || "pollFail"); return d; }, () => { throw new Error("pollFail"); });

/** Who this device is in polls: a secret, and a name once given. */
function useMe() {
  const { prefs, setPrefs } = useApp();
  const [me] = useState(() => prefs.me || { key: fresh(), name: "" });
  useEffect(() => { if (!prefs.me) setPrefs(p => (p.me ? p : { ...p, me })); }, []);      // eslint-disable-line
  return [prefs.me || me, name => { const next = { ...(prefs.me || me), name: name.trim().slice(0, 30) }; setPrefs(p => ({ ...p, me: next })); return next; }];
}
const remember = (setPrefs, poll) => setPrefs(p => (p.polls?.[poll.id]?.title === poll.title ? p : { ...p, polls: { ...p.polls, [poll.id]: { title: poll.title, t: Date.now() } } }));
const myPolls = prefs => Object.entries(prefs.polls || {}).sort((a, b) => b[1].t - a[1].t);

export function useShare() {
  const { t, toast } = useApp();
  return async poll => {
    const url = `${location.origin}/p/${poll.id}`, text = t.pollShareText(poll.title, poll.options.filter(o => !o.cut).length);
    try {
      if (navigator.share) await navigator.share({ title: poll.title, text, url });
      else { await navigator.clipboard.writeText(`${text}\n${url}`); toast({ text: t.copied }); }
    } catch { /* share menu closed */ }
  };
}

/** On an event or a place: put it to a vote, in a new poll or one that is open. */
export function AskFriends({ option, onDone, leave }) {
  const { prefs, setPrefs, toast, t } = useApp();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [me] = useMe();
  const polls = myPolls(prefs).slice(0, 4), draft = prefs.draft?.options || [];
  const start = () => { onDone?.(); leave?.(); setPrefs(p => ({ ...p, draft: { title: "", ...p.draft, options: join(p.draft?.options, option) } })); location.hash = "#/poll"; scrollTo(0, 0); };
  const put = async (id, title) => {
    if (!me.name) { leave?.(); setPrefs(p => ({ ...p, bring: { id, option } })); location.hash = `#/poll/${id}`; return; }
    setBusy(true);
    try { await send(me, { do: "add", id, option }); onDone?.(); setOpen(false); toast({ text: t.pollIn(title), actions: [{ label: t.pollSee, run: () => { leave?.(); location.hash = `#/poll/${id}`; scrollTo(0, 0); } }] }); }
    catch (e) { toast({ text: t[e.message] }); }
    setBusy(false);
  };
  return (
    <div className="askfriends">
      <button className="btn ghost" aria-expanded={polls.length ? open : undefined} onClick={() => (polls.length ? setOpen(o => !o) : start())}><Icon n="poll" />{t.pollAsk}</button>
      {open && <ul>{polls.map(([id, p]) => <li key={id}><button disabled={busy} onClick={() => put(id, p.title)}><Icon n="plus" size={16} /><bdi>{t.pollAddTo(p.title)}</bdi></button></li>)}
        <li><button onClick={start}><Icon n="plus" size={16} />{draft.length ? t.pollAddDraft(draft.length) : t.pollNew}</button></li></ul>}
    </div>);
}
const join = (list = [], o) => (list.some(x => optionKey(x) === optionKey(o)) ? list : [...list, o]);

/** In Mine: the polls this device made or voted in. */
export function MyPolls() {
  const { prefs, setPrefs, t } = useApp(), polls = myPolls(prefs);
  return (
    <section className="mypolls">
      <a className="addmore" href="#/poll"><b>{t.pollMine}</b><span>{t.pollMineSub}</span></a>
      {polls.length > 0 && <ul className="found">{polls.map(([id, p]) => <li key={id}><a className="foundname" href={`#/poll/${id}`}><b><bdi>{p.title}</bdi></b></a>
        <button className="iconbtn" aria-label={`${t.pollForget}: ${p.title}`} title={t.pollForget} onClick={() => setPrefs(x => { const { [id]: _, ...polls } = x.polls; return { ...x, polls }; })}><Icon n="x" size={14} /></button></li>)}</ul>}
    </section>);
}

const whenOf = (o, lang) => [o.date && fmt(nightOf(o), lang, { weekday: "short", day: "numeric", month: "short" }), o.start].filter(Boolean).join(" · ");

/** Find something to put in the poll: a search over everything, their saved nights, or typed by hand. */
function Picker({ has, onAdd, guest }) {
  const { events, prefs, around, picksFor, now, t, lang } = useApp();
  const [q, setQ] = useState(""), [own, setOwn] = useState(false), [f, setF] = useState({ title: "", venue: "", date: "", start: "", link: "" }), [err, setErr] = useState(null);
  const live = useMemo(() => events.filter(e => nightOf(e) >= now && !longGone(e, now)), [events, now]);
  const index = useMemo(() => indexOf(live), [live]);
  const ask = useMemo(() => readAsk(q, index, now), [q, index, now]), { hits, none } = useMemo(() => answer(ask, index), [ask, index]);
  const saved = useMemo(() => live.filter(e => prefs.saved[e.id]).sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1)), [live, prefs.saved]);
  const picks = useMemo(() => weekendOf(now).flatMap(d => picksFor(d).filter(e => !longGone(e, now)).slice(0, 4)), [picksFor, now]);
  const places = q.trim() ? ask.alts.flatMap(a => findPlaces(a, around?.places || [])) : [];
  const Item = ({ o }) => { const on = has.has(optionKey(o)); return (
    <li><button className="pickrow" disabled={on} onClick={() => onAdd(o)}><span><strong dir="auto">{o.title}</strong><small><bdi>{[whenOf(o, lang), o.venue].filter(Boolean).join(" · ")}</bdi></small></span>
      <i>{on ? "✓" : <Icon n="plus" size={18} />}<em className="vh">{on ? t.pollAdded : t.pollAdd}</em></i></button></li>); };
  const List = ({ head, list }) => list.length > 0 && <><h3>{head}</h3><ul className="picklist">{list.map(o => <Item key={optionKey(o)} o={o} />)}</ul></>;
  const set = k => e => { setErr(null); setF({ ...f, [k]: e.target.value }); };
  const submit = e => {
    e.preventDefault(); e.stopPropagation();
    const o = cleanOption({ ...f, date: f.date || null });
    if (o.error) return setErr(o.error === "link" ? "badLink" : "needOne");
    onAdd(o); setF({ title: "", venue: "", date: "", start: "", link: "" }); setOwn(false);
  };
  return (
    <div className="picker">
      <div className="searchbar"><Icon n="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t.pollAddQ} aria-label={t.pollAdd} dir="auto" enterKeyHint="search" />{q && <button type="button" className="iconbtn" aria-label={t.close} onClick={() => setQ("")}><Icon n="x" size={16} /></button>}</div>
      {q.trim() ? <>
        {places.length > 0 && <ul className="picklist">{places.map(p => <Item key={p.id} o={packPlace(p)} />)}</ul>}
        {hits.length > 0 && <ul className="picklist">{hits.slice(0, 30).map(e => <Item key={e.id} o={pack(e)} />)}</ul>}
        {none.filter(x => x.next.length).map(x => <List key={x.what} head={t.noneThat(x.what)} list={x.next.map(pack)} />)}
        {!hits.length && !places.length && !none.some(x => x.next.length) && <p className="hint">{t.searchNone(q)}</p>}
      </> : <><List head={t.pollSaved} list={saved.slice(0, 12).map(pack)} />{!guest && <List head={t.pollPicks} list={picks.filter(e => !prefs.saved[e.id]).slice(0, 8).map(pack)} />}</>}
      {own ? <form className="spot" onSubmit={submit}>
        <label>{t.pollOwnT}<input required value={f.title} onChange={set("title")} dir="auto" maxLength={140} /></label>
        <label>{t.pollOwnW}<input value={f.venue} onChange={set("venue")} dir="auto" maxLength={100} /></label>
        <label>{t.pollOwnD}<input type="date" min={now} value={f.date} onChange={set("date")} /></label>
        <label>{t.pollOwnH}<input type="time" value={f.start} onChange={set("start")} /></label>
        <label className="wide">{t.pollOwnL}<input inputMode="url" autoCapitalize="none" autoCorrect="off" value={f.link} onChange={set("link")} placeholder="https://" dir="ltr" /></label>
        {err && <p className="wide err" role="alert">{t[err]}</p>}
        <button className="btn">{t.pollAdd}</button>
      </form> : <button type="button" className="quietbtn" onClick={() => { setOwn(true); if (q.trim() && !hits.length) setF({ ...f, title: q.trim() }); }}>{t.pollOwn}</button>}
    </div>);
}

function NewPoll() {
  const { prefs, setPrefs, t, lang } = useApp();
  const [me, setName] = useMe(), [who, setWho] = useState(me.name), [busy, setBusy] = useState(false), [err, setErr] = useState(null), share = useShare();
  const d = prefs.draft || { title: "", options: [] }, set = x => { setErr(null); setPrefs(p => ({ ...p, draft: { title: "", options: [], ...p.draft, ...(typeof x === "function" ? x(p.draft || { options: [] }) : x) } })); };
  const submit = async e => {
    e.preventDefault(); setBusy(true);
    try {
      const poll = await send(setName(who), { do: "new", title: d.title.trim() || t.pollT, options: d.options });
      remember(setPrefs, poll); setPrefs(p => ({ ...p, draft: null }));
      location.hash = `#/poll/${poll.id}`; scrollTo(0, 0);
      await share(poll);
    } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <main className="poll">
      <header className="dayhead"><h1>{t.pollT}</h1><p>{t.pollNewSub}</p></header>
      <form className="spot" onSubmit={submit}>
        <label>{t.pollName}<input value={d.title} onChange={e => set({ title: e.target.value })} placeholder={t.pollNameEg} dir="auto" maxLength={80} /></label>
        <label>{t.pollYou}<input required value={who} onChange={e => setWho(e.target.value)} dir="auto" maxLength={30} autoComplete="given-name" /></label>
        <div className="wide"><h2>{t.pollOpts(d.options.length)}</h2>
          {d.options.length ? <ul className="picklist">{d.options.map(o => <li key={optionKey(o)} className="pickrow"><span><strong dir="auto">{o.title}</strong><small><bdi>{[whenOf(o, lang), o.venue].filter(Boolean).join(" · ")}</bdi></small></span>
            <button type="button" className="iconbtn" aria-label={`${t.remove}: ${o.title}`} onClick={() => set(x => ({ options: x.options.filter(y => optionKey(y) !== optionKey(o)) }))}><Icon n="x" size={16} /></button></li>)}</ul> : <p className="hint">{t.pollNoOpts}</p>}</div>
        {err && <p className="wide err" role="alert">{t[err]}</p>}
        <button className="btn" disabled={busy || !d.options.length || !who.trim()}><Icon n="share" size={18} />{t.pollGo}</button>
      </form>
      <section className="rest"><h2>{t.pollAdd}</h2><Picker has={new Set(d.options.map(optionKey))} onAdd={o => set(x => ({ options: join(x.options, o) }))} /></section>
    </main>);
}

/** Asked once, on the first vote. */
function WhoAreYou({ label, start, onName, onClose }) {
  const { t } = useApp(), ref = useRef(null), [name, setName] = useState(start);
  useEffect(() => { const d = ref.current; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return (
    <dialog className="sheet whodlg" ref={ref} aria-label={t.pollWho} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => e.target === ref.current && onClose()}>
      <form className="sheetmain" onSubmit={e => { e.preventDefault(); if (name.trim()) onName(name); }}>
        <h2>{t.pollWho}</h2><p>{t.pollWhoSub}</p>
        <input autoFocus value={name} onChange={e => setName(e.target.value)} aria-label={t.pollYou} dir="auto" maxLength={30} autoComplete="given-name" enterKeyHint="go" />
        <div className="btns"><button className="btn" disabled={!name.trim()}>{label}</button><button type="button" className="quietbtn" onClick={onClose}>{t.close}</button></div>
      </form>
    </dialog>);
}

/** One option: everything needed to decide, and + or −. */
function Option({ o, poll, live, lead, level, onVote, onCut, onChoose, names }) {
  const { open, showPlace, around, t, lang } = useApp();
  const ev = live || { ...o.ev, id: o.ev.ref || `poll-${o.id}`, tags: [], style: o.ev.style || "talks", hood: null }, v = mine(poll, o), url = ev.ticket || ev.link, p = price(ev, t), about = synopsis({ ...ev, description: ev.description || o.ev.about }) || o.ev.about;
  const place = o.ev.place && around?.places?.some(x => x.id === o.ev.ref), more = live ? () => open(live) : place ? () => showPlace(o.ev.ref) : null, chosen = poll.chosen === o.id;
  const body = <><p className="when"><b>{whenOf(ev, lang)}</b>{p && <span>{p}</span>}</p><h3 dir="auto">{ev.title}</h3>{ev.venue && <p className="where"><bdi>{ev.venue}</bdi></p>}{about && <p className="optabout" dir="auto">{about}</p>}</>;
  return (
    <li className={`opt s-${ev.style} ${lead || chosen ? "lead1" : ""} ${v ? "voted" : ""}`}>
      <div className="optmain">
        <div className="optart"><Art ev={ev} />{live && <Listen ev={live} />}</div>
        {more ? <button className="opttext" onClick={more}>{body}</button> : url ? <a className="opttext" href={url} target="_blank" rel="noopener noreferrer">{body}</a> : <div className="opttext">{body}</div>}
        {(lead || chosen) && <span className="hl optlead">{chosen ? t.pollChosen : level ? t.pollLevel : t.pollLead}</span>}
      </div>
      <div className="votes" role="group" aria-label={ev.title}>
        <button className="plus" aria-pressed={v > 0} aria-label={`${t.pollPlus}: ${o.yes.length}`} onClick={() => onVote(o, v > 0 ? 0 : 1)}><Icon n="plus" size={22} /><b>{o.yes.length}</b></button>
        <button className="minus" aria-pressed={v < 0} aria-label={`${t.pollMinus}: ${o.no.length}`} onClick={() => onVote(o, v < 0 ? 0 : -1)}><Icon n="minus" size={22} /><b>{o.no.length}</b></button>
      </div>
      <div className="optfoot"><p className="votenames">{o.yes.length > 0 && <span>+ <bdi>{names(o.yes)}</bdi></span>}{o.no.length > 0 && <span>− <bdi>{names(o.no)}</bdi></span>}</p>
      {(poll.owner || (poll.me != null && o.by === poll.me)) && <div className="optown">
        {poll.owner && (lead || poll.final || chosen) && <button className="quietbtn" onClick={() => onChoose(chosen ? null : o.id)}>{chosen ? t.pollUnpick : t.pollPick}</button>}
        {!chosen && <button className="quietbtn" onClick={() => onCut(o, true)}>{t.pollDrop}</button>}</div>}</div>
    </li>);
}

function Vote({ id, guest }) {
  const { events, prefs, setPrefs, toast, go, t, lang } = useApp();
  const [me, setName] = useMe(), [poll, setPoll] = useState(null), [bad, setBad] = useState(null), [asking, setAsking] = useState(null), [adding, setAdding] = useState(false);
  const share = useShare(), writes = useRef(0), busy = useRef(0), alive = useRef(Date.now()), chain = useRef(Promise.resolve());

  const load = useCallback(async () => {
    const at = writes.current;
    try {
      const r = await fetch(`/api/polls?id=${id}`, { headers: { "X-Voter": me.key } });
      if (r.status === 404) return setBad("gone");
      if (!r.ok) throw 0;
      const d = await r.json();
      // An answer from before a vote made here would take that vote back for a moment.
      if (at === writes.current && !busy.current) setPoll(d);
      setBad(null);
    } catch { setBad("stale"); }
  }, [id, me.key]);
  useEffect(() => { load(); }, [load]);
  // Others are voting too: look every 8 seconds while someone is looking, for ten minutes after the last touch.
  useEffect(() => {
    const look = () => { if (!document.hidden && !busy.current && Date.now() - alive.current < 6e5) load(); }, wake = () => { if (!document.hidden) { alive.current = Date.now(); look(); } }, touch = () => { alive.current = Date.now(); };
    const n = setInterval(look, 8000);
    document.addEventListener("visibilitychange", wake); addEventListener("pointerdown", touch);
    return () => { clearInterval(n); document.removeEventListener("visibilitychange", wake); removeEventListener("pointerdown", touch); };
  }, [load]);
  useEffect(() => { if (poll) remember(setPrefs, poll); }, [poll?.id, poll?.title]);      // eslint-disable-line

  /** Show it at once, save it in order, then show what the server says. */
  const save = (body, who = me, guess) => {
    writes.current++; busy.current++;
    if (guess) setPoll(guess);
    chain.current = chain.current.then(() => send(who, { ...body, id })).then(d => { busy.current--; if (!busy.current) setPoll(d); return true; },
      e => { busy.current--; toast({ text: t[e.message] || t.pollFail }); load(); return false; });
    return chain.current;
  };
  const named = (label, run) => (me.name ? run(me) : setAsking({ label, run }));
  const vote = (o, v) => named(t.pollWhoGo, who => save({ do: "vote", option: o.id, v }, who, p => withVote(p, o.id, v)));
  const add = option => named(t.pollWhoAdd, async who => { if (await save({ do: "add", option }, who)) toast({ text: t.pollIn(poll.title) }); });
  // Came here with something in hand, but without a name yet.
  useEffect(() => { const b = prefs.bring; if (poll && b?.id === id) { setPrefs(p => ({ ...p, bring: undefined })); add(b.option); } }, [!!poll]);      // eslint-disable-line

  // Best first when it opens; after that nothing jumps under a finger. New ones go last.
  const order = useRef([]);
  if (poll && !order.current.length) order.current = ranked(poll.options).map(o => o.id);
  if (bad === "gone" || !POLL_ID.test(id)) return <main className="empty"><h2>{t.pollGone}</h2><button className="btn" onClick={() => go("poll")}>{t.pollNew}</button></main>;
  if (!poll) return <main className="empty loading"><h2>{bad ? t.pollStale : t.pollLoad}</h2></main>;
  for (const o of poll.options) if (!order.current.includes(o.id)) order.current.push(o.id);

  const list = order.current.map(i => poll.options.find(o => o.id === i)).filter(Boolean), chosen = list.find(o => o.id === poll.chosen);
  const on = list.filter(o => !o.cut && o !== chosen), out = list.filter(o => o.cut), lead = poll.voters.length > 1 && !chosen ? leaders(poll.options) : [], left = list.filter(o => !o.cut && !mine(poll, o)).length;
  const nameOf = i => (i === (poll.me ?? 0) ? me.name || t.pollYou : poll.voters.find(x => x.id === i)?.name), names = l => l.map(nameOf).filter(Boolean).join(", ");
  const voted = poll.voters.filter(x => poll.options.some(o => o.yes.includes(x.id) || o.no.includes(x.id)));
  const find = o => (o.ev.ref && !o.ev.place ? events.find(e => String(e.id) === o.ev.ref) : null);
  const card = o => <Option key={o.id} o={o} poll={poll} live={find(o)} lead={lead.includes(o.id)} level={lead.length > 1} names={names} onVote={vote}
    onCut={(o, on) => save({ do: "cut", option: o.id, on })} onChoose={option => save({ do: "choose", option })} />;
  return (
    <main className="poll">
      <header className="dayhead"><h1 dir="auto">{poll.title}</h1>
        <p>{poll.final && <span className="hl">{t.pollFinalOn}</span>}<span aria-live="polite">{left ? t.pollLeft(left) : t.pollDone}</span>{voted.length > 0 ? <span>{t.pollVoted} <bdi>{voted.map(x => x.name).join(", ")}</bdi></span> : <span>{t.pollFirst}</span>}{bad === "stale" && <span role="status">{t.pollStale}</span>}</p></header>
      <div className="pollbar"><button className="btn" onClick={() => share(poll)}><Icon n="share" size={18} />{t.pollShare}</button>
        <button className="btn ghost" aria-expanded={adding} onClick={() => setAdding(a => !a)}><Icon n={adding ? "x" : "plus"} size={18} />{adding ? t.close : t.pollAdd}</button></div>
      {adding && <Picker guest={guest} has={new Set(poll.options.filter(o => !o.cut).map(o => optionKey(o.ev)))} onAdd={add} />}
      {chosen && <><ul className="opts chosen">{card(chosen)}</ul>{chosen.ev.date && <button className="btn ghost" onClick={() => downloadIcs([find(chosen) || { ...chosen.ev, id: `poll-${chosen.id}` }])}><Icon n="cal" />{t.addCal}</button>}</>}
      <ul className="opts">{on.map(card)}</ul>
      {out.length > 0 && <details className="rest cutlist"><summary>{t.pollCut(out.length)}</summary><ul className="picklist">{out.map(o => <li key={o.id} className="pickrow"><span><strong dir="auto">{o.ev.title}</strong><small><bdi>{[whenOf(o.ev, lang), `+${o.yes.length} −${o.no.length}`].filter(Boolean).join(" · ")}</bdi></small></span>
        <button className="btn ghost" onClick={() => named(t.bringBack, who => save({ do: "cut", option: o.id, on: false }, who))}>{t.bringBack}</button></li>)}</ul></details>}
      {poll.owner && !chosen && (poll.final ? <button className="quietbtn" onClick={() => save({ do: "final", on: false })}>{t.pollReopen}</button>
        : on.length > FINALISTS && <div className="finalgo"><button className="btn ghost" onClick={() => save({ do: "final", on: true })}>{t.pollFinal}</button><p>{t.pollFinalSub}</p></div>)}
      {me.name && <p className="fine"><bdi>{t.pollAs(me.name)}</bdi> <button className="quietbtn" onClick={() => setAsking({ label: t.pollRename, run: who => { const mineOne = poll.options.find(o => mine(poll, o)); if (mineOne) save({ do: "vote", option: mineOne.id, v: mine(poll, mineOne) }, who); } })}>{t.pollRename}</button></p>}
      {guest && <button className="addmore" onClick={() => go("days")}><b>{t.pollWhat}</b><span>FOMO</span></button>}
      {asking && <WhoAreYou label={asking.label} start={me.name} onClose={() => setAsking(null)} onName={n => { const who = setName(n); setAsking(null); asking.run(who); }} />}
    </main>);
}

export default function Poll({ id, guest }) { return id ? <Vote id={id} guest={guest} /> : <NewPoll />; }
