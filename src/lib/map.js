// One small interface over two maps. Google Maps when VITE_GOOGLE_MAPS_KEY is
// set at build time; otherwise, or if Google rejects the key, Leaflet with
// OpenStreetMap data. Both: { pins(list), me(point), fit(points), pan(point), destroy() }
import { CENTER } from "./near.js";
import { SIGNS, gather, named } from "./pins.js";

const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY;
const touch = () => matchMedia("(pointer: coarse)").matches;
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;

const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${d}"/></svg>`;

/** One circle: a place with the sign of its kind, or several places with their number. */
function pinEl(g, showName) {
  const p = g.lit || g.pins[0], many = g.pins.length > 1, b = document.createElement("button");
  b.type = "button";
  b.className = `pin ${many ? "many" : `sg-${p.sign}`}${g.lit ? " active" : ""}`;
  if (many) b.textContent = g.n; else b.innerHTML = svg(SIGNS[p.sign]);
  if (g.pins.some(x => x.pick)) b.append(Object.assign(document.createElement("i"), { className: "pinheart" }));
  b.setAttribute("aria-label", many ? `${g.n}: ${g.pins.slice(0, 4).map(x => x.name).join(", ")}` : p.label);
  if (showName) b.append(Object.assign(document.createElement("span"), { className: "pinname", dir: "auto", textContent: g.name }));
  return b;
}
const NAMES_FROM = 15, CLOSEST = 18;

/** What to draw at this zoom. Tapping a number zooms in until its places come apart; places in one spot take turns. */
function plan(list, zoom, { onTap, fit }) {
  const groups = gather(list, zoom).map(g => {
    const lit = g.pins.find(p => p.active), n = g.pins.reduce((n, p) => n + p.ids.length, 0);
    return { ...g, lit, n, name: lit ? lit.name : g.pins[0].name };
  }).sort((a, b) => !!b.lit - !!a.lit || b.pins.some(p => p.pick) - a.pins.some(p => p.pick));
  const names = named(groups.filter(g => g.lit || g.pins.length === 1), zoom);
  return groups.map(g => ({
    at: g.at, z: g.lit ? 1000 : g.pins.length > 1 ? 500 : 0,
    el: pinEl(g, g.lit || (zoom >= NAMES_FROM && names.has(g))),
    tap: () => {
      const ids = g.pins.flatMap(p => p.ids), apart = g.pins.length > 1 && zoom < CLOSEST;
      if (apart) fit(g.pins.map(p => p.at), CLOSEST);
      const lit = g.lit?.ids.find(id => id === g.lit.litId);
      onTap(apart || !lit || ids.length === 1 ? (apart && lit) || ids[0] : ids[(ids.indexOf(lit) + 1) % ids.length], apart);
    },
  }));
}

let loading;
function googleLib(lang) {
  return loading ||= new Promise((ok, no) => {
    const fail = m => { loading = null; no(new Error(m)); };
    window.__gmap = () => ok(window.google.maps);
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&loading=async&callback=__gmap&region=IL&language=${lang === "he" ? "iw" : "en"}`;
    s.onerror = () => fail("Google Maps did not load");
    setTimeout(() => fail("Google Maps timed out"), 10000);
    document.head.append(s);
  });
}

async function google(el, { lang, onTap, onReject }) {
  window.gm_authFailure = onReject;                 // bad key, wrong site, over quota
  const g = await googleLib(lang);
  const map = new g.Map(el, {
    center: { lat: CENTER[0], lng: CENTER[1] }, zoom: 14, clickableIcons: false, gestureHandling: "greedy",
    zoomControl: !touch(), streetViewControl: false, mapTypeControl: false, fullscreenControl: false, colorScheme: dark() ? "DARK" : "LIGHT",
  });
  class Html extends g.OverlayView {
    constructor(point, node, z, tap) { super(); Object.assign(this, { point, node, z, tap }); this.setMap(map); }
    onAdd() {
      this.node.style.cssText += `;position:absolute;z-index:${this.z}`;
      if (this.tap) { this.node.onclick = this.tap; g.OverlayView.preventMapHitsFrom(this.node); }
      this.getPanes().overlayMouseTarget.append(this.node);
    }
    draw() {
      const p = this.getProjection().fromLatLngToDivPixel(new g.LatLng(...this.point));
      if (p) { this.node.style.left = `${p.x}px`; this.node.style.top = `${p.y}px`; }
    }
    onRemove() { this.node.remove(); }
  }
  let pins = [], list = [], me;
  const fit = (points, max = 16) => {
    const b = new g.LatLngBounds(); points.forEach(p => b.extend({ lat: p[0], lng: p[1] }));
    map.setOptions({ maxZoom: max }); map.fitBounds(b, { top: 48, right: 30, bottom: 44, left: 30 });
    g.event.addListenerOnce(map, "idle", () => map.setOptions({ maxZoom: 20 }));
  };
  const draw = () => { pins.forEach(p => p.setMap(null)); pins = plan(list, map.getZoom(), { onTap, fit }).map(p => new Html(p.at, p.el, p.z, p.tap)); };
  map.addListener("zoom_changed", draw);
  return {
    kind: "google",
    pins(l) { list = l; draw(); },
    me(p) { me?.setMap(null); me = p && new Html(p, Object.assign(document.createElement("i"), { className: "mepin" }), 2000); },
    fit,
    pan(p) { map.panTo({ lat: p[0], lng: p[1] }); },
    destroy() { pins.forEach(p => p.setMap(null)); me?.setMap(null); el.replaceChildren(); },
  };
}

async function leaflet(el, { onTap }) {
  const [{ default: L }] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]);
  const map = L.map(el, { zoomControl: false, attributionControl: true }).setView(CENTER, 14);
  map.attributionControl.setPrefix(false);
  if (!touch()) L.control.zoom({ position: "bottomright" }).addTo(map);          // fingers pinch
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, className: "osmtiles", attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const watch = new ResizeObserver(() => map.invalidateSize());
  watch.observe(el);
  const layer = L.layerGroup().addTo(map);
  const html = (node, at, z) => L.marker(at, { icon: L.divIcon({ html: node, className: "pinbox", iconSize: [0, 0] }), keyboard: false, zIndexOffset: z });
  const fit = (points, max = 16) => map.fitBounds(points, { paddingTopLeft: [30, 48], paddingBottomRight: [30, 44], maxZoom: max });
  let me, list = [];
  const draw = () => { layer.clearLayers(); for (const p of plan(list, map.getZoom(), { onTap, fit })) html(p.el, p.at, p.z).on("click", p.tap).addTo(layer); };
  map.on("zoomend", draw);
  return {
    kind: "leaflet",
    pins(l) { list = l; draw(); },
    me(p) { me?.remove(); me = p && html(Object.assign(document.createElement("i"), { className: "mepin" }), p, 2000).addTo(map); },
    fit,
    pan(p) { map.panTo(p); },
    destroy() { watch.disconnect(); map.remove(); },
  };
}

export async function createMap(el, opts) {
  if (KEY) {
    try { return await google(el, opts); }
    catch (e) { console.warn(e.message); el.replaceChildren(); }
  }
  return leaflet(el, opts);
}
/** For when Google rejects the key after the map is already up. */
export const fallbackMap = leaflet;
