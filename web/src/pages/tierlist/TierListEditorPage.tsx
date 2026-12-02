import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCorners, pointerWithin, rectIntersection,
  useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useAuth } from "../../auth/AuthProvider";
import { LoginModal } from "../../components/LoginModal";
import { setSeo } from "../../lib/seo";
import { DEFAULT_TIERS, TIER_SWATCHES, errText, sized, tlApi, type CatalogItem, type TData, type TItem, type TTier, type ThemeInfo } from "./api";
import { Modal, Portal, Root, isProviderKey, labelSize, useToast } from "./ui";
import { renderTierListPng, shareOrDownload } from "./exportPng";

const POOL = "zone:pool";
const zoneOf = (tierId: string) => `zone:${tierId}`;
const isZone = (id: string) => id.startsWith("zone:");
const tid = () => `t${Math.random().toString(36).slice(2, 8)}`;
const fresh = (items: Record<string, TItem>, keys: string[]): TData => ({
  tiers: DEFAULT_TIERS.map((t) => ({ ...t, items: [] })),
  pool: keys,
  items,
});

const collision: CollisionDetection = (args) => {
  const p = pointerWithin(args);
  if (p.length) return p;
  const r = rectIntersection(args);
  return r.length ? r : closestCorners(args);
};

function listOf(d: TData, zone: string): string[] {
  if (zone === POOL) return d.pool;
  return d.tiers.find((t) => zoneOf(t.id) === zone)?.items || [];
}
function withList(d: TData, zone: string, arr: string[]): TData {
  if (zone === POOL) return { ...d, pool: arr };
  return { ...d, tiers: d.tiers.map((t) => (zoneOf(t.id) === zone ? { ...t, items: arr } : t)) };
}
function zoneOfItem(d: TData, key: string): string | null {
  if (d.pool.includes(key)) return POOL;
  const t = d.tiers.find((x) => x.items.includes(key));
  return t ? zoneOf(t.id) : null;
}
function moveItem(d: TData, key: string, toZone: string, index?: number): TData {
  const from = zoneOfItem(d, key);
  if (!from) return d;
  let next = withList(d, from, listOf(d, from).filter((k) => k !== key));
  const target = [...listOf(next, toZone)];
  target.splice(index === undefined ? target.length : Math.max(0, Math.min(index, target.length)), 0, key);
  next = withList(next, toZone, target);
  return next;
}

// ------------------------------------------------------------------ tuiles et zones dnd
const SortTile = React.memo(function SortTile({ id, item, selected, onTap }: { id: string; item: TItem; selected: boolean; onTap: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const [broken, setBroken] = React.useState(false);
  return (
    <div
      ref={setNodeRef}
      className={`tl-tile ${isProviderKey(id) ? "prov" : ""} ${isDragging ? "ghost" : ""} ${selected ? "sel" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      title={item.sub ? `${item.n} — ${item.sub}` : item.n}
      {...attributes}
      {...listeners}
      aria-label={item.n}
      onClick={(e) => { e.stopPropagation(); onTap(id); }}
    >
      <div className="tl-tile-img">
        {item.img && !broken ? <img src={sized(item.img, 256)} alt="" draggable={false} loading="lazy" onError={() => setBroken(true)} /> : <span className="tl-tile-fallback">{item.n}</span>}
      </div>
      <div className="tl-tile-name">{item.n}</div>
    </div>
  );
});

function Zone({ id, className, children, onTap }: { id: string; className: string; children: React.ReactNode; onTap?: () => void }) {
  const { setNodeRef } = useDroppable({ id });
  return <div ref={setNodeRef} className={className} onClick={onTap}>{children}</div>;
}

function TierRowEdit({ tier, index, first, items, over, selecting, selected, onTap, onDropSelected, onRename, onSettings }: {
  tier: TTier; index: number; first: boolean; items: Record<string, TItem>; over: boolean; selecting: boolean; selected: string | null;
  onTap: (id: string) => void; onDropSelected: (zone: string) => void; onRename: (id: string, label: string) => void; onSettings: (id: string) => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [val, setVal] = React.useState(tier.label);
  React.useEffect(() => setVal(tier.label), [tier.label]);
  const commit = () => { setEditing(false); const v = val.trim().slice(0, 24); if (v && v !== tier.label) onRename(tier.id, v); else setVal(tier.label); };
  return (
    <motion.div
      layout="position"
      className={`tl-trow ${first ? "first" : ""} ${over ? "over" : ""} ${selecting ? "target" : ""}`}
      style={{ "--tc": tier.color } as React.CSSProperties}
      transition={{ type: "spring", stiffness: 500, damping: 40 }}
    >
      <div className="tl-tlabel">
        {editing ? (
          <input
            autoFocus value={val} maxLength={24} aria-label={`Nom de la rangée ${index + 1}`}
            onChange={(e) => setVal(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setVal(tier.label); setEditing(false); } }}
          />
        ) : (
          <button className="tl-tlabel-btn" onClick={() => setEditing(true)} title="Renommer la rangée">
            <span className="tl-tlabel-txt" style={{ "--fs": labelSize(tier.label) } as React.CSSProperties}>{tier.label}</span>
          </button>
        )}
      </div>
      <Zone id={zoneOf(tier.id)} className="tl-tzone" onTap={selecting ? () => onDropSelected(zoneOf(tier.id)) : undefined}>
        <SortableContext items={tier.items} strategy={rectSortingStrategy}>
          {tier.items.map((k) => items[k] && <SortTile key={k} id={k} item={items[k]} selected={selected === k} onTap={onTap} />)}
        </SortableContext>
        {!tier.items.length && !selecting && <span className="tl-tzone-empty">Glisse des slots ici</span>}
      </Zone>
      <div className="tl-tctl">
        <button className="tl-icon-btn" onClick={() => onSettings(tier.id)} aria-label={`Réglages de la rangée ${tier.label}`} title="Couleur, ordre, suppression…">⚙</button>
      </div>
    </motion.div>
  );
}

// ------------------------------------------------------------------ recherche catalogue
function AddSlotsModal({ open, onClose, kind, existing, onAdd }: {
  open: boolean; onClose: () => void; kind: ThemeInfo["kind"] | undefined; existing: Set<string>; onAdd: (items: CatalogItem[]) => void;
}) {
  const [mode, setMode] = React.useState<"slots" | "providers">(kind === "providers" ? "providers" : "slots");
  const [q, setQ] = React.useState("");
  const [provider, setProvider] = React.useState("");
  const [res, setRes] = React.useState<CatalogItem[]>([]);
  const [providers, setProviders] = React.useState<CatalogItem[]>([]);
  const [picked, setPicked] = React.useState<Map<string, CatalogItem>>(new Map());
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => { if (open) { setPicked(new Map()); setMode(kind === "providers" ? "providers" : "slots"); } }, [open, kind]);
  React.useEffect(() => { if (open && !providers.length) tlApi.providers().then(setProviders).catch(() => null); }, [open, providers.length]);
  React.useEffect(() => {
    if (!open || mode !== "slots") return;
    if (q.trim().length < 2 && !provider) { setRes([]); return; }
    let alive = true;
    setLoading(true);
    const h = setTimeout(() => {
      tlApi.catalog(q.trim(), provider || undefined).then((r) => alive && setRes(r)).catch(() => alive && setRes([])).finally(() => alive && setLoading(false));
    }, 260);
    return () => { alive = false; clearTimeout(h); };
  }, [q, provider, open, mode]);

  const list = mode === "providers" ? providers.filter((p) => !q.trim() || p.n.toLowerCase().includes(q.trim().toLowerCase())) : res;
  const toggle = (it: CatalogItem) => setPicked((m) => { const n = new Map(m); if (n.has(it.key)) n.delete(it.key); else n.set(it.key, it); return n; });

  return (
    <Modal
      open={open} onClose={onClose} title="Ajouter à la liste"
      foot={<>
        <button className="tl-btn ghost" onClick={onClose}>Annuler</button>
        <button className="tl-btn primary" disabled={!picked.size} onClick={() => { onAdd([...picked.values()]); onClose(); }}>
          Ajouter {picked.size ? `(${picked.size})` : ""}
        </button>
      </>}
    >
      <div className="tl-tabs" role="tablist" style={{ marginBottom: 12 }}>
        {(["slots", "providers"] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
            {mode === m && <motion.span layoutId="tl-add-tab" className="pill" />}
            <span>{m === "slots" ? "Slots" : "Providers"}</span>
          </button>
        ))}
      </div>
      <input className="tl-input" autoFocus placeholder={mode === "slots" ? "Rechercher une slot (ex. gates, wanted, sugar…)" : "Filtrer les providers"} value={q} onChange={(e) => setQ(e.target.value)} />
      {mode === "slots" && (
        <div className="tl-chips" style={{ marginTop: 10 }}>
          <button className={`tl-chip ${!provider ? "on" : ""}`} onClick={() => setProvider("")}>Tous</button>
          {providers.slice(0, 18).map((p) => (
            <button key={p.key} className={`tl-chip ${provider === p.n ? "on" : ""}`} onClick={() => setProvider(provider === p.n ? "" : p.n)}>{p.n}</button>
          ))}
        </div>
      )}
      {mode === "slots" && !list.length && (
        <p className="tl-sub" style={{ marginTop: 16 }}>{loading ? "Recherche…" : q.trim().length < 2 && !provider ? "Tape au moins 2 lettres ou choisis un provider." : "Aucune slot trouvée."}</p>
      )}
      <div className="tl-results">
        {list.map((it) => {
          const inList = existing.has(it.key);
          const on = picked.has(it.key);
          return (
            <button key={it.key} className={`tl-result ${mode === "providers" ? "prov" : ""} ${on ? "on" : ""}`} disabled={inList} onClick={() => toggle(it)} title={it.sub ? `${it.n} — ${it.sub}` : it.n}>
              {it.img ? <img src={sized(it.img, 256)} alt="" loading="lazy" /> : <span className="ph" />}
              {on && <span className="check">✓</span>}
              {inList && <span className="in">DÉJÀ LÀ</span>}
              <small>{it.n}</small>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ page
type History = { past: TData[]; future: TData[] };

export default function TierListEditorPage() {
  const { slug } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const toast = useToast();

  const themeKey = sp.get("theme") || "free";
  const fromSlug = sp.get("from");
  const draftKey = slug ? null : `tl:draft:${fromSlug ? `fork:${fromSlug}` : themeKey}`;

  const [themes, setThemes] = React.useState<ThemeInfo[]>([]);
  const [theme, setTheme] = React.useState(themeKey);
  const [data, setData] = React.useState<TData | null>(null);
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isPublic, setIsPublic] = React.useState(true);
  const [forkedFrom, setForkedFrom] = React.useState<string | null>(null);
  const [hist, setHist] = React.useState<History>({ past: [], future: [] });
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  const [restored, setRestored] = React.useState(false);

  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [overZone, setOverZone] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState("");
  const [size, setSize] = React.useState<"s" | "m" | "l">("m");
  const [names, setNames] = React.useState(true);
  const [poolOpen, setPoolOpen] = React.useState(true);

  const [addOpen, setAddOpen] = React.useState(false);
  const [settingsFor, setSettingsFor] = React.useState<string | null>(null);
  const [publishOpen, setPublishOpen] = React.useState(false);
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportUrl, setExportUrl] = React.useState<string | null>(null);
  const [exportBlob, setExportBlob] = React.useState<Blob | null>(null);
  const [busy, setBusy] = React.useState(false);

  const dragStart = React.useRef<TData | null>(null);
  const themeInfo = themes.find((t) => t.key === theme);
  const accent = themeInfo?.accent || "#a78bfa";

  React.useEffect(() => {
    setSeo({ title: "Créer une tier list de slots | LunaLive", description: "Classe tes slots préférées en S, A, B, C… et partage ta tier list.", path: "/tier-list/creer", robots: "noindex,follow" });
    tlApi.themes().then(setThemes).catch(() => null);
  }, []);

  // chargement initial : édition, fork, brouillon ou thème
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (slug) {
          const l = await tlApi.get(slug);
          if (!l.isOwner) throw new Error("not_found");
          if (!alive) return;
          setData(l.data); setTitle(l.title); setDescription(l.description); setIsPublic(l.isPublic); setTheme(l.theme);
          return;
        }
        const raw = draftKey ? localStorage.getItem(draftKey) : null;
        if (raw) {
          try {
            const d = JSON.parse(raw);
            if (d?.data?.tiers) {
              if (!alive) return;
              setData(d.data); setTitle(d.title || ""); setDescription(d.description || ""); setForkedFrom(d.forkedFrom || null); setTheme(d.theme || themeKey);
              setRestored(true);
              return;
            }
          } catch { /* brouillon illisible */ }
        }
        if (fromSlug) {
          const l = await tlApi.get(fromSlug);
          if (!alive) return;
          setData(l.data); setTitle(`Ma version — ${l.title}`.slice(0, 80)); setTheme(l.theme); setForkedFrom(l.slug);
          return;
        }
        const r = themeKey === "free" ? { items: [] as CatalogItem[], theme: null } : await tlApi.themeItems(themeKey);
        if (!alive) return;
        const items: Record<string, TItem> = {};
        r.items.forEach((i) => (items[i.key] = { n: i.n, img: i.img, sub: i.sub }));
        setData(fresh(items, r.items.map((i) => i.key)));
        setTitle(r.theme ? `Ma tier list ${r.theme.title}` : "");
        if (themeKey === "free") setAddOpen(true);
      } catch (e) {
        if (alive) setLoadErr(errText(e));
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, fromSlug, themeKey]);

  // brouillon auto (création uniquement)
  React.useEffect(() => {
    if (!draftKey || !data) return;
    const h = setTimeout(() => {
      try { localStorage.setItem(draftKey, JSON.stringify({ data, title, description, theme, forkedFrom })); } catch { /* quota */ }
    }, 400);
    return () => clearTimeout(h);
  }, [draftKey, data, title, description, theme, forkedFrom]);

  const dataRef = React.useRef<TData | null>(null);
  dataRef.current = data;
  const selRef = React.useRef<string | null>(null);
  selRef.current = selected;

  const commit = React.useCallback((fn: (d: TData) => TData) => {
    const d = dataRef.current;
    if (!d) return;
    const n = fn(d);
    if (n === d) return;
    dataRef.current = n;
    setHist((h) => ({ past: [...h.past.slice(-60), d], future: [] }));
    setData(n);
  }, []);
  const undo = React.useCallback(() => {
    if (!hist.past.length || !data) return;
    setData(hist.past[hist.past.length - 1]);
    setHist({ past: hist.past.slice(0, -1), future: [data, ...hist.future] });
  }, [data, hist]);
  const redo = React.useCallback(() => {
    if (!hist.future.length || !data) return;
    setData(hist.future[0]);
    setHist({ past: [...hist.past, data], future: hist.future.slice(1) });
  }, [data, hist]);

  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [undo, redo]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findZone = React.useCallback((id: string) => (isZone(id) ? id : data ? zoneOfItem(data, id) : null), [data]);

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    setSelected(null);
    dragStart.current = data;
    navigator.vibrate?.(8);
  };
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return setOverZone(null);
    const from = findZone(String(active.id));
    const to = findZone(String(over.id));
    setOverZone(to);
    if (!from || !to || from === to) return;
    setData((d) => {
      if (!d) return d;
      const target = listOf(d, to);
      const idx = isZone(String(over.id)) ? target.length : target.indexOf(String(over.id));
      return moveItem(d, String(active.id), to, idx < 0 ? target.length : idx);
    });
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    setOverZone(null);
    const before = dragStart.current;
    dragStart.current = null;
    const d = dataRef.current;
    if (!d) return;
    let n = d;
    if (over) {
      const zone = findZone(String(over.id));
      const from = zoneOfItem(d, String(active.id));
      if (zone && from === zone && !isZone(String(over.id))) {
        const arr = listOf(d, zone);
        const a = arr.indexOf(String(active.id));
        const b = arr.indexOf(String(over.id));
        if (a !== b && a >= 0 && b >= 0) n = withList(d, zone, arrayMove(arr, a, b));
      }
    }
    if (before && JSON.stringify(before) !== JSON.stringify(n)) setHist((h) => ({ past: [...h.past.slice(-60), before], future: [] }));
    if (n !== d) setData(n);
  };
  const onDragCancel = () => {
    if (dragStart.current) setData(dragStart.current);
    dragStart.current = null;
    setActiveId(null);
    setOverZone(null);
  };

  // tap : sélectionner une tuile, puis taper une rangée (fin de rangée) ou une autre tuile (insertion avant elle)
  const onTap = React.useCallback((id: string) => {
    const cur = selRef.current;
    if (!cur) return setSelected(id);
    setSelected(null);
    if (cur === id) return;
    commit((d) => {
      const zone = zoneOfItem(d, id);
      if (!zone) return d;
      const without = moveItem(d, cur, zone);
      const arr = listOf(without, zone).filter((k) => k !== cur);
      arr.splice(arr.indexOf(id), 0, cur);
      return withList(without, zone, arr);
    });
  }, [commit]);
  const dropSelected = (zone: string) => {
    if (!selected) return;
    commit((d) => moveItem(d, selected, zone));
    setSelected(null);
  };
  const nudge = (dir: -1 | 1) => {
    if (!selected) return;
    commit((d) => {
      const z = zoneOfItem(d, selected);
      if (!z) return d;
      const arr = listOf(d, z);
      const i = arr.indexOf(selected);
      const j = i + dir;
      if (j < 0 || j >= arr.length) return d;
      return withList(d, z, arrayMove(arr, i, j));
    });
  };
  const removeSelected = () => {
    if (!selected) return;
    commit((d) => {
      const z = zoneOfItem(d, selected);
      const items = { ...d.items };
      delete items[selected];
      return z ? { ...withList(d, z, listOf(d, z).filter((k) => k !== selected)), items } : d;
    });
    setSelected(null);
  };

  const addItems = (list: CatalogItem[]) => {
    commit((d) => {
      const items = { ...d.items };
      const keys = list.filter((i) => !items[i.key]).map((i) => { items[i.key] = { n: i.n, img: i.img, sub: i.sub }; return i.key; });
      return keys.length ? { ...d, items, pool: [...d.pool, ...keys] } : d;
    });
    toast.show(`${list.length} ajout${list.length > 1 ? "s" : ""} dans la réserve`);
    setPoolOpen(true);
  };

  const tierOp = (id: string, fn: (tiers: TTier[], i: number, d: TData) => TData) => commit((d) => {
    const i = d.tiers.findIndex((t) => t.id === id);
    return i < 0 ? d : fn(d.tiers, i, d);
  });
  const addTier = () => commit((d) => {
    if (d.tiers.length >= 12) return d;
    const used = new Set(d.tiers.map((t) => t.color));
    return { ...d, tiers: [...d.tiers, { id: tid(), label: "?", color: TIER_SWATCHES.find((c) => !used.has(c)) || "#8a8fa3", items: [] }] };
  });
  const resetAll = () => commit((d) => ({ ...d, tiers: d.tiers.map((t) => ({ ...t, items: [] })), pool: [...d.tiers.flatMap((t) => t.items), ...d.pool] }));

  const doExport = async () => {
    if (!data) return;
    setExportOpen(true);
    setExportUrl(null);
    try {
      const blob = await renderTierListPng({ title: title || "Ma tier list", author: user?.username, themeTitle: themeInfo?.title, accent, data, showNames: names });
      setExportBlob(blob);
      setExportUrl(URL.createObjectURL(blob));
    } catch {
      toast.show("Export impossible, réessaie.", true);
      setExportOpen(false);
    }
  };
  React.useEffect(() => () => { if (exportUrl) URL.revokeObjectURL(exportUrl); }, [exportUrl]);

  const save = async () => {
    if (!data) return;
    if (!user) { setLoginOpen(true); return; }
    if (!title.trim()) { toast.show("Donne un titre à ta tier list.", true); return; }
    setBusy(true);
    try {
      const body = { title, description, theme, data, isPublic, forkedFrom };
      const s = slug ? (await tlApi.update(slug, body)).slug : await tlApi.create(body);
      if (draftKey) try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      nav(`/tier-list/${s}`, { state: { justSaved: true } });
    } catch (e) {
      toast.show(errText(e), true);
    } finally {
      setBusy(false);
    }
  };

  const restart = async () => {
    if (draftKey) try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
    setRestored(false);
    setHist({ past: [], future: [] });
    setData(null);
    if (fromSlug) {
      const l = await tlApi.get(fromSlug);
      setData(l.data); setTitle(`Ma version — ${l.title}`.slice(0, 80));
    } else {
      const r = themeKey === "free" ? { items: [] as CatalogItem[], theme: null } : await tlApi.themeItems(themeKey);
      const items: Record<string, TItem> = {};
      r.items.forEach((i) => (items[i.key] = { n: i.n, img: i.img, sub: i.sub }));
      setData(fresh(items, r.items.map((i) => i.key)));
      setTitle(r.theme ? `Ma tier list ${r.theme.title}` : "");
    }
  };

  if (loadErr) {
    return (
      <Root accent={accent}>
        <div className="tl-wrap" style={{ paddingTop: 80 }}>
          <div className="tl-empty"><b>Oups</b>{loadErr}<div style={{ marginTop: 16 }}><Link className="tl-btn" to="/tier-list">Retour aux tier lists</Link></div></div>
        </div>
      </Root>
    );
  }

  const ranked = data ? data.tiers.reduce((a, t) => a + t.items.length, 0) : 0;
  const total = data ? ranked + data.pool.length : 0;
  const poolShown = data ? (filter.trim() ? data.pool.filter((k) => data.items[k]?.n.toLowerCase().includes(filter.trim().toLowerCase())) : data.pool) : [];
  const tileSize = size === "s" ? 64 : size === "l" ? 104 : undefined;
  const settingsTier = data?.tiers.find((t) => t.id === settingsFor);
  const settingsIdx = data && settingsTier ? data.tiers.indexOf(settingsTier) : -1;
  const activeItem = activeId && data ? data.items[activeId] : null;
  const selItem = selected && data ? data.items[selected] : null;

  return (
    <Root accent={accent} className={names ? "" : "tl-names-off"}>
      <div className="tl-wrap tl-editor" style={tileSize ? ({ "--tl-tile": `${tileSize}px` } as React.CSSProperties) : undefined}>
        <div className="tl-crumbs"><Link to="/tier-list">Tier lists</Link><span>/</span><span>{slug ? "Modifier" : "Créer"}</span></div>
        <div className="tl-ebar">
          <div className="tl-ebar-title">
            <input value={title} maxLength={80} placeholder="Titre de ta tier list" onChange={(e) => setTitle(e.target.value)} aria-label="Titre" />
            <div className="tl-ebar-sub">
              {themeInfo && <span className="tl-theme-pill" style={{ "--c": accent } as React.CSSProperties}>{themeInfo.title}</span>}
              <span>{ranked}/{total} classées</span>
            </div>
          </div>
          <div className="tl-ebar-actions">
            <button className="tl-btn" onClick={doExport} disabled={!data || !ranked}>⤓ Image</button>
            <button className="tl-btn primary" onClick={() => (user ? setPublishOpen(true) : setLoginOpen(true))} disabled={!data}>
              {slug ? "Enregistrer" : "Publier"}
            </button>
          </div>
        </div>

        {restored && (
          <div className="tl-hint">Brouillon restauré. <button className="tl-btn sm ghost" onClick={restart} style={{ marginLeft: 8 }}>Recommencer à zéro</button></div>
        )}

        <div className="tl-etools">
          <div className="grp">
            <button className="tl-icon-btn" onClick={undo} disabled={!hist.past.length} aria-label="Annuler" title="Annuler (Ctrl+Z)">↶</button>
            <button className="tl-icon-btn" onClick={redo} disabled={!hist.future.length} aria-label="Rétablir" title="Rétablir (Ctrl+Maj+Z)">↷</button>
            <button className="tl-btn sm" onClick={addTier} disabled={!data || data.tiers.length >= 12}>＋ Rangée</button>
            <button className="tl-btn sm ghost" onClick={resetAll} disabled={!ranked}>Tout remettre</button>
          </div>
          <div className="grp">
            <div className="tl-seg" role="group" aria-label="Taille des tuiles">
              {(["s", "m", "l"] as const).map((s) => <button key={s} className={size === s ? "on" : ""} onClick={() => setSize(s)}>{s.toUpperCase()}</button>)}
            </div>
            <div className="tl-seg"><button className={names ? "on" : ""} onClick={() => setNames((v) => !v)} aria-pressed={names}>Noms</button></div>
          </div>
        </div>

        {!data ? (
          <div className="tl-board">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="tl-skel" style={{ height: 100 }} />)}</div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
            <div className="tl-egrid">
            <div className="tl-board">
              {data.tiers.map((t, i) => (
                <TierRowEdit
                  key={t.id} tier={t} index={i} first={i === 0} items={data.items}
                  over={overZone === zoneOf(t.id)} selecting={!!selected} selected={selected}
                  onTap={onTap} onDropSelected={dropSelected}
                  onRename={(id, label) => tierOp(id, (tiers, idx, d) => ({ ...d, tiers: tiers.map((x, j) => (j === idx ? { ...x, label } : x)) }))}
                  onSettings={setSettingsFor}
                />
              ))}
            </div>

            <section className={`tl-pool ${poolOpen ? "" : "collapsed"}`} aria-label="Réserve">
              <button className="tl-pool-grip" onClick={() => setPoolOpen((v) => !v)} aria-label={poolOpen ? "Réduire la réserve" : "Ouvrir la réserve"} />
              <div className="tl-pool-head">
                <h3>Réserve <small>{data.pool.length}</small></h3>
                <div className="grow" />
                <input className="tl-input tl-pool-search tl-pool-tools" placeholder="Filtrer…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrer la réserve" />
                <button className="tl-btn sm" onClick={() => setAddOpen(true)}>＋ Ajouter</button>
              </div>
              <Zone id={POOL} className={`tl-pool-zone ${overZone === POOL ? "over" : ""}`} onTap={selected ? () => dropSelected(POOL) : undefined}>
                <SortableContext items={poolShown} strategy={rectSortingStrategy}>
                  {poolShown.map((k) => data.items[k] && <SortTile key={k} id={k} item={data.items[k]} selected={selected === k} onTap={onTap} />)}
                </SortableContext>
                {!data.pool.length && (
                  <span className="tl-pool-empty">{total ? "Tout est classé. Joli travail ✦" : "Ajoute des slots avec « ＋ Ajouter »."}</span>
                )}
              </Zone>
            </section>
            </div>

            <DragOverlay dropAnimation={{ duration: 220, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" }}>
              {activeId && activeItem ? (
                <div className={`tl-tile overlay ${isProviderKey(activeId) ? "prov" : ""}`} style={tileSize ? ({ "--tl-tile": `${tileSize}px` } as React.CSSProperties) : undefined}>
                  <div className="tl-tile-img">{activeItem.img ? <img src={sized(activeItem.img, 256)} alt="" /> : <span className="tl-tile-fallback">{activeItem.n}</span>}</div>
                  <div className="tl-tile-name">{activeItem.n}</div>
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}

        <p className="tl-sub" style={{ marginTop: 18, fontSize: 13 }}>
          Glisse les slots dans les rangées : plus une slot est à gauche, mieux elle est classée. Sur mobile, appuie longuement pour attraper, ou touche une slot puis la rangée où la poser. Clique sur une lettre pour la renommer.
        </p>
      </div>

      <Portal>
        <AnimatePresence>
          {selected && selItem && (
            <motion.div className="tl-selbar" initial={{ y: 30, opacity: 0, x: "-50%" }} animate={{ y: 0, opacity: 1, x: "-50%" }} exit={{ y: 20, opacity: 0, x: "-50%" }}>
              {selItem.img ? <img src={sized(selItem.img, 128)} alt="" /> : null}
              <span className="nm">{selItem.n}</span>
              <button className="tl-icon-btn" onClick={() => nudge(-1)} aria-label="Monter (vers la gauche)">◀</button>
              <button className="tl-icon-btn" onClick={() => nudge(1)} aria-label="Descendre (vers la droite)">▶</button>
              <button className="tl-btn sm" onClick={() => dropSelected(POOL)}>Réserve</button>
              <button className="tl-icon-btn" onClick={removeSelected} aria-label="Retirer de la liste" title="Retirer de la liste">🗑</button>
              <button className="tl-icon-btn" onClick={() => setSelected(null)} aria-label="Désélectionner">✕</button>
            </motion.div>
          )}
        </AnimatePresence>
      </Portal>

      <AddSlotsModal open={addOpen} onClose={() => setAddOpen(false)} kind={themeInfo?.kind} existing={new Set(Object.keys(data?.items || {}))} onAdd={addItems} />

      <Modal open={!!settingsTier} onClose={() => setSettingsFor(null)} title={`Rangée « ${settingsTier?.label || ""} »`} size="sm">
        {settingsTier && (
          <>
            <label className="tl-field">
              <span>Nom</span>
              <input className="tl-input" maxLength={24} value={settingsTier.label}
                onChange={(e) => tierOp(settingsTier.id, (tiers, i, d) => ({ ...d, tiers: tiers.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} />
            </label>
            <div className="tl-field">
              <span>Couleur</span>
              <div className="tl-swatches">
                {TIER_SWATCHES.map((c) => (
                  <button key={c} className={`tl-swatch ${settingsTier.color === c ? "on" : ""}`} style={{ background: c }} aria-label={`Couleur ${c}`}
                    onClick={() => tierOp(settingsTier.id, (tiers, i, d) => ({ ...d, tiers: tiers.map((x, j) => (j === i ? { ...x, color: c } : x)) }))} />
                ))}
              </div>
            </div>
            <div className="tl-field">
              <span>Position</span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="tl-btn sm" disabled={settingsIdx <= 0} onClick={() => tierOp(settingsTier.id, (tiers, i, d) => ({ ...d, tiers: arrayMove(tiers, i, i - 1) }))}>↑ Monter</button>
                <button className="tl-btn sm" disabled={!data || settingsIdx >= data.tiers.length - 1} onClick={() => tierOp(settingsTier.id, (tiers, i, d) => ({ ...d, tiers: arrayMove(tiers, i, i + 1) }))}>↓ Descendre</button>
                <button className="tl-btn sm" disabled={!data || data.tiers.length >= 12} onClick={() => tierOp(settingsTier.id, (tiers, i, d) => { const n = [...tiers]; n.splice(i, 0, { id: tid(), label: "?", color: "#8a8fa3", items: [] }); return { ...d, tiers: n }; })}>＋ Au-dessus</button>
                <button className="tl-btn sm" disabled={!data || data.tiers.length >= 12} onClick={() => tierOp(settingsTier.id, (tiers, i, d) => { const n = [...tiers]; n.splice(i + 1, 0, { id: tid(), label: "?", color: "#8a8fa3", items: [] }); return { ...d, tiers: n }; })}>＋ En dessous</button>
              </div>
            </div>
            <div className="tl-field">
              <span>Contenu</span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="tl-btn sm" disabled={!settingsTier.items.length} onClick={() => tierOp(settingsTier.id, (tiers, i, d) => ({ ...d, pool: [...tiers[i].items, ...d.pool], tiers: tiers.map((x, j) => (j === i ? { ...x, items: [] } : x)) }))}>Vider dans la réserve</button>
                <button className="tl-btn sm danger" disabled={!data || data.tiers.length <= 1} onClick={() => { tierOp(settingsTier.id, (tiers, i, d) => ({ ...d, pool: [...tiers[i].items, ...d.pool], tiers: tiers.filter((_, j) => j !== i) })); setSettingsFor(null); }}>Supprimer la rangée</button>
              </div>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={publishOpen} onClose={() => setPublishOpen(false)} title={slug ? "Enregistrer" : "Publier ta tier list"} size="sm"
        foot={<>
          <button className="tl-btn ghost" onClick={() => setPublishOpen(false)}>Annuler</button>
          <button className="tl-btn primary" onClick={save} disabled={busy || !title.trim()}>{busy ? "…" : slug ? "Enregistrer" : "Publier"}</button>
        </>}
      >
        <label className="tl-field"><span>Titre</span><input className="tl-input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="tl-field"><span>Description (facultatif)</span><textarea className="tl-input" maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ton avis en deux mots, tes critères…" /></label>
        <div className="tl-field">
          <button type="button" className="tl-toggle" onClick={() => setIsPublic((v) => !v)} aria-pressed={isPublic}>
            <span><b>{isPublic ? "Publique" : "Privée"}</b><small>{isPublic ? "Visible dans la galerie, likable et commentable." : "Visible seulement par toi (lien direct)."}</small></span>
            <span className={`tl-switch ${isPublic ? "on" : ""}`} />
          </button>
        </div>
        {ranked < total && <p className="tl-sub" style={{ fontSize: 13 }}>{total - ranked} slot{total - ranked > 1 ? "s restent" : " reste"} dans la réserve : elles ne seront pas affichées.</p>}
      </Modal>

      <Modal
        open={exportOpen} onClose={() => setExportOpen(false)} title="Ton image"
        foot={<>
          <button className="tl-btn ghost" onClick={() => setExportOpen(false)}>Fermer</button>
          <button className="tl-btn primary" disabled={!exportBlob} onClick={() => exportBlob && shareOrDownload(exportBlob, `tierlist-${(title || "lunalive").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}.png`)}>Télécharger / partager</button>
        </>}
      >
        {exportUrl ? <img className="tl-preview-img" src={exportUrl} alt="Aperçu de l'image exportée" /> : <div className="tl-skel" style={{ height: 320 }} />}
      </Modal>

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
      {toast.node}
    </Root>
  );
}
