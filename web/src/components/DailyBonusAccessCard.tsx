// web/src/components/DailyBonusAccessCard.tsx
import * as React from "react";
import { useAuth } from "../auth/AuthProvider";
import { getDailyBonusState, publicListContentTabs, type ApiPublicContentTab } from "../lib/api";
import { DailyBonusAgendaModal, type DailyBonusState } from "./DailyBonusAgendaModal";
import { contentVersionFromItem, isUnread } from "../lib/unread_seen";
import { HomeRewardCard } from "./HomeRewardCard";
import { LoginModal } from "./LoginModal";
import { Gift } from "lucide-react";

/* ─── helpers ──────────────────────────────────────────────────────── */
type Role = "viewer" | "moderator" | "streamer" | "admin";

function roleRank(r: any): number {
  const v = String(r || "viewer").toLowerCase();
  if (v === "admin")                    return 3;
  if (v === "streamer")                 return 2;
  if (v === "moderator" || v === "mod") return 1;
  return 0;
}

function canSee(minRole: Role, userRole: any) {
  return roleRank(userRole) >= roleRank(minRole);
}

function versionFromAnyItem(item: any) {
  return contentVersionFromItem({
    ...item,
    updatedAt: (item as any)?.updatedAt ?? (item as any)?.updated_at,
  } as any);
}

/* ─── composant ────────────────────────────────────────────────────── */
export function DailyBonusAccessCard() {
  const auth     = useAuth() as any;
  const token    = auth?.token ?? null;
  const userRole: Role = String(auth?.user?.role || "viewer").toLowerCase() as any;

  const [unreadAny, setUnreadAny] = React.useState(false);

  const reloadUnread = React.useCallback(async () => {
    if (!token) { setUnreadAny(false); return; }
    try {
      const r: any = await publicListContentTabs();
      const items  = Array.isArray(r?.items) ? (r.items as ApiPublicContentTab[]) : [];

      const visible = items.filter((it: any) => {
        const minRole = String(it?.min_role || "viewer").toLowerCase() as Role;
        return canSee(minRole, userRole);
      });

      const results = visible.map((it: any) => {
        const key = String(it?.key || "").trim();
        if (!key) return false;
        const v = versionFromAnyItem(it);
        return v ? isUnread(`content:${key}`, v) : false;
      });

      setUnreadAny(results.some(Boolean));
    } catch {
      setUnreadAny(false);
    }
  }, [token, userRole]);

  React.useEffect(() => { reloadUnread(); }, [reloadUnread]);

  React.useEffect(() => {
    const onSeen    = () => reloadUnread();
    const onStorage = () => reloadUnread();
    window.addEventListener("ll:content-seen", onSeen    as any);
    window.addEventListener("storage",         onStorage as any);
    return () => {
      window.removeEventListener("ll:content-seen", onSeen    as any);
      window.removeEventListener("storage",         onStorage as any);
    };
  }, [reloadUnread]);

  const [state,   setState]   = React.useState<DailyBonusState | null>(null);
  const [open,    setOpen]    = React.useState(false);
  const [opening, setOpening] = React.useState(false);
  const [loginOpen, setLoginOpen] = React.useState(false);

  const openAgenda = React.useCallback(async () => {
    if (!token) return;
    if (state?.ok) { setOpen(true); return; }
    setOpening(true);
    try {
      const s = await getDailyBonusState(token);
      if (s?.ok) setState(s as any);
      setOpen(true);
    } catch (e) {
      console.error(e);
    } finally {
      setOpening(false);
    }
  }, [token, state]);

  /* ── dérivés ── */
  const isReady = !!token && unreadAny;

  const subtitle = !token
    ? "Connecte-toi pour voir l'agenda"
    : opening
    ? "Chargement…"
    : unreadAny
    ? "Nouveautés disponibles"
    : "Agenda et récompenses du jour";

  return (
    <>
      <HomeRewardCard
        tone="amber"
        icon={<Gift size={20} strokeWidth={2.2} />}
        title="Daily Bonus"
        subtitle={subtitle}
        ready={isReady && !opening}
        action={{
          label: !token ? "Se connecter" : opening ? "Chargement…" : "Ouvrir l'agenda",
          muted: !isReady,
          disabled: opening,
          onClick: () => {
            if (!token) return setLoginOpen(true);
            void openAgenda();
          },
        }}
      />

      {open && state?.ok ? (
        <DailyBonusAgendaModal
          state={state}
          onState={(s) => setState(s)}
          onClose={() => setOpen(false)}
        />
      ) : null}

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
    </>
  );
}
