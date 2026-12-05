// web/src/components/DailyWheelCard.tsx
import * as React from "react";
import { useAuth } from "../auth/AuthProvider";
import { getWheelState, type ApiWheelMe } from "../lib/api";
import { LoginModal } from "./LoginModal";
import { DailyWheelModal } from "./DailyWheelModal";
import { HomeRewardCard } from "./HomeRewardCard";
import { FerrisWheel, Ticket } from "lucide-react";

/* ─── helpers ────────────────────────────────────────────────────────── */
function isLeCasinoze(username?: string | null) {
  return String(username || "").trim().toLowerCase() === "lecasinoze";
}
function num(v: any, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/* ─── composant ─────────────────────────────────────────────────────── */
export function DailyWheelCard() {
  const auth      = useAuth() as any;
  const token     = auth?.token ?? null;
  const user      = auth?.user ?? null;
  const patchUser: ((p: any) => void) | undefined = auth?.patchUser;

  const god = isLeCasinoze(user?.username);

  const [loading,  setLoading]  = React.useState(false);
  const [canSpin,  setCanSpin]  = React.useState(false);
  const [segments, setSegments] = React.useState<ApiWheelMe["segments"] | undefined>(undefined);
  const [tickets,  setTickets]  = React.useState<number>(0);

  const [loginOpen, setLoginOpen] = React.useState(false);
  const [wheelOpen, setWheelOpen] = React.useState(false);

  /* ── solde rubis live ── */
  const [rubisLive, setRubisLive] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!token) { setRubisLive(null); setTickets(0); return; }
    const v = Number(user?.rubis ?? 0);
    if (Number.isFinite(v)) setRubisLive(v);
  }, [token, user?.rubis]);

  React.useEffect(() => {
    const onRubisUpdate = (ev: any) => {
      const v = Number(ev?.detail?.rubis);
      if (!Number.isFinite(v)) return;
      setRubisLive(v);
      patchUser?.({ rubis: v });
    };
    window.addEventListener("rubis:update", onRubisUpdate as any);
    return () => window.removeEventListener("rubis:update", onRubisUpdate as any);
  }, [patchUser]);

  /* ── refresh wheel state ── */
  const refresh = React.useCallback(async () => {
    if (!token) { setCanSpin(false); setSegments(undefined); setTickets(0); return; }
    setLoading(true);
    try {
      const r: any = await getWheelState(token);
      const t = Math.max(0, Math.floor(num(r?.tickets, 0)));
      setTickets(t);
      const can = god ? true : !!r?.canSpin || t > 0;
      setCanSpin(can);
      setSegments(Array.isArray(r?.segments) ? r.segments : undefined);
    } catch {
      setCanSpin(god ? true : false);
      setSegments(undefined);
      setTickets(0);
    } finally {
      setLoading(false);
    }
  }, [token, god]);

  React.useEffect(() => { refresh(); }, [refresh]);

  /* ── dérivés ── */
  const displayRubis = Number(rubisLive ?? user?.rubis ?? 0);
  const isReady      = token ? (god || canSpin) : false;
  const isUsed       = token && !loading && !god && !canSpin;

  const subtitle = !token
    ? "Connecte-toi pour tourner"
    : loading
    ? "Chargement…"
    : canSpin
    ? "Prête à tourner"
    : "Reviens demain pour un nouveau tour";

  const btnLabel = !token
    ? "Se connecter"
    : loading
    ? "Chargement…"
    : !god && !canSpin
    ? "Déjà tournée aujourd'hui"
    : "Faire tourner la roue";

  return (
    <>
      <HomeRewardCard
        tone="violet"
        icon={<FerrisWheel size={20} strokeWidth={2.2} />}
        title="Daily Wheel"
        subtitle={subtitle}
        ready={isReady && !loading}
        chip={token ? { label: `💎 ${displayRubis.toLocaleString("fr-FR")}`, title: "Solde rubis" } : null}
        action={{
          label: btnLabel,
          muted: !!isUsed,
          disabled: loading || (!god && !!token && !canSpin),
          onClick: () => {
            if (!token) return setLoginOpen(true);
            if (!god && !canSpin) return;
            setWheelOpen(true);
          },
        }}
      >
        {token && tickets > 0 ? (
          <div className="hrc-line">
            <Ticket size={15} />
            {tickets} ticket{tickets > 1 ? "s" : ""} bonus disponible{tickets > 1 ? "s" : ""}
          </div>
        ) : null}
      </HomeRewardCard>

      <DailyWheelModal
        open={wheelOpen}
        onClose={() => setWheelOpen(false)}
        canSpin={canSpin}
        segments={segments}
        onAfterSpin={refresh}
      />

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
    </>
  );
}
