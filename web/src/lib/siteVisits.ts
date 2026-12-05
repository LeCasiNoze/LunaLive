// Compteur de visites : une ligne par page affichée, envoyée à l'API.
const API = (import.meta.env.VITE_API_BASE ?? "https://lunalive-api.onrender.com").replace(/\/$/, "");
const VISITOR_KEY = "ll_vid";
const INTERNAL = /^\/(overlay|stream-control|popout|admin|fsb|editor)/i;

let lastSent = "";
let lastAt = 0;

function visitor(): { id: string; first: boolean } | null {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing) return { id: existing, first: false };
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(VISITOR_KEY, id);
    return { id, first: true };
  } catch {
    return null;
  }
}

export function trackPageView(path: string, userId?: number | null) {
  if (INTERNAL.test(path)) return;
  // le double rendu de React (dev) et les re-rendus ne comptent qu'une fois
  const now = Date.now();
  if (path === lastSent && now - lastAt < 3000) return;
  lastSent = path;
  lastAt = now;

  const v = visitor();
  if (!v) return;
  const params = new URLSearchParams(window.location.search);
  fetch(`${API}/api/public/page-view`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path,
      visitorId: v.id,
      firstVisit: v.first,
      userId: userId ?? null,
      referrer: document.referrer || null,
      utmSource: params.get("utm_source"),
    }),
    credentials: "omit",
    mode: "cors",
    keepalive: true,
  }).catch(() => {});
}
