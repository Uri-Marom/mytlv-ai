import { addDays } from "./dates.js";

const stamp = (d, t) => d.replace(/-/g, "") + "T" + t.replace(":", "") + "00";

function span(ev) {
  const start = ev.start || "20:00";
  let end = ev.end, endDate = ev.date;
  if (!end || end === start) {
    const h = +start.slice(0, 2) + 2;
    end = `${String(h % 24).padStart(2, "0")}${start.slice(2)}`;
  }
  if (end < start) endDate = addDays(ev.date, 1);
  return [stamp(ev.date, start), stamp(endDate, end)];
}

const where = ev => [ev.venue, ev.hood, "Tel Aviv"].filter(Boolean).join(", ");

export function googleUrl(ev) {
  const q = new URLSearchParams({ action: "TEMPLATE", text: ev.title, dates: span(ev).join("/"),
    ctz: "Asia/Jerusalem", location: where(ev), details: ev.ticket || ev.link || "" });
  return `https://calendar.google.com/calendar/render?${q}`;
}

const esc = s => (s || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

export function ics(events, now = new Date()) {
  const dt = now.toISOString().replace(/[-:]|\.\d+/g, "");
  const body = events.flatMap(ev => {
    const [a, b] = span(ev);
    return ["BEGIN:VEVENT", `UID:${ev.id}@fomo`, `DTSTAMP:${dt}`,
      `DTSTART;TZID=Asia/Jerusalem:${a}`, `DTEND;TZID=Asia/Jerusalem:${b}`,
      `SUMMARY:${esc(ev.title)}`, `LOCATION:${esc(where(ev))}`,
      `DESCRIPTION:${esc(ev.ticket || ev.link || "")}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT3H", `DESCRIPTION:${esc(ev.title)}`, "END:VALARM", "END:VEVENT"];
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FOMO//EN", "X-WR-CALNAME:FOMO", ...body, "END:VCALENDAR"].join("\r\n");
}

export function downloadIcs(events, name = "fomo") {
  const url = URL.createObjectURL(new Blob([ics(events)], { type: "text/calendar" }));
  Object.assign(document.createElement("a"), { href: url, download: `${name}.ics` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
