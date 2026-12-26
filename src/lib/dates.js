// Everything is in the city's own time, whatever the phone's clock says.
export const CITY = { id: "tlv", tz: "Asia/Jerusalem", en: "Tel Aviv", he: "תל אביב" };

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: CITY.tz, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function cityNow(at = new Date()) {
  const p = Object.fromEntries(parts.formatToParts(at).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function addDays(iso, n) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const diffDays = (a, b) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 864e5);
export const dow = iso => new Date(iso + "T12:00:00Z").getUTCDay();   // Sun = 0

/** Tonight runs until 6am. */
export function today(at) {
  const n = cityNow(at);
  return n.time < "06:00" ? addDays(n.date, -1) : n.date;
}

/** The night an event belongs to: a 01:00 set is part of the previous evening. */
export const nightOf = ev => (ev.start && ev.start < "06:00" ? addDays(ev.date, -1) : ev.date);

/** Tonight, things that began over an hour ago. */
export function longGone(ev, now, { date, time } = cityNow()) {
  const hourAgo = `${String(Math.max(0, +time.slice(0, 2) - 1)).padStart(2, "0")}${time.slice(2)}`;
  return !!ev.start && nightOf(ev) === now && (date > now ? ev.date === now || ev.start < hourAgo : ev.date === now && ev.start < hourAgo);
}

const TIMES = /^\d\d:\d\d(?: \/ \d\d:\d\d)+$/;
/** A film is listed once a day, at its evening showing, with all of them on the first line. Once that one has begun, it is the next one's. */
export function nextShowing(ev, now, { date, time } = cityNow()) {
  if (ev.date !== now || date !== now || !ev.start || ev.start >= time) return ev;
  const line = (ev.description || "").split("\n")[0].trim(), next = TIMES.test(line) && line.split(" / ").find(x => x >= time);
  return next ? { ...ev, start: next, ticket: ev.link || ev.ticket } : ev;      // the ticket link was for the other showing
}

/** What a film is about, for a list: without the times, running time and credits around it. "" when nobody says. */
export function synopsis(ev) {
  const lines = (ev.description || "").split("\n").map(x => x.trim()), text = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
  if (text.length < 40 || TIMES.test(text)) return "";
  const en = lines.map(x => x.match(/^\d+ דק׳ \| (.+)$/)?.[1]).find(Boolean), own = `${ev.title} | `;
  // Its English name on a line of its own: in front of Hebrew it would turn the whole text around.
  return [en, text.startsWith(own) ? text.slice(own.length).replace(/^([A-Za-z0-9][^א-ת]*?)\s+(?=[א-ת"״])/, "$1\n") : text].filter(Boolean).join("\n");
}

/** Sort key within a night: 01:00 comes after 23:00. */
export function sortTime(ev) {
  if (!ev.start) return "99:99";
  return ev.start < "06:00" ? `${+ev.start.slice(0, 2) + 24}${ev.start.slice(2)}` : ev.start;
}

/** Weekend here is Thursday to Saturday. */
export const isWeekend = iso => [4, 5, 6].includes(dow(iso));

export function weekendOf(now) {
  const d = dow(now);
  const start = d === 5 || d === 6 ? now : addDays(now, (4 - d + 7) % 7);
  const out = [];
  for (let x = start; isWeekend(x); x = addDays(x, 1)) { out.push(x); if (dow(x) === 6) break; }
  return out;
}

export function fmt(iso, lang, opts) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { timeZone: "UTC", ...opts });
}
