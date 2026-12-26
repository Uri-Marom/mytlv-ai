// "What do you feel like?" One filter over a day, by what you do there. Pure.
// Events carry a style; eating out and exhibitions have no start time, so they have views of their own.
export const MODES = [
  { id: "eat" },
  { id: "music", styles: ["indie", "jazz", "classical", "concerts", "mainstream"] },
  { id: "party", styles: ["underground", "bars"] },
  { id: "stage", styles: ["stage", "standup", "dance"] },
  { id: "film", styles: ["film", "cinema"] },
  { id: "art" },
  { id: "talk", styles: ["talks", "books"] },
  { id: "out", styles: ["markets", "tours"] },
];
export const modeOf = id => MODES.find(m => m.id === id) || null;

/** "2026-12-29/eat/p-thai" → { day, mode, place }. The day may be left out, or "next": the coming two weeks. */
export function parseDay(arg) {
  const [a = "", b = "", ...c] = (arg || "").split("/"), dated = a === "next" || /^\d{4}-\d\d-\d\d$/.test(a);
  const mode = modeOf(dated ? b : a) ? (dated ? b : a) : null, rest = dated ? c : [b, ...c];
  return { day: dated ? a : null, mode, place: mode === "eat" && rest[0] ? decodeURIComponent(rest[0]) : null };
}
/** Links from before the City tab became a filter. */
export const oldCity = arg => (arg === "art" ? "art" : arg?.startsWith("p-") ? `eat/${arg}` : "eat");
/** The next day after `day` with something of this kind. */
export const nextWith = (nights, day, styles) => Object.keys(nights).filter(d => d > day && nights[d].some(e => styles.includes(e.style))).sort()[0] || null;
