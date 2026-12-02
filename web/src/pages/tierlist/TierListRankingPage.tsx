import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { setSeo } from "../../lib/seo";
import { sized, tlApi, type CatalogItem, type RankItem, type ThemeInfo } from "./api";
import { Reveal, Root } from "./ui";

export default function TierListRankingPage() {
  const [sp, setSp] = useSearchParams();
  const scope = sp.get("scope") || "slots";
  const [themes, setThemes] = React.useState<ThemeInfo[]>([]);
  const [providers, setProviders] = React.useState<CatalogItem[]>([]);
  const [data, setData] = React.useState<{ items: RankItem[]; byProvider: Record<string, RankItem[]> | null } | null>(null);

  React.useEffect(() => {
    setSeo({
      title: "Classement des slots par la communauté | LunaLive",
      description: "Le verdict de la communauté LunaLive : les slots et les providers les mieux classés dans toutes les tier lists publiques, et le top 5 de chaque provider.",
      path: "/tier-list/classement",
    });
    tlApi.themes().then(setThemes).catch(() => null);
    tlApi.providers().then(setProviders).catch(() => null);
  }, []);
  React.useEffect(() => {
    setData(null);
    tlApi.rankings(scope).then((r) => setData({ items: r.items, byProvider: r.byProvider })).catch(() => setData({ items: [], byProvider: null }));
  }, [scope]);

  const logo = (name?: string) => providers.find((p) => p.n === name)?.img;
  const tabs = [
    { key: "slots", label: "Toutes les slots" },
    { key: "providers", label: "Providers" },
    ...themes.filter((t) => t.kind === "slots").map((t) => ({ key: `theme:${t.key}`, label: t.title })),
  ];
  const accent = scope.startsWith("theme:") ? themes.find((t) => `theme:${t.key}` === scope)?.accent : undefined;
  const items = data?.items || [];
  const isProv = scope === "providers";

  return (
    <Root accent={accent}>
      <div className="tl-wrap" style={{ paddingTop: 34 }}>
        <div className="tl-crumbs"><Link to="/tier-list">Tier lists</Link><span>/</span><span>Classement</span></div>
        <Reveal>
          <span className="tl-eyebrow" style={{ marginTop: 18 }}>Le verdict de la commu</span>
          <h1 className="tl-h2" style={{ fontSize: "clamp(44px, 7vw, 92px)" }}>Le <em>classement</em></h1>
          <p className="tl-sub">Calculé sur toutes les tier lists publiques. Une slot placée en premier dans la rangée du haut vaut 100 points, la dernière de la rangée du bas tend vers 0 ; on fait la moyenne.</p>
        </Reveal>

        <div className="tl-chips" style={{ marginTop: 24 }}>
          {tabs.map((t) => (
            <button key={t.key} className={`tl-chip ${scope === t.key ? "on" : ""}`} onClick={() => setSp(t.key === "slots" ? {} : { scope: t.key }, { replace: true })}>{t.label}</button>
          ))}
        </div>

        {data === null ? (
          <div className="tl-skel" style={{ height: 360, marginTop: 28 }} />
        ) : !items.length ? (
          <div className="tl-empty"><b>Pas encore de votes</b>Le classement se remplit à chaque tier list publiée sur ce thème. <div style={{ marginTop: 14 }}><Link className="tl-btn primary" to={`/tier-list/creer?theme=${scope.startsWith("theme:") ? scope.slice(6) : isProv ? "providers" : "big-bass"}`}>Lancer la première</Link></div></div>
        ) : (
          <>
            {items.length >= 3 && (
              <div className="tl-podium">
                {[items[1], items[0], items[2]].map((it, i) => (
                  <motion.div key={`${scope}${it.key}`} className={`tl-pod ${i === 1 ? "first" : ""}`} initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: [0.12, 0, 0.24][i], duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
                    <span className="tl-pod-rank">{[2, 1, 3][i]}</span>
                    {it.img ? <img src={sized(it.img, 256)} alt={it.n} style={isProv ? { objectFit: "contain", padding: 18, background: "#0c0917" } : undefined} /> : null}
                    <div className="tl-pod-name">{it.n}</div>
                    <div className="tl-pod-score">{it.score.toFixed(1)} pts · {it.votes} vote{it.votes > 1 ? "s" : ""}</div>
                  </motion.div>
                ))}
              </div>
            )}
            <div className="tl-rlist">
              {items.slice(items.length >= 3 ? 3 : 0, 60).map((it, i) => (
                <motion.div key={`${scope}${it.key}`} className="tl-rrow" initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.4 }}>
                  <span className="n">{i + (items.length >= 3 ? 4 : 1)}</span>
                  {it.img ? <img className={isProv ? "logo" : ""} src={sized(it.img, 128)} alt="" loading="lazy" /> : <span />}
                  <span className="t"><b>{it.n}</b><small>{it.sub ? `${it.sub} · ` : ""}{it.votes} vote{it.votes > 1 ? "s" : ""} · {it.topTier}× en tête</small></span>
                  <span className="tl-meter"><span className="tl-meter-bar"><i style={{ width: `${it.score}%` }} /></span><div className="tl-meter-num">{it.score.toFixed(1)}</div></span>
                </motion.div>
              ))}
            </div>
          </>
        )}

        {scope === "slots" && data?.byProvider && Object.keys(data.byProvider).length > 0 && (
          <section className="tl-section">
            <Reveal>
              <span className="tl-eyebrow">Par provider</span>
              <h2 className="tl-h2">Le <em>top 5</em> de chaque maison</h2>
            </Reveal>
            <div className="tl-provtops">
              {Object.entries(data.byProvider)
                .sort((a, b) => b[1].reduce((s, x) => s + x.votes, 0) - a[1].reduce((s, x) => s + x.votes, 0))
                .slice(0, 12)
                .map(([prov, list]) => (
                  <Reveal key={prov} className="tl-provtop">
                    <h3>{logo(prov) ? <img src={logo(prov)} alt="" /> : null}{prov}</h3>
                    <ol>
                      {list.map((it, i) => (
                        <li key={it.key}>
                          <span>{i + 1}</span>
                          {it.img ? <img src={sized(it.img, 128)} alt="" loading="lazy" /> : <span />}
                          <b>{it.n}</b>
                          <em>{it.score.toFixed(0)}</em>
                        </li>
                      ))}
                    </ol>
                  </Reveal>
                ))}
            </div>
          </section>
        )}
      </div>
    </Root>
  );
}
