// web/src/components/QuestsHomeCard.tsx
//
// Carte d'accès aux quêtes sur la home (coque commune HomeRewardCard).
//
// Logique : on affiche la première section (daily → weekly → monthly) qui
// contient encore des quêtes non complétées. À l'intérieur, on affiche la
// première quête non claim (la plus proche du complete pour motiver).

import * as React from "react";
import { useAuth } from "../auth/AuthProvider";
import { getQuests, type Quest, type QuestType } from "../lib/api_quests";
import { QuestsModal } from "./QuestsModal";
import { HomeRewardCard } from "./HomeRewardCard";
import { LoginModal } from "./LoginModal";
import { Target } from "lucide-react";

const TYPE_LABEL: Record<QuestType, string> = {
  daily: "Quotidienne",
  weekly: "Hebdo",
  monthly: "Mensuelle",
};

const TYPE_ICON: Record<QuestType, string> = {
  daily: "☀️",
  weekly: "📅",
  monthly: "🌙",
};

function fmtMetricUnit(metric: string): string {
  const map: Record<string, string> = {
    chat_msg: "msg",
    watch_min: "min",
    call: "calls",
    streamer_visit: "streamers",
    discord_claim: "/claim",
    discord_blackjack: "parties",
    rain_catch: "rain",
    chest_open: "coffres",
    prediction_bet: "bets",
    daily_claim: "bonus",
    sub_send: "sub",
    login: "",
  };
  return map[metric] || "";
}

export function QuestsHomeCard() {
  const { token } = useAuth() as any;
  const [quests, setQuests] = React.useState<Quest[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [open, setOpen] = React.useState(false);
  const [loginOpen, setLoginOpen] = React.useState(false);

  const reload = React.useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const r = await getQuests();
      setQuests(r.quests);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, [token]);

  React.useEffect(() => {
    reload();
    if (!token) return;
    const id = setInterval(reload, 90_000);
    return () => clearInterval(id);
  }, [reload, token]);

  // Détermine la section active : la première (daily→weekly→monthly) qui a
  // au moins une quête NON claim. Si tout est claim, on tombe sur "all done".
  const sectionForDisplay = React.useMemo<QuestType | null>(() => {
    const types: QuestType[] = ["daily", "weekly", "monthly"];
    for (const t of types) {
      const list = quests.filter((q) => q.type === t);
      if (list.length === 0) continue;
      const remaining = list.filter((q) => !q.claimedAt);
      if (remaining.length > 0) return t;
    }
    return null;
  }, [quests]);

  const sectionList = React.useMemo(
    () => (sectionForDisplay ? quests.filter((q) => q.type === sectionForDisplay) : []),
    [quests, sectionForDisplay]
  );

  const claimed = sectionList.filter((q) => q.claimedAt).length;
  const total = sectionList.length;
  const claimableInSection = sectionList.filter((q) => q.claimable).length;

  // Quête à mettre en avant : claimable d'abord (ready), sinon la plus avancée non claim
  const featured = React.useMemo(() => {
    if (sectionList.length === 0) return null;
    const claimable = sectionList.find((q) => q.claimable);
    if (claimable) return claimable;
    const remaining = sectionList.filter((q) => !q.claimedAt);
    if (remaining.length === 0) return null;
    return remaining
      .slice()
      .sort((a, b) => b.progress / b.target - a.progress / a.target)[0];
  }, [sectionList]);

  const hasAny = quests.length > 0;
  const pct = featured ? Math.min(100, Math.round((featured.progress / Math.max(1, featured.target)) * 100)) : 0;
  const unit = featured ? fmtMetricUnit(featured.metric) : "";

  const subtitle = !token
    ? "Connecte-toi pour voir tes quêtes"
    : loading
    ? "Chargement…"
    : !hasAny
    ? "Aucune quête active"
    : sectionForDisplay
    ? `${TYPE_ICON[sectionForDisplay]} ${TYPE_LABEL[sectionForDisplay]} · ${claimed}/${total}`
    : "Toutes les quêtes sont terminées";

  return (
    <>
      <HomeRewardCard
        tone="emerald"
        icon={<Target size={20} strokeWidth={2.2} />}
        title="Quêtes"
        subtitle={subtitle}
        ready={claimableInSection > 0}
        chip={
          claimableInSection > 0
            ? { label: `${claimableInSection} prête${claimableInSection > 1 ? "s" : ""}`, tone: "ready" }
            : null
        }
        action={{
          label: !token ? "Se connecter" : claimableInSection > 0 ? "Récupérer mes récompenses" : "Voir toutes les quêtes",
          muted: claimableInSection === 0,
          onClick: () => (token ? setOpen(true) : setLoginOpen(true)),
        }}
      >
        {token && featured ? (
          <>
            <div className="hrc-quest-title">{featured.title}</div>
            <div className="hrc-bar"><span style={{ width: `${pct}%` }} /></div>
            <div className="hrc-meta">
              <span>
                {Math.min(featured.progress, featured.target)}/{featured.target}
                {unit ? ` ${unit}` : ""}
              </span>
              <span className="hrc-reward">
                {featured.rewardRubis > 0 ? `+${featured.rewardRubis} 💎` : featured.rewardMeta?.title_code ? "🎖 Titre" : ""}
              </span>
            </div>
          </>
        ) : null}
      </HomeRewardCard>

      <QuestsModal open={open} onClose={() => setOpen(false)} onClaimed={reload} />
      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
    </>
  );
}
