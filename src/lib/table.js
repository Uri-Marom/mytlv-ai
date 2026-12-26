// A table on Tabit: the link carries the restaurant, night, time and party size, and the guest
// finishes on Tabit's own page (its guide: tabitisrael.co.il/llms.txt). Pure, tested.
import { addDays, cityNow, dow, today } from "./dates.js";

const mins = hm => +hm.slice(0, 2) * 60 + +hm.slice(3);
const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** City time → UTC, with the offset in force that day. */
export function toUtc(date, time) {
  const want = Date.parse(`${date}T${time}:00Z`);
  let at = want;
  for (let i = 0; i < 2; i++) { const n = cityNow(new Date(at)); at += want - Date.parse(`${n.date}T${n.time}:00Z`); }
  return new Date(at).toISOString().replace(".000Z", "Z");
}

/** Half-hour times a place can be booked that night: within its hours, not past, not the last hour. */
export function tableTimes(p, night, at) {
  const h = p.hours ? p.hours[dow(night)] : ["12:00", "23:00"];
  if (!h) return [];
  let from = mins(h[0]), to = mins(h[1]);
  if (to <= from) to += 1440;
  const n = cityNow(at), now = night === today(at) ? mins(n.time) + (n.date !== night ? 1440 : 0) + 15 : night < today(at) ? Infinity : 0, out = [];
  for (let m = Math.ceil(from / 30) * 30; m <= to - 60; m += 30) if (m >= now) out.push(hhmm(m));
  return out;
}
/** The next nights it can be booked. */
export const tableNights = (p, at, days = 30) => Array.from({ length: days }, (_, i) => addDays(today(at), i)).filter(d => tableTimes(p, d, at).length);

/** After midnight Tabit, like us, counts by the evening before: 00:30 on Friday night is sent as Friday 00:30. */
export const tabitLink = (id, night, time, seats) =>
  `https://tabitisrael.co.il/online-reservations/create-reservation?orgId=${id}&timestamp=${toUtc(night, time)}&seats_count=${seats}&createReservation=true`;
