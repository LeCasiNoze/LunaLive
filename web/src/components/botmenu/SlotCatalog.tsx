// Catalogue plein écran pour caller une machine (mobile d'abord) : recherche,
// filtre provider, tri, grille de jaquettes. Réductible en pastille.
import * as React from "react";
import { createPortal } from "react-dom";
import { Minus, Search, Shuffle, X } from "lucide-react";
import "./slotCatalog.css";

function apiBase() {
  return (import.meta as any).env?.VITE_API_BASE || "https://lunalive-api.onrender.com";
}

type Slot = { name: string; provider: string | null; imageUrl: string | null };
type Provider = { provider: string; count: number };
type Sort = "new" | "az" | "random" | "provider";

const SORTS: { id: Sort; label: string }[] = [
  { id: "new", label: "Nouveautés" },
  { id: "az", label: "A → Z" },
  { id: "provider", label: "Provider" },
  { id: "random", label: "Aléatoire" },
];

export function SlotCatalog({
  slug,
  token,
  open,
  minimized,
  onClose,
  onMinimize,
  onRestore,
  onCall,
}: {
  slug: string;
  /** les routes /slots exigent une session LunaLive */
  token: string | null;
  open: boolean;
  minimized: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  onCall: (slotName: string) => void;
}) {
  const [q, setQ] = React.useState("");
  const [provider, setProvider] = React.useState("");
  const [sort, setSort] = React.useState<Sort>("new");
  const [seed, setSeed] = React.useState(() => Math.random().toString(36).slice(2, 10));
  const [items, setItems] = React.useState<Slot[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [providers, setProviders] = React.useState<Provider[]>([]);
  const [picked, setPicked] = React.useState<Slot | null>(null);
  const request = React.useRef(0);

  React.useEffect(() => {
    if (!open || providers.length) return;
    fetch(`${apiBase()}/slots/providers`, { headers: token ? { Authorization: `Bearer ${token}` } : undefined }).then((r) => r.json()).then((j) => setProviders(Array.isArray(j?.providers) ? j.providers : [])).catch(() => {});
  }, [open, providers.length, token]);

  const load = React.useCallback(async (offset: number) => {
    const id = ++request.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ q: q.trim(), provider, sort, seed, slug, offset: String(offset), limit: "36" });
      const r = await fetch(`${apiBase()}/slots/catalog?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
      const j = await r.json();
      if (id !== request.current) return;
      const next: Slot[] = Array.isArray(j?.items) ? j.items : [];
      setItems((prev) => (offset ? [...prev, ...next] : next));
      setHasMore(!!j?.hasMore);
    } catch {
      if (id === request.current && !offset) setItems([]);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [q, provider, sort, seed, slug, token]);

  // recherche tapée : petite attente avant d'interroger l'API
  React.useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => void load(0), q ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [open, load, q]);

  // défilement infini : on charge la suite à l'approche du bas de la liste
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (hasMore && !loading && el.scrollTop + el.clientHeight > el.scrollHeight - 600) void load(items.length);
  };

  React.useEffect(() => {
    if (!open || minimized) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") (picked ? setPicked(null) : onClose()); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open, minimized, picked, onClose]);

  if (!open) return null;

  if (minimized) {
    return createPortal(
      <button type="button" className="llcat-pill" onClick={onRestore} aria-label="Rouvrir le catalogue des machines">
        🎰 Catalogue
      </button>,
      document.body
    );
  }

  return createPortal(
    <div className="llcat" role="dialog" aria-modal="true" aria-label="Catalogue des machines">
      <div className="llcat__head">
        <div className="llcat__bar">
          <div className="llcat__search">
            <Search size={16} aria-hidden="true" />
            <input
              value={q}
              autoFocus
              placeholder="Chercher une machine…"
              aria-label="Chercher une machine"
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? <button type="button" className="llcat__clear" aria-label="Effacer" onClick={() => setQ("")}><X size={14} /></button> : null}
          </div>
          <button type="button" className="llcat__icon" aria-label="Réduire le catalogue" onClick={onMinimize}><Minus size={18} /></button>
          <button type="button" className="llcat__icon" aria-label="Fermer le catalogue" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="llcat__filters">
          <select value={provider} aria-label="Provider" onChange={(e) => setProvider(e.target.value)}>
            <option value="">Tous les providers</option>
            {providers.map((p) => <option key={p.provider} value={p.provider}>{p.provider} ({p.count})</option>)}
          </select>
          <div className="llcat__sorts" role="group" aria-label="Trier">
            {SORTS.map((s) => (
              <button key={s.id} type="button" className={sort === s.id ? "is-on" : ""}
                onClick={() => { if (s.id === "random" && sort === "random") setSeed(Math.random().toString(36).slice(2, 10)); setSort(s.id); }}>
                {s.id === "random" ? <Shuffle size={12} aria-hidden="true" /> : null}{s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="llcat__body" onScroll={onScroll}>
        {items.length ? (
          <div className="llcat__grid">
            {items.map((s) => (
              <button key={s.name} type="button" className="llcat__card" onClick={() => setPicked(s)}>
                <span className="llcat__img">
                  {s.imageUrl ? <img src={s.imageUrl} alt="" loading="lazy" decoding="async" /> : <span>🎰</span>}
                </span>
                <span className="llcat__name">{s.name}</span>
                <span className="llcat__prov">{s.provider ?? ""}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="llcat__empty">{loading ? "Chargement…" : "Aucune machine trouvée."}</div>
        )}
        <div className="llcat__more">{hasMore && loading ? "Chargement…" : null}</div>
      </div>

      {picked ? (
        <div className="llcat__sheet" role="dialog" aria-label={`Caller ${picked.name}`}>
          <div className="llcat__sheetCard">
            {picked.imageUrl ? <img src={picked.imageUrl} alt="" /> : null}
            <div className="llcat__sheetName">{picked.name}</div>
            <div className="llcat__prov">{picked.provider ?? ""}</div>
            <div className="llcat__sheetActions">
              <button type="button" className="llcat__ghost" onClick={() => setPicked(null)}>Retour</button>
              <button type="button" className="llcat__primary" onClick={() => { onCall(picked.name); setPicked(null); }}>Caller cette machine</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
