// What the map draws: a sign for each kind of night, and places too close to tell apart joined into one numbered circle. Pure, tested.
import { MODES } from "./modes.js";

/** Line drawings on a 24 × 24 grid, used by the pins and by the chips above the map that explain them. */
export const SIGNS = {
  music: "M9.5 17.5V5.5l10-2v12M9.5 17.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19.5 15.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  party: "M4 4.5h16l-8 9zM12 13.5v6.5M8 20.5h8",
  stage: "M5 4.5c4.5 1.5 9.5 1.5 14 0v7c0 5-3.5 8-7 9-3.5-1-7-4-7-9zM8.7 10h1.6M13.7 10h1.6M9 14.3c2 1.8 4 1.8 6 0",
  film: "M3.5 5h17v14h-17zM8 5v14M16 5v14M3.5 9.7H8M3.5 14.3H8M16 9.7h4.5M16 14.3h4.5",
  talk: "M12 6.5C9.5 4.8 6.5 4.5 3.5 5v13c3-.5 6-.2 8.5 1.5 2.5-1.7 5.5-2 8.5-1.5V5c-3-.5-6-.2-8.5 1.5zM12 6.5v13",
  out: "M5 8.5h14l1 12H4zM8.5 11V7a3.5 3.5 0 0 1 7 0v4",
};
const OF = Object.fromEntries(MODES.flatMap(m => (m.styles || []).map(s => [s, m.id])));
export const signOf = style => OF[style] || "out";

/** Where a point is on the screen's grid at this zoom, in pixels. */
export function spot([lat, lng], zoom) {
  const n = 256 * 2 ** zoom, s = Math.sin(lat * Math.PI / 180);
  return [(lng + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

/** Joins pins until no two are closer than `gap` pixels: [{ at, pins }]. */
export function gather(pins, zoom, gap = 46) {
  const all = pins.map(p => ({ xy: spot(p.at, zoom), at: p.at, pins: [p] }));
  for (;;) {
    let min = gap, a = -1, b = -1;
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const d = Math.hypot(all[i].xy[0] - all[j].xy[0], all[i].xy[1] - all[j].xy[1]);
      if (d < min) { min = d; a = i; b = j; }
    }
    if (a < 0) return all.map(({ at, pins }) => ({ at, pins }));
    const x = all[a], [y] = all.splice(b, 1), n = x.pins.length, m = y.pins.length, mid = (p, q) => (p * n + q * m) / (n + m);
    x.xy = x.xy.map((v, i) => mid(v, y.xy[i])); x.at = x.at.map((v, i) => mid(v, y.at[i])); x.pins.push(...y.pins);
  }
}

/** Which names fit under their pins without touching another name or pin; the first in the list go first. */
export function named(groups, zoom, width = g => Math.min(150, 16 + g.name.length * 7.2)) {
  const at = groups.map(g => spot(g.at, zoom)), taken = [], ok = new Set();
  groups.forEach((g, i) => {
    const [x, y] = at[i], w = width(g) / 2, box = [x - w, y + 18, x + w, y + 44];
    const hits = b => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1];
    if (taken.some(hits) || at.some(([a, b], j) => j !== i && hits([a - 18, b - 18, a + 18, b + 18]))) return;
    taken.push(box); ok.add(g);
  });
  return ok;
}
