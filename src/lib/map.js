// One small interface over two maps. Google Maps when VITE_GOOGLE_MAPS_KEY is
// set at build time; otherwise, or if Google rejects the key, Leaflet with
// OpenStreetMap data. Both: { pins(list), me(point), fit(points), pan(point, closer), destroy() }
import { CENTER } from "./near.js";

const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY;
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;

function pinEl(p) {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.id = p.id;
  b.className = `pin s-${p.style}${p.pick ? " pick" : ""}${p.active ? " active" : ""}`;
  b.textContent = p.n > 1 ? p.n : "";
  b.setAttribute("aria-label", p.label);
  const name = document.createElement("span");       // shown on the chosen pin, and on all when zoomed in
  name.className = "pinname"; name.dir = "auto"; name.textContent = p.name;
  b.append(name);
  return b;
}
/** The pin whose centre is closest to the finger. Phone browsers snap a tap to a
 *  nearby element, which picks the wrong one when pins are close together. */
function tapped(el, e, own) {
  if (!e?.detail || !e.clientX) return [own, false];           // keyboard
  let best = own, min = Infinity;
  const all = [];
  for (const b of el.querySelectorAll(".pin")) {
    const r = b.getBoundingClientRect(), d = Math.hypot(r.left + r.width / 2 - e.clientX, r.top + r.height / 2 - e.clientY);
    all.push(d);
    if (d < min) { min = d; best = b.dataset.id; }
  }
  return [best, all.filter(d => d < 30).length > 1];           // crowded: worth zooming in
}
const NAMES_FROM = 16;
const rank = p => (p.active ? 1000 : p.pick ? 500 : 0);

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
    streetViewControl: false, mapTypeControl: false, fullscreenControl: false, colorScheme: dark() ? "DARK" : "LIGHT",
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
  const names = () => el.classList.toggle("names", map.getZoom() >= NAMES_FROM);
  map.addListener("zoom_changed", names);
  let pins = [], me;
  return {
    kind: "google",
    pins(list) { pins.forEach(p => p.setMap(null)); pins = list.map(p => new Html(p.at, pinEl(p), rank(p), e => onTap(...tapped(el, e, p.id)))); },
    me(p) { me?.setMap(null); me = p && new Html(p, Object.assign(document.createElement("i"), { className: "mepin" }), 2000); },
    fit(points) { const b = new g.LatLngBounds(); points.forEach(p => b.extend({ lat: p[0], lng: p[1] })); map.fitBounds(b, { top: 72, right: 40, bottom: 56, left: 40 }); },
    pan(p, closer) { if (closer) map.setZoom(Math.min(18, map.getZoom() + 2)); map.panTo({ lat: p[0], lng: p[1] }); },
    destroy() { pins.forEach(p => p.setMap(null)); me?.setMap(null); el.replaceChildren(); },
  };
}

async function leaflet(el, { onTap }) {
  const [{ default: L }] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]);
  const map = L.map(el, { zoomControl: false, attributionControl: true }).setView(CENTER, 14);
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, className: "osmtiles", attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const watch = new ResizeObserver(() => map.invalidateSize());
  watch.observe(el);
  map.on("zoomend", () => el.classList.toggle("names", map.getZoom() >= NAMES_FROM));
  const layer = L.layerGroup().addTo(map);
  const html = (node, at, z) => L.marker(at, { icon: L.divIcon({ html: node, className: "pinbox", iconSize: [0, 0] }), keyboard: false, zIndexOffset: z });
  let me;
  return {
    kind: "leaflet",
    pins(list) {
      layer.clearLayers();
      for (const p of list) html(pinEl(p), p.at, rank(p)).on("click", e => onTap(...tapped(el, e.originalEvent, p.id))).addTo(layer);
    },
    me(p) { me?.remove(); me = p && html(Object.assign(document.createElement("i"), { className: "mepin" }), p, 2000).addTo(map); },
    fit(points) { map.fitBounds(points, { paddingTopLeft: [40, 72], paddingBottomRight: [40, 56], maxZoom: 16 }); },
    pan(p, closer) { if (closer) map.setView(p, Math.min(18, map.getZoom() + 2)); else map.panTo(p); },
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
