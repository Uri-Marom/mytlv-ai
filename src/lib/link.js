// Links people type or paste: full URLs, bare domains, @handles.
// Shared by the app and api/requests.js.

/** → a clean http(s) URL, "" when nothing was given, null when it isn't a link. */
export function cleanLink(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^@[\w.]{2,30}$/.test(s)) return `https://www.instagram.com/${s.slice(1)}`;
  if (/\s/.test(s) || s.length > 500) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.username || !/\.[^\d.]/.test(u.hostname) ? null : u.href;
  } catch { return null; }
}

const SOCIAL = /(^|\.)(instagram|facebook|tiktok|t|x|twitter|linktr|soundcloud|youtube)\.(com|me|ee)$/;

/** A usable name when only a link was given: the handle, or the domain. */
export function nameFromLink(link) {
  try {
    const u = new URL(link), host = u.hostname.replace(/^www\./, "");
    const handle = decodeURIComponent(u.pathname.split("/")[1] || "").replace(/^@/, "");
    return SOCIAL.test(host) && handle && !/\.php$|^(p|reel|reels|stories|events|groups|watch|share)$/.test(handle) ? handle : host;
  } catch { return ""; }
}

/** "Kuli-Alma" and "kuli alma" are the same place. */
export const nameKey = s => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
