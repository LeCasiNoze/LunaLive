import * as React from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AnimatePresence, animate, motion, useInView, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion";
import { sized, type ListSummary, type TItem, type TTier, type ThemeInfo } from "./api";
import "./tierlist.css";

const isTouch = () => typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;

// Fond : mesh + aurores + grille + grain + spotlight qui suit le curseur (desktop).
export function Backdrop() {
  const x = useMotionValue(-1000);
  const y = useMotionValue(-1000);
  const sx = useSpring(x, { stiffness: 120, damping: 22, mass: 0.6 });
  const sy = useSpring(y, { stiffness: 120, damping: 22, mass: 0.6 });
  React.useEffect(() => {
    if (isTouch()) return;
    const on = (e: PointerEvent) => { x.set(e.clientX); y.set(e.clientY); };
    window.addEventListener("pointermove", on, { passive: true });
    return () => window.removeEventListener("pointermove", on);
  }, [x, y]);
  return (
    <div className="tl-bg" aria-hidden="true">
      <div className="tl-mesh" />
      <div className="tl-aurora" />
      <div className="tl-aurora b" />
      <div className="tl-grid" />
      <motion.div className="tl-spot" style={{ x: sx, y: sy }} />
      <div className="tl-grain" />
      <div className="tl-vignette" />
    </div>
  );
}

const AccentCtx = React.createContext<string | undefined>(undefined);

// Modales et toasts sortent de la page (au-dessus de la barre d'onglets mobile) en gardant l'accent du thème.
export function Portal({ children }: { children: React.ReactNode }) {
  const accent = React.useContext(AccentCtx);
  return createPortal(
    <div className="tl-portal" style={accent ? ({ "--tl-accent": accent } as React.CSSProperties) : undefined}>{children}</div>,
    document.body,
  );
}

export function Root({ accent, children, className = "" }: { accent?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`tl-root ${className}`} style={accent ? ({ "--tl-accent": accent } as React.CSSProperties) : undefined}>
      <Backdrop />
      <AccentCtx.Provider value={accent}>{children}</AccentCtx.Provider>
    </div>
  );
}

// Compteur qui monte quand il entre dans l'écran (easing cubic-out).
export function CountUp({ value, className }: { value: number; className?: string }) {
  const ref = React.useRef<HTMLElement>(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const reduce = useReducedMotion();
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    if (!inView) return;
    if (reduce) { setN(value); return; }
    const c = animate(0, value, { duration: 1.6, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => setN(Math.round(v)) });
    return () => c.stop();
  }, [inView, value, reduce]);
  return <b ref={ref as any} className={className}>{n.toLocaleString("fr-FR")}</b>;
}

// Bouton « magnétique » : suit légèrement le curseur (20 % du décalage).
export function Magnetic({ children, strength = 0.2 }: { children: React.ReactElement; strength?: number }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const x = useSpring(0, { stiffness: 260, damping: 18 });
  const y = useSpring(0, { stiffness: 260, damping: 18 });
  const move = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    x.set((e.clientX - r.left - r.width / 2) * strength);
    y.set((e.clientY - r.top - r.height / 2) * strength);
  };
  return (
    <motion.span ref={ref} style={{ x, y, display: "inline-flex" }} onPointerMove={move} onPointerLeave={() => { x.set(0); y.set(0); }}>
      {children}
    </motion.span>
  );
}

// Carte inclinée en 3D selon la position du curseur.
export function Tilt({ children, className, style, max = 8, onClick, as = "div" }: {
  children: React.ReactNode; className?: string; style?: React.CSSProperties; max?: number; onClick?: () => void; as?: "div" | "button";
}) {
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const rx = useSpring(useTransform(my, [0, 1], [max, -max]), { stiffness: 200, damping: 20 });
  const ry = useSpring(useTransform(mx, [0, 1], [-max, max]), { stiffness: 200, damping: 20 });
  const Comp: any = as === "button" ? motion.button : motion.div;
  return (
    <Comp
      className={className}
      onClick={onClick}
      style={{ ...style, rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      onPointerMove={(e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType !== "mouse") return;
        const r = e.currentTarget.getBoundingClientRect();
        mx.set((e.clientX - r.left) / r.width);
        my.set((e.clientY - r.top) / r.height);
      }}
      onPointerLeave={() => { mx.set(0.5); my.set(0.5); }}
    >
      {children}
    </Comp>
  );
}

export function Reveal({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 26 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

const AVATAR_PAIRS = [["#c4b5fd", "#f0abfc"], ["#67e8f9", "#a78bfa"], ["#fda4af", "#fdba74"], ["#86efac", "#67e8f9"], ["#fde68a", "#f9a8d4"], ["#a5b4fc", "#5eead4"]];
export function Avatar({ name }: { name: string }) {
  const h = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const [a1, a2] = AVATAR_PAIRS[h % AVATAR_PAIRS.length];
  return <span className="tl-avatar" style={{ "--a1": a1, "--a2": a2 } as React.CSSProperties}>{(name[0] || "?").toUpperCase()}</span>;
}

export const isProviderKey = (k: string) => k.startsWith("p:");

export function TileView({ id, item, rank, small }: { id: string; item: TItem; rank?: number; small?: boolean }) {
  const [broken, setBroken] = React.useState(false);
  return (
    <div className={`tl-tile ${isProviderKey(id) ? "prov" : ""}`} title={item.sub ? `${item.n} — ${item.sub}` : item.n} style={{ cursor: "default" }}>
      <div className="tl-tile-img">
        {rank ? <span className="tl-tile-rank">{rank}</span> : null}
        {item.img && !broken ? (
          <img src={sized(item.img, small ? 128 : 256)} alt={item.n} loading="lazy" draggable={false} onError={() => setBroken(true)} />
        ) : (
          <span className="tl-tile-fallback">{item.n}</span>
        )}
      </div>
      <div className="tl-tile-name">{item.n}</div>
    </div>
  );
}

export function labelSize(label: string) {
  const l = label.length;
  return l <= 2 ? 44 : l <= 4 ? 30 : l <= 7 ? 21 : l <= 12 ? 16 : 13;
}

// Rangée en lecture seule (aperçus, page détail).
export function TierRowView({ tier, items, first, showRanks, rankOffset = 0 }: { tier: TTier; items: Record<string, TItem>; first?: boolean; showRanks?: boolean; rankOffset?: number }) {
  return (
    <div className={`tl-trow ${first ? "first" : ""}`} style={{ "--tc": tier.color } as React.CSSProperties}>
      <div className="tl-tlabel">
        <span className="tl-tlabel-txt" style={{ "--fs": labelSize(tier.label) } as React.CSSProperties}>{tier.label}</span>
      </div>
      <div className="tl-tzone">
        {tier.items.map((k, i) => items[k] && <TileView key={k} id={k} item={items[k]} rank={showRanks ? rankOffset + i + 1 : undefined} />)}
        {!tier.items.length && <span className="tl-tzone-empty">—</span>}
      </div>
    </div>
  );
}

export function ThemePill({ theme, themes }: { theme: string; themes?: ThemeInfo[] }) {
  const t = themes?.find((x) => x.key === theme);
  if (!t) return null;
  return <span className="tl-theme-pill" style={{ "--c": t.accent } as React.CSSProperties}>{t.title}</span>;
}

export function ListCard({ l, rank, themes }: { l: ListSummary; rank?: number; themes?: ThemeInfo[] }) {
  const cover = [...l.cover.slice(0, 8)];
  while (cover.length < 4) cover.push({ n: "", c: "rgba(255,255,255,0.08)" });
  return (
    <Link to={`/tier-list/${l.slug}`} className="tl-lcard">
      {rank ? <span className="tl-rank-badge">{rank}</span> : null}
      <div className={`tl-lcard-cover ${l.theme === "providers" ? "prov" : ""}`}>
        {cover.slice(0, 8).map((c, i) => (
          <span key={i} style={{ "--c": c.c } as React.CSSProperties}>
            {c.img ? <img src={sized(c.img, 128)} alt="" loading="lazy" /> : <span className="nm">{c.n}</span>}
          </span>
        ))}
      </div>
      <ThemePill theme={l.theme} themes={themes} />
      <h3 className="tl-lcard-title">{l.title}</h3>
      <div className="tl-lcard-meta">
        <span className="by"><Avatar name={l.author} /><span>{l.author}</span></span>
        <span title="Likes">♥ {l.likes}</span>
        <span title="Vues">◉ {l.views}</span>
        <span title="Commentaires">✎ {l.comments}</span>
      </div>
    </Link>
  );
}

export function Modal({ open, onClose, title, children, foot, size }: {
  open: boolean; onClose: () => void; title: string; children: React.ReactNode; foot?: React.ReactNode; size?: "sm";
}) {
  React.useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [open, onClose]);
  return (
    <Portal>
    <AnimatePresence>
      {open && (
        <motion.div className="tl-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div
            className={`tl-modal ${size || ""}`} role="dialog" aria-modal="true" aria-label={title}
            initial={{ y: 40, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 30, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
          >
            <div className="tl-modal-head">
              <h3>{title}</h3>
              <button className="tl-icon-btn" onClick={onClose} aria-label="Fermer">✕</button>
            </div>
            <div className="tl-modal-body">{children}</div>
            {foot ? <div className="tl-modal-foot">{foot}</div> : null}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </Portal>
  );
}

export function useToast() {
  const [t, setT] = React.useState<{ msg: string; err?: boolean; id: number } | null>(null);
  const show = React.useCallback((msg: string, err?: boolean) => setT({ msg, err, id: Date.now() }), []);
  React.useEffect(() => {
    if (!t) return;
    const h = setTimeout(() => setT(null), 2600);
    return () => clearTimeout(h);
  }, [t]);
  const node = (
    <Portal>
    <AnimatePresence>
      {t && (
        <motion.div key={t.id} className={`tl-toast ${t.err ? "err" : ""}`} role="status"
          initial={{ y: -30, opacity: 0, x: "-50%" }} animate={{ y: 0, opacity: 1, x: "-50%" }} exit={{ y: -20, opacity: 0, x: "-50%" }}>
          {t.msg}
        </motion.div>
      )}
    </AnimatePresence>
    </Portal>
  );
  return { show, node };
}

export const timeAgo = (iso: string) => {
  const s = Math.max(1, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 30) return `il y a ${Math.floor(s / 86400)} j`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
};
