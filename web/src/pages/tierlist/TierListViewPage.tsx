import * as React from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "../../auth/AuthProvider";
import { LoginModal } from "../../components/LoginModal";
import { setSeo } from "../../lib/seo";
import { errText, tlApi, type Comment, type ListFull, type ListSummary, type ThemeInfo } from "./api";
import { Avatar, ListCard, Magnetic, Modal, Reveal, Root, ThemePill, TierRowView, timeAgo, useToast } from "./ui";
import { renderTierListPng, shareOrDownload } from "./exportPng";

function LikeButton({ liked, likes, onClick }: { liked: boolean; likes: number; onClick: () => void }) {
  const [burst, setBurst] = React.useState(0);
  return (
    <button className={`tl-btn tl-like-burst ${liked ? "liked" : ""}`} onClick={() => { if (!liked) setBurst((b) => b + 1); onClick(); }} aria-pressed={liked}>
      <motion.span key={`h${liked}`} initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 600, damping: 12 }}>{liked ? "♥" : "♡"}</motion.span>
      {likes}
      <AnimatePresence>
        {burst > 0 && (
          <motion.span key={burst} style={{ position: "absolute", inset: 0, pointerEvents: "none" }} initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 0.8 }}>
            {Array.from({ length: 8 }).map((_, i) => (
              <motion.i key={i} style={{ position: "absolute", left: "50%", top: "50%", width: 6, height: 6, borderRadius: 6, background: i % 2 ? "#ff4f86" : "#ffd23f" }}
                initial={{ x: 0, y: 0, scale: 1 }} animate={{ x: Math.cos((i / 8) * Math.PI * 2) * 34, y: Math.sin((i / 8) * Math.PI * 2) * 26, scale: 0 }} transition={{ duration: 0.7, ease: "easeOut" }} />
            ))}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}

export default function TierListViewPage() {
  const { slug = "" } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const { user } = useAuth();
  const toast = useToast();
  const [list, setList] = React.useState<ListFull | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [themes, setThemes] = React.useState<ThemeInfo[]>([]);
  const [comments, setComments] = React.useState<Comment[]>([]);
  const [body, setBody] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [ranks, setRanks] = React.useState(true);
  const [related, setRelated] = React.useState<ListSummary[]>([]);
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [confirmDel, setConfirmDel] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    setList(null); setErr(null);
    tlApi.get(slug).then((l) => {
      if (!alive) return;
      setList(l);
      setSeo({
        title: `${l.title} — tier list de ${l.author} | LunaLive`,
        description: l.description || `La tier list « ${l.title} » de ${l.author} : ${l.itemCount} slots classées de S à F. Like, commente ou fais la tienne.`,
        path: `/tier-list/${l.slug}`,
        robots: l.isPublic ? "index,follow" : "noindex,nofollow",
      });
      if (l.isPublic) {
        tlApi.view(slug);
        tlApi.lists({ theme: l.theme, sort: "likes", limit: 4 }).then((r) => alive && setRelated(r.filter((x) => x.slug !== slug).slice(0, 3))).catch(() => null);
      }
    }).catch((e) => alive && setErr(errText(e)));
    tlApi.comments(slug).then((c) => alive && setComments(c)).catch(() => null);
    tlApi.themes().then((t) => alive && setThemes(t)).catch(() => null);
    return () => { alive = false; };
  }, [slug, user?.id]);

  React.useEffect(() => {
    if ((loc.state as any)?.justSaved) toast.show("Tier list enregistrée ✦");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const theme = themes.find((t) => t.key === list?.theme);
  const accent = theme?.accent;

  const like = async () => {
    if (!user) return setLoginOpen(true);
    if (!list) return;
    const optimistic = { ...list, liked: !list.liked, likes: list.likes + (list.liked ? -1 : 1) };
    setList(optimistic);
    try {
      const r = await tlApi.like(slug);
      setList((l) => (l ? { ...l, liked: r.liked, likes: r.likes } : l));
    } catch (e) {
      setList(list);
      toast.show(errText(e), true);
    }
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return setLoginOpen(true);
    if (body.trim().length < 2) return;
    setSending(true);
    try {
      const c = await tlApi.comment(slug, body.trim());
      setComments((cs) => [c, ...cs]);
      setBody("");
    } catch (er) {
      toast.show(errText(er), true);
    } finally {
      setSending(false);
    }
  };

  const share = async () => {
    const url = `${window.location.origin}/tier-list/${slug}`;
    const nav2 = navigator as any;
    if (nav2.share && window.matchMedia("(hover: none)").matches) {
      try { await nav2.share({ title: list?.title, url }); return; } catch { /* annulé */ }
    }
    try { await navigator.clipboard.writeText(url); toast.show("Lien copié"); } catch { toast.show(url); }
  };

  const exportImg = async () => {
    if (!list) return;
    setExporting(true);
    try {
      const blob = await renderTierListPng({ title: list.title, author: list.author, themeTitle: theme?.title, accent: accent || "#a78bfa", data: list.data, showNames: true });
      await shareOrDownload(blob, `tierlist-${slug}.png`);
    } catch {
      toast.show("Export impossible, réessaie.", true);
    } finally {
      setExporting(false);
    }
  };

  if (err) {
    return (
      <Root>
        <div className="tl-wrap" style={{ paddingTop: 80 }}>
          <div className="tl-empty"><b>Introuvable</b>{err}<div style={{ marginTop: 16 }}><Link className="tl-btn" to="/tier-list">Voir les tier lists</Link></div></div>
        </div>
      </Root>
    );
  }

  let n = 0;
  return (
    <Root accent={accent}>
      <div className="tl-wrap">
        <div className="tl-view-head">
          <div>
            <div className="tl-crumbs"><Link to="/tier-list">Tier lists</Link><span>/</span>{list ? <ThemePill theme={list.theme} themes={themes} /> : null}</div>
            {list ? (
              <>
                <motion.h1 className="tl-view-title" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}>{list.title}</motion.h1>
                {list.description && <p className="tl-view-desc">{list.description}</p>}
                <div className="tl-view-meta">
                  <span className="by"><Avatar name={list.author} />{list.author}</span>
                  <span>{timeAgo(list.createdAt)}</span>
                  <span>◉ {list.views} vue{list.views > 1 ? "s" : ""}</span>
                  <span>✎ {comments.length}</span>
                  {!list.isPublic && <span className="tl-theme-pill">Privée</span>}
                  {list.forkedFrom && <span>inspirée de <Link to={`/tier-list/${list.forkedFrom.slug}`} style={{ textDecoration: "underline" }}>{list.forkedFrom.title}</Link></span>}
                </div>
              </>
            ) : (
              <div className="tl-skel" style={{ height: 120, marginTop: 14, maxWidth: 560 }} />
            )}
          </div>
          {list && (
            <div className="tl-view-actions">
              {list.isPublic && <LikeButton liked={list.liked} likes={list.likes} onClick={like} />}
              <Magnetic><button className="tl-btn primary" onClick={() => nav(`/tier-list/creer?theme=${list.theme}&from=${slug}`)}>Faire la mienne</button></Magnetic>
              <button className="tl-btn" onClick={exportImg} disabled={exporting}>{exporting ? "…" : "⤓ Image"}</button>
              <button className="tl-btn" onClick={share}>Partager</button>
              {list.isOwner && <Link className="tl-btn" to={`/tier-list/${slug}/modifier`}>Modifier</Link>}
              {list.canModerate && <button className="tl-btn danger" onClick={() => setConfirmDel(true)}>Supprimer</button>}
            </div>
          )}
        </div>

        {list ? (
          <>
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
              <div className="tl-seg"><button className={ranks ? "on" : ""} onClick={() => setRanks((v) => !v)} aria-pressed={ranks}># Positions</button></div>
            </div>
            <motion.div className="tl-board" initial="h" animate="v" variants={{ v: { transition: { staggerChildren: 0.06 } } }}>
              {list.data.tiers.map((t, i) => {
                const start = n;
                n += t.items.length;
                return (
                  <motion.div key={t.id} variants={{ h: { opacity: 0, x: -24 }, v: { opacity: 1, x: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } } }}>
                    <TierRowView tier={t} items={list.data.items} first={i === 0} showRanks={ranks} rankOffset={start} />
                  </motion.div>
                );
              })}
            </motion.div>
          </>
        ) : (
          <div className="tl-board">{[0, 1, 2, 3].map((i) => <div key={i} className="tl-skel" style={{ height: 100 }} />)}</div>
        )}

        {list && (
          <Reveal>
            <div className="tl-cta-band">
              <div>
                <h3>Pas d'accord avec {list.author} ?</h3>
                <p>Reprends cette liste comme point de départ et range les slots à ta façon.</p>
              </div>
              <Magnetic><button className="tl-btn primary" onClick={() => nav(`/tier-list/creer?theme=${list.theme}&from=${slug}`)}>Faire ma version →</button></Magnetic>
            </div>
          </Reveal>
        )}

        {list?.isPublic && (
          <section className="tl-section" style={{ marginTop: 48 }}>
            <span className="tl-eyebrow">Discussion</span>
            <h2 className="tl-h2">{comments.length} <em>commentaire{comments.length > 1 ? "s" : ""}</em></h2>
            <form className="tl-comment-form" onSubmit={send}>
              <textarea className="tl-input" maxLength={500} rows={2} placeholder={user ? "Ton avis sur ce classement…" : "Connecte-toi pour commenter"} value={body}
                onChange={(e) => setBody(e.target.value)} onFocus={() => !user && setLoginOpen(true)} />
              <button className="tl-btn primary" disabled={sending || body.trim().length < 2}>Envoyer</button>
            </form>
            <div className="tl-comments">
              <AnimatePresence initial={false}>
                {comments.map((c) => (
                  <motion.div key={c.id} className="tl-comment" layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
                    <Avatar name={c.author} />
                    <div><b>{c.author}</b><time>{timeAgo(c.createdAt)}</time><p>{c.body}</p></div>
                    {c.canDelete ? (
                      <button className="tl-icon-btn" aria-label="Supprimer le commentaire" onClick={async () => {
                        try { await tlApi.deleteComment(c.id); setComments((cs) => cs.filter((x) => x.id !== c.id)); } catch (e) { toast.show(errText(e), true); }
                      }}>✕</button>
                    ) : <span />}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </section>
        )}

        {related.length > 0 && (
          <section className="tl-section">
            <span className="tl-eyebrow">Même thème</span>
            <h2 className="tl-h2">D'autres <em>avis</em></h2>
            <div className="tl-lists">{related.map((l) => <ListCard key={l.slug} l={l} themes={themes} />)}</div>
          </section>
        )}
      </div>

      <Modal open={confirmDel} onClose={() => setConfirmDel(false)} title="Supprimer ?" size="sm"
        foot={<>
          <button className="tl-btn ghost" onClick={() => setConfirmDel(false)}>Annuler</button>
          <button className="tl-btn danger" onClick={async () => {
            try { await tlApi.remove(slug); nav("/tier-list"); } catch (e) { toast.show(errText(e), true); }
          }}>Supprimer définitivement</button>
        </>}>
        <p className="tl-sub">La tier list, ses likes et ses commentaires seront supprimés. Impossible de revenir en arrière.</p>
      </Modal>
      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
      {toast.node}
    </Root>
  );
}

