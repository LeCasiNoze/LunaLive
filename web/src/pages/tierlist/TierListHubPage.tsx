import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { useAuth } from "../../auth/AuthProvider";
import { setSeo } from "../../lib/seo";
import { sized, tlApi, type ListSummary, type RankItem, type Stats, type TData, type ThemeInfo } from "./api";
import { CountUp, ListCard, Magnetic, Reveal, Root, Tilt, TierRowView } from "./ui";

const SORTS = [
  { key: "trending", label: "Tendances" },
  { key: "likes", label: "Plus likées" },
  { key: "views", label: "Plus vues" },
  { key: "recent", label: "Récentes" },
];
const PAGE = 12;

function HeroBoard({ theme }: { theme?: ThemeInfo }) {
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rx = useSpring(useTransform(my, [-0.5, 0.5], [12, -4]), { stiffness: 120, damping: 18 });
  const ry = useSpring(useTransform(mx, [-0.5, 0.5], [-16, 10]), { stiffness: 120, damping: 18 });
  React.useEffect(() => {
    if (window.matchMedia("(hover: none)").matches) return;
    const on = (e: PointerEvent) => { mx.set(e.clientX / window.innerWidth - 0.5); my.set(e.clientY / window.innerHeight - 0.5); };
    window.addEventListener("pointermove", on, { passive: true });
    return () => window.removeEventListener("pointermove", on);
  }, [mx, my]);
  const covers = theme?.covers || [];
  const items: TData["items"] = {};
  covers.forEach((c, i) => (items[`s:${i}`] = { n: "", img: c }));
  const rows = [
    { id: "s", label: "S", color: "#ff3d6e", items: ["s:0", "s:1", "s:2"] },
    { id: "a", label: "A", color: "#ffd23f", items: ["s:3", "s:4", "s:5"] },
    { id: "b", label: "B", color: "#3ddc97", items: ["s:6", "s:7"] },
  ].map((r) => ({ ...r, items: r.items.filter((k) => items[k]) }));
  return (
    <div className="tl-hero-stage">
      <motion.div className="tl-hero-board" style={{ rotateX: rx, rotateY: ry, ["--tl-tile" as string]: "78px" }}
        initial={{ opacity: 0, y: 40, rotateX: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: [0.22, 1, 0.36, 1] }}>
        <div className="tl-board tl-names-off tl-float">
          {rows.map((r, i) => <TierRowView key={r.id} tier={r} items={items} first={i === 0} />)}
        </div>
        {theme && (
          <div className="tl-hero-badge b2">
            <span style={{ fontSize: 22 }}>🎣</span>
            <span><small>Thème vedette</small>{theme.title} · {theme.count} slots</span>
          </div>
        )}
        <div className="tl-hero-badge b1">
          <span className="tl-heart">♥</span>
          <span><small>Communauté</small>Like, commente, refais la tienne</span>
        </div>
      </motion.div>
    </div>
  );
}

function ThemeCard({ t, onPick }: { t: ThemeInfo; onPick: (k: string) => void }) {
  const fan = t.covers.slice(0, 3);
  return (
    <Tilt as="button" className={`tl-theme ${t.kind === "free" ? "free" : ""}`} style={{ "--c": t.accent } as React.CSSProperties} onClick={() => onPick(t.key)}>
      <div className={`tl-theme-fan ${t.kind === "providers" ? "prov" : ""}`}>
        {t.kind === "free" ? (
          <span className="tl-theme-plus">+</span>
        ) : (
          fan.map((c, i) => (
            <img key={i} src={sized(c, 256)} alt="" loading="lazy"
              style={{ left: `calc(${i * 30}% + ${i === 1 ? 0 : 4}px)`, transform: `rotate(${[-8, 0, 7][i]}deg) translateY(${i === 1 ? -4 : 6}px)`, zIndex: i === 1 ? 2 : 1 }} />
          ))
        )}
      </div>
      <div className="tl-theme-title">{t.title}</div>
      <div className="tl-theme-tag">{t.tagline}</div>
      <div className="tl-theme-meta">
        <span>{t.kind === "free" ? "Catalogue complet" : `${t.count} ${t.kind === "providers" ? "providers" : "slots"}`}{t.lists ? ` · ${t.lists} listes` : ""}</span>
        <span className="tl-theme-go" aria-hidden="true">→</span>
      </div>
    </Tilt>
  );
}

export default function TierListHubPage() {
  const nav = useNavigate();
  const { user } = useAuth();
  const [themes, setThemes] = React.useState<ThemeInfo[]>([]);
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [sort, setSort] = React.useState("trending");
  const [themeFilter, setThemeFilter] = React.useState("");
  const [q, setQ] = React.useState("");
  const [lists, setLists] = React.useState<ListSummary[] | null>(null);
  const [more, setMore] = React.useState(false);
  const [top, setTop] = React.useState<RankItem[]>([]);
  const [mine, setMine] = React.useState<ListSummary[]>([]);

  React.useEffect(() => {
    setSeo({
      title: "Tier list de slots — classe tes machines à sous | LunaLive",
      description: "Crée ta tier list de slots (Big Bass, Gates of Olympus, Le Bandit, providers…), exporte-la en image et compare-la au verdict de la communauté LunaLive.",
      path: "/tier-list",
    });
    tlApi.themes().then(setThemes).catch(() => null);
    tlApi.stats().then(setStats).catch(() => null);
    tlApi.rankings("slots").then((r) => setTop(r.items.slice(0, 3))).catch(() => null);
  }, []);
  React.useEffect(() => { if (user) tlApi.mine().then(setMine).catch(() => null); }, [user]);

  React.useEffect(() => {
    let alive = true;
    setLists(null);
    const h = setTimeout(() => {
      tlApi.lists({ sort, theme: themeFilter || undefined, q: q.trim() || undefined, limit: PAGE })
        .then((r) => { if (alive) { setLists(r); setMore(r.length === PAGE); } })
        .catch(() => alive && setLists([]));
    }, q ? 300 : 0);
    return () => { alive = false; clearTimeout(h); };
  }, [sort, themeFilter, q]);

  const loadMore = async () => {
    const r = await tlApi.lists({ sort, theme: themeFilter || undefined, q: q.trim() || undefined, limit: PAGE, offset: lists?.length || 0 }).catch(() => []);
    setLists((l) => [...(l || []), ...r]);
    setMore(r.length === PAGE);
  };

  const pick = (k: string) => nav(`/tier-list/creer?theme=${encodeURIComponent(k)}`);
  const featured = themes.find((t) => t.key === "big-bass");
  const marquee = themes.flatMap((t) => (t.kind === "slots" ? t.covers : [])).slice(0, 36);

  return (
    <Root>
      <div className="tl-wrap">
        <section className="tl-hero">
          <div>
            <motion.span className="tl-eyebrow" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }}>LunaLive · Tier lists</motion.span>
            <h1 className="tl-hero-title">
              <motion.span className="l1" initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>Classe</motion.span>
              <motion.span className="l2" initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}>tes slots.</motion.span>
            </h1>
            <motion.p className="tl-hero-lede" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
              Glisse tes machines de <b>S</b> à <b>F</b>, de la meilleure à la pire. Big Bass, Gates, la famille « Le », les providers… <b>exporte ton image</b> et compare-la au verdict de la commu.
            </motion.p>
            <motion.div className="tl-hero-ctas" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}>
              <Magnetic><button className="tl-btn primary hero" onClick={() => pick("big-bass")}>Classer les Big Bass →</button></Magnetic>
              <a className="tl-btn hero" style={{ animation: "none" }} href="#themes">Tous les thèmes</a>
            </motion.div>
            <div className="tl-stats">
              <div className="tl-stat"><CountUp value={stats?.slots || 0} /><span>slots au catalogue</span></div>
              <div className="tl-stat"><CountUp value={stats?.providers || 0} /><span>providers</span></div>
              <div className="tl-stat"><CountUp value={stats?.lists || 0} /><span>tier lists</span></div>
              <div className="tl-stat"><CountUp value={stats?.likes || 0} /><span>likes</span></div>
            </div>
          </div>
          <HeroBoard theme={featured} />
        </section>
      </div>

      {marquee.length > 8 && (
        <div aria-hidden="true">
          <div className="tl-marquee"><div className="tl-marquee-track">{[...marquee, ...marquee].map((c, i) => <img key={i} src={sized(c, 256)} alt="" loading="lazy" />)}</div></div>
          <div className="tl-marquee rev" style={{ marginTop: 0 }}><div className="tl-marquee-track">{[...marquee.slice().reverse(), ...marquee.slice().reverse()].map((c, i) => <img key={i} src={sized(c, 256)} alt="" loading="lazy" />)}</div></div>
        </div>
      )}

      <div className="tl-wrap">
        {mine.length > 0 && (
          <section className="tl-section">
            <Reveal>
              <span className="tl-eyebrow">Ton atelier</span>
              <h2 className="tl-h2">Mes <em>tier lists</em></h2>
            </Reveal>
            <div className="tl-lists">{mine.slice(0, 6).map((l) => <ListCard key={l.slug} l={l} themes={themes} />)}</div>
          </section>
        )}

        <section className="tl-section" id="themes" style={{ scrollMarginTop: 80 }}>
          <Reveal>
            <span className="tl-eyebrow">Étape 1</span>
            <h2 className="tl-h2">Choisis ton <em>terrain</em></h2>
            <p className="tl-sub">Chaque thème charge directement toutes les slots de la famille, jaquettes comprises. Tu peux en ajouter ou en retirer ensuite.</p>
          </Reveal>
          <div className="tl-themes">
            {themes.length
              ? themes.map((t, i) => <Reveal key={t.key} delay={Math.min(i, 8) * 0.04}><ThemeCard t={t} onPick={pick} /></Reveal>)
              : Array.from({ length: 8 }).map((_, i) => <div key={i} className="tl-skel" style={{ height: 248 }} />)}
          </div>
        </section>

        <section className="tl-section">
          <Reveal className="tl-row-head">
            <div>
              <span className="tl-eyebrow">Communauté</span>
              <h2 className="tl-h2">Les tier lists <em>de la commu</em></h2>
            </div>
            <div className="tl-tabs" role="tablist">
              {SORTS.map((s) => (
                <button key={s.key} role="tab" aria-selected={sort === s.key} className={sort === s.key ? "on" : ""} onClick={() => setSort(s.key)}>
                  {sort === s.key && <motion.span layoutId="tl-sort-pill" className="pill" transition={{ type: "spring", stiffness: 400, damping: 34 }} />}
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
          </Reveal>
          <div style={{ display: "flex", gap: 10, marginTop: 18, flexWrap: "wrap", alignItems: "center" }}>
            <input className="tl-input" style={{ maxWidth: 280, height: 40 }} placeholder="Chercher un titre ou un pseudo" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="tl-chips" style={{ flex: 1, minWidth: 0 }}>
              <button className={`tl-chip ${!themeFilter ? "on" : ""}`} onClick={() => setThemeFilter("")}>Tous</button>
              {themes.map((t) => <button key={t.key} className={`tl-chip ${themeFilter === t.key ? "on" : ""}`} onClick={() => setThemeFilter(themeFilter === t.key ? "" : t.key)}>{t.title}</button>)}
            </div>
          </div>
          {lists === null ? (
            <div className="tl-lists">{[0, 1, 2].map((i) => <div key={i} className="tl-skel" style={{ height: 260 }} />)}</div>
          ) : lists.length ? (
            <>
              <div className="tl-lists">{lists.map((l, i) => <ListCard key={l.slug} l={l} themes={themes} rank={sort === "likes" && !q && i < 3 ? i + 1 : undefined} />)}</div>
              {more && <div className="tl-more"><button className="tl-btn" onClick={loadMore}>Voir plus</button></div>}
            </>
          ) : (
            <div className="tl-empty"><b>Encore aucune liste ici</b>Sois le premier : choisis un thème au-dessus et publie ta tier list.</div>
          )}
        </section>

        <section className="tl-section">
          <Reveal className="tl-row-head">
            <div>
              <span className="tl-eyebrow">Le verdict</span>
              <h2 className="tl-h2">Le podium <em>de la commu</em></h2>
              <p className="tl-sub">Chaque tier list publiée vote : une slot en haut à gauche du S rapporte le maximum. On fait la moyenne de toutes les listes.</p>
            </div>
            <Link className="tl-btn" to="/tier-list/classement">Classement complet →</Link>
          </Reveal>
          {top.length >= 3 ? (
            <div className="tl-podium">
              {[top[1], top[0], top[2]].map((it, i) => (
                <Reveal key={it.key} delay={[0.1, 0, 0.2][i]} className={`tl-pod ${i === 1 ? "first" : ""}`}>
                  <span className="tl-pod-rank">{[2, 1, 3][i]}</span>
                  {it.img ? <img src={sized(it.img, 256)} alt={it.n} /> : null}
                  <div className="tl-pod-name">{it.n}</div>
                  <div className="tl-pod-score">{it.score.toFixed(1)} pts · {it.votes} vote{it.votes > 1 ? "s" : ""}</div>
                </Reveal>
              ))}
            </div>
          ) : (
            <div className="tl-empty"><b>Le podium se remplit</b>Il apparaît dès que trois slots ont été classées dans des tier lists publiques.</div>
          )}
        </section>

        <Reveal>
          <div className="tl-cta-band" style={{ marginTop: 72 }}>
            <div>
              <h3>Ton classement fera-t-il l'unanimité ?</h3>
              <p>Crée, exporte en image, partage sur ton Discord ou ton stream.</p>
            </div>
            <Magnetic><button className="tl-btn primary" onClick={() => pick("free")}>Partir de zéro</button></Magnetic>
          </div>
        </Reveal>
      </div>
    </Root>
  );
}
