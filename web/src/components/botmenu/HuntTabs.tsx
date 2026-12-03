// web/src/pages/dashboard/sections/bot/modules/HuntTabs.tsx
import * as React from "react";
import { Settings } from "lucide-react";
import { useSlotNavigation } from "./useSlotNavigation";
import {
  getCallsHuntState,
  callsHuntBonusDrop,
  callsHuntOpen,
  callsHuntPay,
  callsHuntSetStart,
  callsHuntSetBet,
  callsHuntReset,
  type ApiCallsHuntState,
  type ApiHuntBonusDrop,
} from "../../lib/api";

import {
  getCallsBans,
  banCalls,
  unbanCalls,
  getCallsProviderPolicy,
  setCallsProviderPolicy,
  allowCallsProviders,
  unallowCallsProviders,
  allowOnlyCallsProvider,
  type ApiCallBanRow,
} from "../../lib/api";

const fmtEur = (n: any) => `${(Number(n) || 0).toFixed(2)}€`;

function apiBase() {
  return (import.meta as any).env?.VITE_API_BASE || "https://lunalive-api.onrender.com";
}

const CALLS_QUEUE_CHANGED_EVT = "calls:queue-changed";

type SlotItem = { name: string; provider: string | null; imageUrl?: string | null };

function asArr<T>(v: any): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function uniqStr(list: string[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of list) {
    const k = String(s || "").trim();
    if (!k) continue;
    const key = k.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(k);
  }
  return out;
}

function normProvider(p: any) {
  return String(p ?? "").trim();
}

function getOpening(s: ApiCallsHuntState | null) {
  if (!s) return false;
  const phase = (s as any)?.hunt?.phase;
  return s.mode === "open" || (s as any).opening === true || phase === "open" || (s as any)?.hunt?.opened === true;
}

function getStartRaw(s: ApiCallsHuntState | null): number | null {
  if (!s) return null;
  const v = (s as any).startEur ?? (s as any)?.hunt?.start ?? null;
  if (v === null || typeof v === "undefined") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pickBonusDrops(s: ApiCallsHuntState | null): ApiHuntBonusDrop[] {
  if (!s) return [];
  const anyS: any = s;

  const explicit = asArr<ApiHuntBonusDrop>(anyS.bonusDrops);
  if (explicit.length) return explicit;

  const alt1 = asArr<ApiHuntBonusDrop>(anyS.bonus);
  if (alt1.length) return alt1;

  const alt2 = asArr<ApiHuntBonusDrop>(anyS.hunt?.bonusDrops ?? anyS.hunt?.bonus);
  if (alt2.length) return alt2;

  const list = asArr<any>(anyS.queue ?? anyS.items ?? anyS.calls ?? []);
  return list
    .filter((it) => Number(it?.betEur ?? it?.bet ?? 0) > 0)
    .map((it) => ({
      id: it.id,
      slotName: it.slotName ?? it.name,
      provider: it.provider ?? null,
      username: it.username ?? null,
      imageUrl: it.imageUrl ?? it.image_url ?? null,
      betEur: Number(it.betEur ?? it.bet ?? 0) || 0,
      payEur: it.payEur ?? it.pay ?? null,
    }));
}

function Panel({ title, right, children }: any) {
  return (
    <div className="panel huntPanel" style={{ padding: 14, borderRadius: 18 }}>
      <div className="panelTitle" style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
        <span>{title}</span>
        {right ? <span>{right}</span> : null}
      </div>
      <div style={{ marginTop: 10 }}>{children}</div>
    </div>
  );
}

function SmallBtn(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const disabled = !!props.disabled;

  return (
    <button
      type={(props as any).type ?? "button"}
      {...props}
      className={`btnGhostInline ${props.className ?? ""}`.trim()}
      style={{
        padding: "10px 12px",
        borderRadius: 14,
        fontWeight: 950,

        // ✅ force comportement bouton
        cursor: disabled ? "not-allowed" : "pointer",
        pointerEvents: disabled ? "none" : "auto",

        ...(props.style || {}),
      }}
    />
  );
}


function Thumb({ url }: { url?: string | null }) {
  return (
    <div
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        overflow: "hidden",
        border: "1px solid rgba(255,255,255,0.10)",
        background: "rgba(0,0,0,0.12)",
        flex: "0 0 auto",
      }}
    >
      {url ? (
        <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      ) : (
        <div className="muted" style={{ width: "100%", height: "100%", display: "grid", placeItems: "center", fontWeight: 900 }}>
          ?
        </div>
      )}
    </div>
  );
}

export function HuntTabs({
  token,
  streamerSlug,
  canModerate,
  canNavigateSlots = false,
}: {
  token: string;
  streamerSlug: string;
  canModerate: boolean;
  canNavigateSlots?: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const [state, setState] = React.useState<ApiCallsHuntState | null>(null);

  const [showOpts, setShowOpts] = React.useState(false);
  const slotNavigation = useSlotNavigation(streamerSlug, canNavigateSlots && canModerate);
  const farmActionBusy = React.useRef(false);
  const [generateCount,setGenerateCount]=React.useState(10);
  const [generateMessage,setGenerateMessage]=React.useState<string|null>(null);
  const [exportCode,setExportCode]=React.useState<string|null>(null);
  const [importCode,setImportCode]=React.useState("");
  const [shareMessage,setShareMessage]=React.useState<string|null>(null);
  const generationRequest=React.useRef<{slug:string,count:number,id:string}|null>(null);
  const generationBusy=React.useRef(false);


  const [optsSection, setOptsSection] = React.useState<"options" | "bans">("options");
  const [bansTab, setBansTab] = React.useState<"slot" | "provider">("slot");

  const [startInp, setStartInp] = React.useState("");
  const [payInp, setPayInp] = React.useState("");

  const [showStartEdit, setShowStartEdit] = React.useState(false);

  const [askBet, setAskBet] = React.useState(false);
  const [bonusBetInp, setBonusBetInp] = React.useState("");

  const [gg, setGg] = React.useState(false);

  const editingStartRef = React.useRef(false);
  const inFlightRef = React.useRef(false);

  // ===== BANS (slots/providers) =====
  const [bansLoading, setBansLoading] = React.useState(false);
  const [slotBans, setSlotBans] = React.useState<ApiCallBanRow[]>([]);
  const [providerBans, setProviderBans] = React.useState<ApiCallBanRow[]>([]);

  // slot suggestions (ban slot)
  const [slotQ, setSlotQ] = React.useState("");
  const [slotSug, setSlotSug] = React.useState<SlotItem[]>([]);
  const [slotPick, setSlotPick] = React.useState<SlotItem | null>(null);
  const [slotSugLoading, setSlotSugLoading] = React.useState(false);

  // provider catalog + suggestions
  const [providerCatalog, setProviderCatalog] = React.useState<string[]>([]);
  const [providerQ, setProviderQ] = React.useState("");
  const [providerPick, setProviderPick] = React.useState<string | null>(null);

  // provider policy
  const [policyMode, setPolicyMode] = React.useState<"allow_all" | "allow_only">("allow_all");
  const [allowedProviders, setAllowedProviders] = React.useState<string[]>([]);
  const [policyLoading, setPolicyLoading] = React.useState(false);

  // ✅ Bonus edit/delete UI state
  const [editBonusId, setEditBonusId] = React.useState<string | null>(null);
  const [editBonusBetInp, setEditBonusBetInp] = React.useState<string>("");
  const bonusListRef = React.useRef<HTMLDivElement | null>(null);
  const prevBonusLenRef = React.useRef<number>(0);

  function flashGg() {
    setGg(true);
    window.setTimeout(() => setGg(false), 1300);
  }

  async function copySlotName(name: string) {
  const t = String(name || "").trim();
  if (!t) return;
  try {
    await navigator.clipboard.writeText(t);
  } catch {
    // fallback old browsers
    try {
      const ta = document.createElement("textarea");
      ta.value = t;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch {}
  }
}

  function emitQueueChanged(removedId?: string | null, action?: string) {
    try {
      window.dispatchEvent(
        new CustomEvent(CALLS_QUEUE_CHANGED_EVT, {
          detail: { slug: streamerSlug, removedId: removedId ?? null, action: action ?? "update" },
        })
      );
    } catch {}
  }

  async function apiJson<T>(path: string, init: RequestInit): Promise<T> {
    const r = await fetch(`${apiBase()}${path}`, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`);
    return j as T;
  }

  async function doExportHunt(){
    if(!canModerate)return;
    setBusy(true);setErr(null);setShareMessage(null);
    try{
      const r=await apiJson<{code:string;kind:"farmed"|"list";count:number;bonuses:number}>(`/calls/${encodeURIComponent(streamerSlug)}/hunt/export`,{method:'POST',body:'{}'});
      setExportCode(r.code);
      try{await navigator.clipboard.writeText(r.code);}catch{/* copie manuelle */}
      setShareMessage(r.kind==='farmed'?`Hunt farmé : ${r.bonuses} bonus avec leurs mises. Code copié, valable 7 jours.`:`Liste de ${r.count} calls à farmer. Code copié, valable 7 jours.`);
    }catch(e:any){setErr(String(e?.message)==='empty_hunt'?'Le hunt est vide : rien à exporter.':'Export impossible. Réessaie.');}
    finally{setBusy(false);}
  }
  async function doImportHunt(){
    if(!canModerate||!importCode.trim())return;
    setBusy(true);setErr(null);setShareMessage(null);
    try{
      const r=await apiJson<{kind:"farmed"|"list";imported:number;skipped:number}>(`/calls/${encodeURIComponent(streamerSlug)}/hunt/import`,{method:'POST',body:JSON.stringify({code:importCode})});
      setImportCode("");
      setShareMessage(`${r.imported} machine${r.imported>1?'s':''} importée${r.imported>1?'s':''} en tête du hunt${r.kind==='farmed'?' avec leurs mises : tu peux ouvrir':' : à farmer'}${r.skipped?` · ${r.skipped} déjà présente${r.skipped>1?'s':''}`:''}.`);
      window.dispatchEvent(new Event(CALLS_QUEUE_CHANGED_EVT));
      await load().catch(()=>{});
    }catch(e:any){
      const labels:Record<string,string>={bad_code:'Code invalide (format HUNT-XXXXXX).',unknown_code:'Code inconnu.',expired_code:'Code expiré : demande un nouvel export.',hunt_not_farming:'Repasse en farm pour importer.'};
      setErr(labels[String(e?.message)]||'Import impossible. Réessaie.');
    }finally{setBusy(false);}
  }

  async function doGenerateHunt(){
    if(!canModerate||generationBusy.current)return;
    generationBusy.current=true;setBusy(true);setErr(null);setGenerateMessage(null);
    if(!generationRequest.current||generationRequest.current.slug!==streamerSlug||generationRequest.current.count!==generateCount)
      generationRequest.current={slug:streamerSlug,count:generateCount,id:crypto.randomUUID()};
    try{
      const result=await apiJson<{added:number}>(`/calls/${encodeURIComponent(streamerSlug)}/hunt/generate`,{
        method:'POST',body:JSON.stringify({count:generateCount,requestId:generationRequest.current.id})});
      generationRequest.current=null;
      setGenerateMessage(`${result.added} machines ajoutées.`);
      window.dispatchEvent(new Event(CALLS_QUEUE_CHANGED_EVT));
      await load().catch(()=>{});
    }catch(e:any){
      const labels:Record<string,string>={hunt_not_farming:'Repasse en farm pour ajouter des machines.',automod_active:'Arrête l’AutoMod avant de générer un hunt personnel.',calls_disabled:'Active les calls pour générer un hunt.',no_eligible_slots:'Aucune nouvelle machine disponible avec tes bans.',queue_full:'La file contient déjà beaucoup de machines. Joue quelques calls avant d’en ajouter.'};
      setErr(labels[String(e?.message)]||'Ajout non confirmé. Réessaie pour vérifier.');
    }finally{generationBusy.current=false;setBusy(false);}
  }

  async function load() {
    const s = await getCallsHuntState(streamerSlug, token);
    setState(s);

    if (!editingStartRef.current && !showStartEdit) {
      const startRaw = getStartRaw(s);
      setStartInp(startRaw !== null ? String(startRaw) : "");
    }
    return s;
  }

  React.useEffect(() => {
    let alive = true;
    let t: number | null = null;

    async function tick() {
      if (!alive) return;
      if (document.hidden) return;
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      try {
        await load();
      } catch (e: any) {
        if (!alive) return;
        setErr(String(e?.message || "Erreur"));
      } finally {
        inFlightRef.current = false;
      }
    }

    void tick();

    const pollMs = showOpts ? 4500 : 2500;
    t = window.setInterval(() => void tick(), pollMs);

    const onVis = () => {
      if (!alive) return;
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);

    return () => {
      alive = false;
      if (t) window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, streamerSlug, showOpts]);

  const opening = getOpening(state);
  const bonusDrops = pickBonusDrops(state);

  const currentFarm = (state as any)?.currentCall ?? null;
  const rawCurrentOpen = (state as any)?.currentOpenItem ?? (state as any)?.currentBonus ?? (state as any)?.currentOpen ?? null;

  const allBonusesPaid =
    opening &&
    bonusDrops.length > 0 &&
    bonusDrops.every((b: any) => b && b.payEur !== null && typeof b.payEur !== "undefined");

  const currentOpen =
    rawCurrentOpen ||
    (opening
      ? bonusDrops.find((b: any) => b && (b.payEur === null || typeof b.payEur === "undefined")) || null
      : null);

  const startRaw = getStartRaw(state);
  const hasStart = startRaw !== null && startRaw > 0;
  const startEur = startRaw ?? 0;

  const callsCount =
    Number((state as any)?.callsCount) || asArr<any>((state as any)?.queue).filter((x) => !(Number(x?.betEur ?? 0) > 0)).length;

  const bonusCount = Number((state as any)?.bonusCount) || bonusDrops.length;

  // ===== stats (comme HuntPage) =====
  const totalPayAll = React.useMemo(
    () => bonusDrops.reduce((s: number, b: any) => s + (Number(b?.payEur) || 0), 0),
    [bonusDrops]
  );

  // multi moyen des bonus : UNIQUEMENT bonus déjà ouverts (pay renseigné)
  const openedBonuses = React.useMemo(
    () => bonusDrops.filter((b: any) => b && b.payEur !== null && typeof b.payEur !== "undefined"),
    [bonusDrops]
  );

  const totalPayOpened = React.useMemo(
    () => openedBonuses.reduce((s: number, b: any) => s + (Number(b.payEur) || 0), 0),
    [openedBonuses]
  );

  const profitOpened = React.useMemo(() => totalPayOpened - startEur, [totalPayOpened, startEur]);

  const avgBonusMulti = React.useMemo(
    () => openedBonuses.length ? openedBonuses.reduce((sum: number, b: any) => sum + Number(b.payEur) / Number(b.betEur), 0) / openedBonuses.length : 0,
    [openedBonuses]
  );

  // BE actuel (reste) = (start - totalPay) / remainingBet
  const remainingBet = React.useMemo(
    () => bonusDrops.filter((b: any) => b?.payEur === null || typeof b?.payEur === "undefined")
      .reduce((s: number, b: any) => s + (Number(b?.betEur ?? 0) || 0), 0),
    [bonusDrops]
  );

  const remainingToRecoup = React.useMemo(() => {
    const left = (Number(startEur) || 0) - (Number(totalPayAll) || 0);
    return left > 0 ? left : 0;
  }, [startEur, totalPayAll]);

  const beCurrent = React.useMemo(() => {
    if (!(remainingToRecoup > 0) || !(remainingBet > 0)) return 0;
    return remainingToRecoup / remainingBet;
  }, [remainingToRecoup, remainingBet]);

  function mergeProviderCatalog(extra?: string[]) {
    const fromState = uniqStr(
      [
        normProvider(currentFarm?.provider),
        normProvider(currentOpen?.provider),
        ...bonusDrops.map((b: any) => normProvider(b?.provider)),
      ].filter(Boolean) as string[]
    );

    const fromBans = uniqStr(providerBans.map((b) => normProvider((b as any)?.label ?? (b as any)?.banKey)).filter(Boolean) as string[]);
    const fromAllowed = uniqStr(allowedProviders.map((p) => normProvider(p)).filter(Boolean) as string[]);
    const fromExtra = uniqStr((extra || []).map((p) => normProvider(p)).filter(Boolean) as string[]);

    const merged = uniqStr([...providerCatalog, ...fromAllowed, ...fromBans, ...fromState, ...fromExtra]);
    setProviderCatalog(merged);
  }

  // ✅ Auto-scroll bonus list to bottom when a new bonus is added
  React.useEffect(() => {
    const len = bonusDrops.length;
    const prev = prevBonusLenRef.current;
    prevBonusLenRef.current = len;

    if (!bonusListRef.current) return;
    if (len <= prev) return; // only when new items are added

    // scroll to bottom (last added)
    const el = bonusListRef.current;
    el.scrollTop = el.scrollHeight;
  }, [bonusDrops.length]);

  // ====== actions hunt ======
async function doPass() {
  if (!canModerate || farmActionBusy.current) return;
  farmActionBusy.current = true;
  const navigationTicket = slotNavigation.ticket();

  setErr(null);
  setBusy(true);
  try {
    // ✅ appelle l'API qui supprime le current farm
    const r: any = await apiJson(`/calls/${encodeURIComponent(streamerSlug)}/hunt/pass`, {
      method: "POST",
    });

    // r.removedId est renvoyé par ton endpoint
    emitQueueChanged(String(r?.removedId ?? null) || null, "pass");

    setAskBet(false);
    setBonusBetInp("");
    const fresh = await load();
    if (r?.removedId && !getOpening(fresh) && String((fresh as any)?.currentCall?.id) !== String(r.removedId)) await slotNavigation.next((fresh as any)?.currentCall, navigationTicket);
  } catch (e: any) {
    setErr(String(e?.message || "Erreur"));
  } finally {
    farmActionBusy.current = false;
    setBusy(false);
  }
}


  function onClickBonus() {
    if (!canModerate) return;
    setErr(null);
    setAskBet(true);
    setBonusBetInp("");
  }

  async function doConfirmBonusWithBet() {
    if (!canModerate || farmActionBusy.current) return;

    const v = Number(String(bonusBetInp).replace(",", "."));
    if (!Number.isFinite(v) || v <= 0) {
      setErr("Bet invalide");
      return;
    }

    farmActionBusy.current = true;
    const navigationTicket = slotNavigation.ticket();
    setErr(null);
    setBusy(true);
    try {
      await callsHuntSetBet(streamerSlug, token, v);
      const r: any = await callsHuntBonusDrop(streamerSlug, token);

      setAskBet(false);
      setBonusBetInp("");
      flashGg();

      // ✅ best-effort: sync queue-changed + auto scroll handled by useEffect after load
      emitQueueChanged(String(r?.bonusId ?? r?.id ?? null) || null, "bonus");
      const fresh = await load();
      if (r?.bonusId && !getOpening(fresh) && String((fresh as any)?.currentCall?.id) !== String(r.bonusId)) await slotNavigation.next((fresh as any)?.currentCall, navigationTicket);
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      farmActionBusy.current = false;
      setBusy(false);
    }
  }

  async function doToggleOpenFarm() {
    if (!canModerate) return;
    setErr(null);
    setBusy(true);
    try {
      await callsHuntOpen(streamerSlug, token);
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function doPay() {
    if (!canModerate || !currentOpen?.id) return;
    const v = Number(String(payInp).replace(",", "."));
    if (!Number.isFinite(v) || v < 0) {
      setErr("Pay invalide");
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await callsHuntPay(streamerSlug, token, v, String(currentOpen.id), currentOpen.payEur ?? null);
      setPayInp("");
      emitQueueChanged(currentOpen?.id ?? null, "pay");
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function doSetStart() {
    if (!canModerate) return;
    const v = Number(String(startInp).replace(",", "."));
    if (!Number.isFinite(v) || v <= 0) {
      setErr("Start invalide");
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await callsHuntSetStart(streamerSlug, token, v);

      editingStartRef.current = false;
      setShowStartEdit(false);
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur (route start ?)"));
    } finally {
      setBusy(false);
    }
  }

  async function doReset() {
    if (!canModerate) return;
    const ok = window.confirm("Reset Hunt ? (Start + machines + session seront supprimés)");
    if (!ok) return;

    setErr(null);
    setBusy(true);
    try {
      await callsHuntReset(streamerSlug, token);
      emitQueueChanged(null, "reset");
      setPayInp("");
      setStartInp("");
      setAskBet(false);
      setBonusBetInp("");
      setShowStartEdit(false);
      editingStartRef.current = false;
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  // ✅ Bonus edit/delete actions
  async function startEditBonus(b: ApiHuntBonusDrop) {
    setEditBonusId(String(b.id));
    setEditBonusBetInp(String((b as any).betEur ?? (b as any).bet ?? ""));
  }

  async function cancelEditBonus() {
    setEditBonusId(null);
    setEditBonusBetInp("");
  }

  async function saveEditBonus(id: string) {
    if (!canModerate) return;
    const v = Number(String(editBonusBetInp).replace(",", "."));
    if (!Number.isFinite(v) || v <= 0) {
      setErr("Bet invalide");
      return;
    }

    setErr(null);
    setBusy(true);
    try {
      await apiJson(`/calls/${encodeURIComponent(streamerSlug)}/hunt/bonus/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ betEur: v }),
      });

      emitQueueChanged(id, "bonus_edit");
      setEditBonusId(null);
      setEditBonusBetInp("");
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function deleteBonus(id: string) {
    if (!canModerate) return;
    const ok = window.confirm("Supprimer ce bonus drop ?");
    if (!ok) return;

    setErr(null);
    setBusy(true);
    try {
      await apiJson(`/calls/${encodeURIComponent(streamerSlug)}/hunt/bonus/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });

      emitQueueChanged(id, "bonus_delete");
      if (editBonusId === id) {
        setEditBonusId(null);
        setEditBonusBetInp("");
      }
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  // ====== bans/policy loaders (only when needed) ======
  async function reloadBansAndPolicy(kind?: "slot" | "provider") {
    if (!canModerate) return;
    setErr(null);
    setBansLoading(true);
    try {
      const wantKind = kind ?? bansTab;

      const [slots, provs, pol] = await Promise.all([
        wantKind === "slot" || wantKind === undefined ? getCallsBans(streamerSlug, token, "slot") : Promise.resolve(null),
        wantKind === "provider" || wantKind === undefined ? getCallsBans(streamerSlug, token, "provider") : Promise.resolve(null),
        getCallsProviderPolicy(streamerSlug, token),
      ]);

      if (slots) setSlotBans(asArr<ApiCallBanRow>((slots as any)?.items));
      if (provs) setProviderBans(asArr<ApiCallBanRow>((provs as any)?.items));

      const mode = (pol as any)?.mode === "allow_only" ? "allow_only" : "allow_all";
      const allowed = asArr<string>((pol as any)?.allowed);
      setPolicyMode(mode);
      setAllowedProviders(allowed);

      const allFromApi = asArr<string>((pol as any)?.providers ?? (pol as any)?.allProviders ?? (pol as any)?.items ?? []);
      mergeProviderCatalog(allFromApi);
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBansLoading(false);
    }
  }

  React.useEffect(() => {
    if (!showOpts) return;
    if (!canModerate) return;

    setErr(null);
    setAskBet(false);
    setBonusBetInp("");
    setEditBonusId(null);
    setEditBonusBetInp("");
    setOptsSection((s) => s || "options");
    void reloadBansAndPolicy("slot");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showOpts, streamerSlug]);

  React.useEffect(() => {
    if (!showOpts) return;
    if (!canModerate) return;
    if (optsSection !== "bans") return;

    void reloadBansAndPolicy(bansTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optsSection, bansTab]);

  // ====== slot suggestions (ban slot) ======
  async function fetchSlotSuggestions(text: string) {
    const s = String(text || "").trim();
    if (s.length < 2) {
      setSlotSug([]);
      return;
    }
    setSlotSugLoading(true);
    try {
      const r = await fetch(`${apiBase()}/slots/search?q=${encodeURIComponent(s)}&limit=10`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const j = await r.json();
      if (j?.ok) {
        const list = asArr<SlotItem>(j.items);
        setSlotSug(list);
        mergeProviderCatalog(list.map((it) => normProvider(it.provider)).filter(Boolean) as string[]);
      } else {
        setSlotSug([]);
      }
    } catch {
      setSlotSug([]);
    } finally {
      setSlotSugLoading(false);
    }
  }

  React.useEffect(() => {
    if (!showOpts) return;
    if (!canModerate) return;
    if (optsSection !== "bans") return;
    if (bansTab !== "slot") return;

    const s = slotQ.trim();
    if (s.length < 2 || slotPick) {
      setSlotSug([]);
      return;
    }

    const t = window.setTimeout(() => {
      void fetchSlotSuggestions(s);
    }, 120);

    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotQ, slotPick, showOpts, optsSection, bansTab, canModerate]);

  // ====== provider suggestions (from catalog, no extra requests) ======
  const providerSug = React.useMemo(() => {
    const q = providerQ.trim().toLowerCase();
    if (!q) return [];
    return providerCatalog
      .filter((p) => p.toLowerCase().includes(q))
      .slice(0, 12);
  }, [providerQ, providerCatalog]);

  // ====== bans actions ======
  async function addSlotBan() {
    if (!canModerate) return;

    const pick = slotPick;
    const slotName = String(pick?.name ?? "").trim();
    const provider = pick?.provider ? String(pick.provider).trim() : null;

    if (!slotName) {
      setErr("Choisis une machine (suggestions)");
      return;
    }

    setErr(null);
    setBusy(true);
    try {
      await banCalls(streamerSlug, token, {
        kind: "slot",
        slot: slotName,
        slotName,
        label: slotName,
        provider,
      });

      setSlotPick(null);
      setSlotQ("");
      setSlotSug([]);

      await reloadBansAndPolicy("slot");
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function removeSlotBanKey(banKey: string) {
    if (!canModerate) return;
    setErr(null);
    setBusy(true);
    try {
      await unbanCalls(streamerSlug, token, "slot", [banKey]);
      await reloadBansAndPolicy();
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function clearAllSlotBans() {
    if (!canModerate) return;
    const keys = slotBans.map((b) => b.banKey).filter(Boolean);
    if (!keys.length) return;

    const ok = window.confirm(`Tout débannir (${keys.length}) ?`);
    if (!ok) return;

    setErr(null);
    setBusy(true);
    try {
      await unbanCalls(streamerSlug, token, "slot", keys);
      await reloadBansAndPolicy("slot");
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function addProviderBan() {
    if (!canModerate) return;

    const provider = String(providerPick ?? providerQ ?? "").trim();
    if (!provider) {
      setErr("Provider requis");
      return;
    }

    setErr(null);
    setBusy(true);
    try {
      await banCalls(streamerSlug, token, {
        kind: "provider",
        provider,
        providerKey: provider,
        label: provider,
      });

      setProviderPick(null);
      setProviderQ("");

      await reloadBansAndPolicy("provider");
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function removeProviderBanKey(banKey: string) {
    if (!canModerate) return;
    setErr(null);
    setBusy(true);
    try {
      await unbanCalls(streamerSlug, token, "provider", [banKey]);
      await reloadBansAndPolicy("provider");
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  async function clearAllProviderBans() {
    if (!canModerate) return;
    const keys = providerBans.map((b) => b.banKey).filter(Boolean);
    if (!keys.length) return;

    const ok = window.confirm(`Tout débannir (${keys.length}) ?`);
    if (!ok) return;

    setErr(null);
    setBusy(true);
    try {
      await unbanCalls(streamerSlug, token, "provider", keys);
      await reloadBansAndPolicy("provider");
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setBusy(false);
    }
  }

  // ====== provider policy actions ======
  async function setMode(next: "allow_all" | "allow_only") {
    if (!canModerate) return;
    setErr(null);
    setPolicyLoading(true);
    try {
      await setCallsProviderPolicy(streamerSlug, token, next);
      const pol = await getCallsProviderPolicy(streamerSlug, token);
      const mode = (pol as any)?.mode === "allow_only" ? "allow_only" : "allow_all";
      const allowed = asArr<string>((pol as any)?.allowed);
      setPolicyMode(mode);
      setAllowedProviders(allowed);

      const allFromApi = asArr<string>((pol as any)?.providers ?? (pol as any)?.allProviders ?? (pol as any)?.items ?? []);
      mergeProviderCatalog(allFromApi);
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setPolicyLoading(false);
    }
  }

  async function addAllowedProvider() {
    if (!canModerate) return;
    const p = normProvider(providerPick ?? providerQ);
    if (!p) return;

    setErr(null);
    setPolicyLoading(true);
    try {
      await allowCallsProviders(streamerSlug, token, [p]);
      const pol = await getCallsProviderPolicy(streamerSlug, token);
      const mode = (pol as any)?.mode === "allow_only" ? "allow_only" : "allow_all";
      const allowed = asArr<string>((pol as any)?.allowed);
      setPolicyMode(mode);
      setAllowedProviders(allowed);

      setProviderPick(null);
      setProviderQ("");
      const allFromApi = asArr<string>((pol as any)?.providers ?? (pol as any)?.allProviders ?? (pol as any)?.items ?? []);
      mergeProviderCatalog(allFromApi);
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setPolicyLoading(false);
    }
  }

  async function removeAllowedProvider(p: string) {
    if (!canModerate) return;
    setErr(null);
    setPolicyLoading(true);
    try {
      await unallowCallsProviders(streamerSlug, token, [p]);
      const pol = await getCallsProviderPolicy(streamerSlug, token);
      const mode = (pol as any)?.mode === "allow_only" ? "allow_only" : "allow_all";
      const allowed = asArr<string>((pol as any)?.allowed);
      setPolicyMode(mode);
      setAllowedProviders(allowed);

      const allFromApi = asArr<string>((pol as any)?.providers ?? (pol as any)?.allProviders ?? (pol as any)?.items ?? []);
      mergeProviderCatalog(allFromApi);
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setPolicyLoading(false);
    }
  }

  async function allowOnlyOneProvider() {
    if (!canModerate) return;
    const p = normProvider(providerPick ?? providerQ);
    if (!p) {
      setErr("Provider requis");
      return;
    }
    setErr(null);
    setPolicyLoading(true);
    try {
      await allowOnlyCallsProvider(streamerSlug, token, p);
      const pol = await getCallsProviderPolicy(streamerSlug, token);
      const mode = (pol as any)?.mode === "allow_only" ? "allow_only" : "allow_all";
      const allowed = asArr<string>((pol as any)?.allowed);
      setPolicyMode(mode);
      setAllowedProviders(allowed);

      setProviderPick(null);
      setProviderQ("");
      const allFromApi = asArr<string>((pol as any)?.providers ?? (pol as any)?.allProviders ?? (pol as any)?.items ?? []);
      mergeProviderCatalog(allFromApi);
    } catch (e: any) {
      setErr(String(e?.message || "Erreur"));
    } finally {
      setPolicyLoading(false);
    }
  }

  const showBonusDropsPanel = !showOpts;

  return (
    <div className="huntBotTab" style={{ display: "flex", flexDirection: "column", gap: 12, position: "relative" }}>
      <style>{`
        @keyframes ggPop {
          0% { transform: translateY(8px) scale(0.96); opacity: 0; }
          25% { transform: translateY(0px) scale(1.00); opacity: 1; }
          80% { transform: translateY(0px) scale(1.00); opacity: 1; }
          100% { transform: translateY(-6px) scale(0.98); opacity: 0; }
        }
        .huntBotTab{
          box-sizing:border-box;
          padding:12px;
          container-type:inline-size;
        }
        .huntPanel{
          border-color:rgba(255,255,255,.09)!important;
          background:linear-gradient(145deg,rgba(255,255,255,.045),rgba(255,255,255,.018))!important;
          box-shadow:0 14px 34px rgba(0,0,0,.18)!important;
        }
        .huntStats{
          display:grid;
          grid-template-columns:repeat(2,minmax(0,1fr));
          gap:8px;
        }
        .huntStat{
          min-width:0;
          padding:9px 10px;
          border-radius:12px;
          border:1px solid rgba(255,255,255,.075);
          background:rgba(7,5,12,.24);
        }
        .huntStatValue{
          margin-top:2px;
          font-size:15px;
          font-weight:950;
          line-height:1.1;
          overflow:hidden;
          text-overflow:ellipsis;
          white-space:nowrap;
        }
        .huntCurrentCard{display:grid;gap:12px;min-width:0}
        .huntCurrentMain{display:flex;align-items:center;gap:12px;min-width:0}
        .huntCurrentInfo{min-width:0;flex:1}
        .huntCurrentTitle{font-weight:950;font-size:15px;line-height:1.2;overflow-wrap:anywhere}
        .huntCurrentMeta{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:4px}
        .huntActions{display:grid;grid-template-columns:44px minmax(0,1fr) minmax(0,1fr);gap:8px}
        .huntActions > button{width:100%;min-width:0;min-height:40px;padding:9px 10px!important}
        .huntForm{
          display:grid;
          grid-template-columns:minmax(0,1fr) auto auto;
          gap:8px;
          align-items:end;
          padding:12px;
          border-radius:14px;
          border:1px solid rgba(124,77,255,.28);
          background:linear-gradient(135deg,rgba(124,77,255,.13),rgba(56,189,248,.055));
        }
        .huntFormField{display:grid;gap:6px;min-width:0}
        .huntForm input{box-sizing:border-box;width:100%!important;min-width:0;padding:10px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.13);background:rgba(0,0,0,.2);color:inherit}
        @container (max-width:420px){
          .huntStats{grid-template-columns:repeat(2,minmax(0,1fr))}
          .huntBotTab{padding:8px}
          .huntForm{grid-template-columns:1fr 1fr}
          .huntFormField{grid-column:1/-1}
        }
      `}</style>

      {gg ? (
        <div style={{ position: "sticky", top: 8, zIndex: 50, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
          <div
            style={{
              animation: "ggPop 1.3s ease-in-out both",
              padding: "10px 14px",
              borderRadius: 999,
              fontWeight: 950,
              border: "1px solid rgba(124,77,255,0.40)",
              background: "rgba(124,77,255,0.16)",
              boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
            }}
          >
            GG ✅
          </div>
        </div>
      ) : null}

      {err ? <div className="hint">⚠️ {err}</div> : null}

      <Panel
        title={
          <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
            Hunt
            <span
              style={{
                fontSize: 11,
                fontWeight: 950,
                padding: "3px 8px",
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.10)",
                background: opening ? "rgba(124,77,255,0.14)" : "rgba(0,0,0,0.12)",
              }}
            >
              {opening ? "OUVERTURE" : "FARM"}
            </span>
          </span>
        }
        right={
          canModerate ? (
            <button
              onClick={() => {
                setShowOpts((v) => !v);
                if (!showOpts) {
                  setOptsSection("options");
                  setBansTab("slot");
                  setShowStartEdit(false);
                }
              }}
              className="btnGhostInline"
              style={{ padding: "8px 10px", borderRadius: 12, display: "inline-flex", gap: 8, alignItems: "center" }}
              aria-label="Paramètres du Hunt"
              title="Paramètres du Hunt"
            >
              <Settings size={16} />
            </button>
          ) : null
        }
      >
        <div className="huntStats">
          <div className="huntStat">
            <div className="muted" style={{ fontSize: 12 }}>Start</div>
            <div className="huntStatValue">{fmtEur(startEur)}</div>
          </div>

          {!opening && (
          <div className="huntStat">
            <div className="muted" style={{ fontSize: 12 }}>En attente</div>
            <div className="huntStatValue">{callsCount}</div>
          </div>
          )}

          <div className="huntStat">
            <div className="muted" style={{ fontSize: 12 }}>{opening ? "Ouverture" : "Bonus collectés"}</div>
            <div className="huntStatValue">{opening ? `${openedBonuses.length} / ${bonusCount}` : bonusCount}</div>
          </div>

          <div className="huntStat">
            <div className="muted" style={{ fontSize: 12 }}>BE actuel</div>
            <div className="huntStatValue">{opening && remainingToRecoup > 0 && remainingBet === 0 ? "Non atteint" : bonusCount ? `×${beCurrent.toFixed(1)}` : "—"}</div>
          </div>

          {opening && (
          <div className="huntStat">
            <div className="muted" style={{ fontSize: 12 }}>Multi moyen</div>
            <div className="huntStatValue">{openedBonuses.length ? `×${avgBonusMulti.toFixed(1)}` : "—"}</div>
          </div>
          )}
        </div>

        {canModerate && !hasStart ? (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 14,
              border: "1px solid rgba(124,77,255,0.22)",
              background: "rgba(124,77,255,0.10)",
              display: "flex",
              gap: 10,
              alignItems: "flex-end",
              flexWrap: "wrap",
            }}
          >
            <div style={{ flex: "1 1 220px" }}>
              <div style={{ fontWeight: 950, fontSize: 12 }}>Solde de départ</div>
              <input
                value={startInp}
                onFocus={() => (editingStartRef.current = true)}
                onBlur={() => (editingStartRef.current = false)}
                onChange={(e) => {
                  editingStartRef.current = true;
                  setStartInp(e.target.value);
                }}
                placeholder="ex: 200"
                style={{
                  width: "100%",
                  marginTop: 6,
                  padding: "10px 12px",
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.12)",
                  background: "rgba(0,0,0,0.12)",
                  color: "inherit",
                }}
              />
            </div>
            <SmallBtn disabled={busy} onClick={doSetStart} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
              Valider start
            </SmallBtn>
          </div>
        ) : null}

        {canModerate && showOpts ? (
          <div
            style={{
              marginTop: 10,
              padding: 12,
              borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(0,0,0,0.10)",
              display: "flex",
              gap: 10,
              flexWrap: "wrap",
              alignItems: "flex-start",
            }}
          >
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", width: "100%" }}>
              {(["options", "bans"] as const).map((k) => (
                <button
                  key={k}
                  className="btnGhostInline"
                  onClick={() => setOptsSection(k)}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 14,
                    fontWeight: 950,
                    border: optsSection === k ? "1px solid rgba(124,77,255,0.55)" : "1px solid rgba(255,255,255,0.10)",
                    background: optsSection === k ? "rgba(124,77,255,0.14)" : "rgba(0,0,0,0.12)",
                  }}
                >
                  {k === "options" ? "Options" : "Bans"}
                </button>
              ))}

              <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                <SmallBtn
                  disabled={busy || bansLoading || policyLoading}
                  onClick={() => reloadBansAndPolicy()}
                  style={{ opacity: 0.95 }}
                >
                  {bansLoading || policyLoading ? "…" : "Rafraîchir"}
                </SmallBtn>
              </div>
            </div>

            {optsSection === "options" ? (
              <>
        {canNavigateSlots && canModerate ? (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
            <button type="button" role="switch" aria-checked={slotNavigation.enabled}
              onClick={() => void slotNavigation.toggle()}
              style={{ padding: "8px 12px", borderRadius: 10, cursor: "pointer", color: "inherit", border: "1px solid #9170ff", background: slotNavigation.enabled ? "#6040b0" : "transparent" }}>
              Slot suivante auto : {slotNavigation.enabled ? "ON — arrêter" : slotNavigation.pending ? "Annuler" : "OFF"}
            </button>
            <span role="status" style={{ fontSize: 12 }}>{slotNavigation.message}</span>
            <a href="/downloads/lunalive-slot-switcher.zip" style={{ fontSize: 12, color: "#c8baff", textDecoration: "underline" }}>Extension navigateur</a>
          </div>
        ) : null}
                <div style={{ flex: "1 1 280px", minWidth: 240 }}>
                  <div style={{ fontWeight: 950, fontSize: 12 }}>Start</div>

                  {!showStartEdit ? (
                    <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <div className="muted" style={{ fontSize: 12, fontWeight: 850 }}>
                        {fmtEur(startEur)}
                      </div>
                      <SmallBtn
                        disabled={busy}
                        onClick={() => {
                          setShowStartEdit(true);
                          editingStartRef.current = true;
                        }}
                        style={{ border: "1px solid rgba(124,77,255,0.45)", background: "rgba(124,77,255,0.08)" }}
                      >
                        Modifier le start
                      </SmallBtn>
                    </div>
                  ) : (
                    <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        value={startInp}
                        onFocus={() => (editingStartRef.current = true)}
                        onBlur={() => (editingStartRef.current = false)}
                        onChange={(e) => {
                          editingStartRef.current = true;
                          setStartInp(e.target.value);
                        }}
                        placeholder="ex: 200"
                        style={{
                          flex: "1 1 180px",
                          padding: "10px 12px",
                          borderRadius: 12,
                          border: "1px solid rgba(255,255,255,0.12)",
                          background: "rgba(0,0,0,0.12)",
                          color: "inherit",
                        }}
                      />
                      <SmallBtn disabled={busy} onClick={doSetStart} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                        Valider
                      </SmallBtn>
                      <SmallBtn
                        disabled={busy}
                        onClick={() => {
                          setShowStartEdit(false);
                          editingStartRef.current = false;
                          const sr = getStartRaw(state);
                          setStartInp(sr !== null ? String(sr) : "");
                        }}
                      >
                        Annuler
                      </SmallBtn>
                    </div>
                  )}
                </div>

                <div style={{ flex: "1 1 100%", height: 1, background: "rgba(255,255,255,0.08)" }} />

                <div style={{width:'100%',padding:12,borderRadius:12,border:'1px solid rgba(124,77,255,0.3)'}}>
                  <div style={{fontWeight:950,marginBottom:8}}>Générer un hunt</div>
                  <div className="muted" style={{fontSize:12,marginBottom:10}}>~60 providers Rainbet (Pragmatic, Hacksaw, Nolimit, Relax, Uppercut, Meta Gaming, Black Coffee, Valkyrie, Paperclip…), tirés à parts égales</div>
                  <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                    <label htmlFor="hunt-generate-count">Machines à ajouter</label>
                    <select id="hunt-generate-count" value={generateCount} disabled={busy} onChange={e=>setGenerateCount(Number(e.target.value))}
                      style={{padding:8,borderRadius:8,background:'#211a32',color:'inherit'}}>
                      {[10,20,30].map(n=><option key={n} value={n}>{n}</option>)}
                    </select>
                    <SmallBtn disabled={busy||opening} onClick={doGenerateHunt}>Ajouter {generateCount} machines</SmallBtn>
                  </div>
                  <div className="muted" style={{fontSize:12,marginTop:8}}>Les calls viewers passent avant les machines aléatoires, après le call en cours.</div>
                  {generateMessage?<div role="status" style={{marginTop:8}}>{generateMessage}</div>:null}
                </div>

                <div style={{width:'100%',padding:12,borderRadius:12,border:'1px solid rgba(124,77,255,0.3)'}}>
                  <div style={{fontWeight:950,marginBottom:8}}>Partager un hunt</div>
                  <div className="muted" style={{fontSize:12,marginBottom:10}}>Exporte ce hunt en code (mises comprises s’il est farmé), ou colle le code reçu pour l’ajouter en tête du tien.</div>
                  <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                    <SmallBtn disabled={busy} onClick={doExportHunt}>Exporter ce hunt</SmallBtn>
                    {exportCode?<code style={{padding:'6px 10px',borderRadius:8,background:'#211a32',fontWeight:900,letterSpacing:1,userSelect:'all'}}>{exportCode}</code>:null}
                  </div>
                  <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginTop:10}}>
                    <label htmlFor="hunt-import-code" className="muted" style={{fontSize:12}}>Code reçu</label>
                    <input id="hunt-import-code" value={importCode} disabled={busy||opening} placeholder="HUNT-XXXXXX" maxLength={20}
                      onChange={e=>setImportCode(e.target.value.toUpperCase())}
                      style={{flex:'1 1 140px',padding:8,borderRadius:8,border:'1px solid rgba(255,255,255,0.12)',background:'rgba(0,0,0,0.12)',color:'inherit'}}/>
                    <SmallBtn disabled={busy||opening||!importCode.trim()} onClick={doImportHunt}>Importer</SmallBtn>
                  </div>
                  {shareMessage?<div role="status" style={{marginTop:8}}>{shareMessage}</div>:null}
                </div>

                <SmallBtn
                  disabled={busy}
                  onClick={doToggleOpenFarm}
                  style={{ border: "1px solid rgba(124,77,255,0.45)", background: "rgba(124,77,255,0.08)" }}
                >
                  {opening ? "Revenir en farm" : "Ouvrir le hunt"}
                </SmallBtn>

                <SmallBtn
                  disabled={busy}
                  onClick={doReset}
                  style={{ border: "1px solid rgba(255,80,80,0.35)", background: "rgba(255,80,80,0.10)" }}
                >
                  Reset Hunt
                </SmallBtn>
              </>
            ) : (
              <>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", width: "100%" }}>
                  {(["slot", "provider"] as const).map((k) => (
                    <button
                      key={k}
                      className="btnGhostInline"
                      onClick={() => setBansTab(k)}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 14,
                        fontWeight: 950,
                        border: bansTab === k ? "1px solid rgba(124,77,255,0.55)" : "1px solid rgba(255,255,255,0.10)",
                        background: bansTab === k ? "rgba(124,77,255,0.14)" : "rgba(0,0,0,0.12)",
                      }}
                    >
                      {k === "slot" ? "Slots" : "Providers"}
                    </button>
                  ))}
                </div>

                {/* SLOT BANS */}
                {bansTab === "slot" ? (
                  <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontWeight: 950 }}>Slots bannies</div>

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
                      <div style={{ flex: "1 1 360px", minWidth: 260 }}>
                        <input
                          value={slotQ}
                          onChange={(e) => {
                            setSlotQ(e.target.value);
                            setSlotPick(null);
                          }}
                          placeholder="Rechercher une machine (ex: Sweet Bonanza)"
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            borderRadius: 12,
                            border: "1px solid rgba(255,255,255,0.12)",
                            background: "rgba(0,0,0,0.12)",
                            color: "inherit",
                          }}
                        />

                        {slotSugLoading ? (
                          <div className="muted" style={{ marginTop: 8, fontSize: 12, fontWeight: 850 }}>
                            Suggestions…
                          </div>
                        ) : null}

                        {slotSug.length > 0 && !slotPick ? (
                          <div
                            style={{
                              marginTop: 8,
                              borderRadius: 12,
                              border: "1px solid rgba(255,255,255,0.10)",
                              background: "rgba(0,0,0,0.12)",
                              overflow: "hidden",
                            }}
                          >
                            {slotSug.map((s) => (
                              <button
                                key={`${s.name}::${s.provider ?? ""}`}
                                type="button"
                                onClick={() => setSlotPick(s)}
                                style={{
                                  width: "100%",
                                  textAlign: "left",
                                  padding: 10,
                                  display: "flex",
                                  gap: 10,
                                  alignItems: "center",
                                  border: "none",
                                  background: "transparent",
                                  color: "inherit",
                                  cursor: "pointer",
                                }}
                              >
                                <div
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 12,
                                    overflow: "hidden",
                                    border: "1px solid rgba(255,255,255,0.10)",
                                    background: "rgba(0,0,0,0.10)",
                                  }}
                                >
                                  {s.imageUrl ? (
                                    <img src={s.imageUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                                  ) : null}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 950, fontSize: 13, lineHeight: 1.1 }}>{s.name}</div>
                                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                    {s.provider ?? "—"}
                                  </div>
                                </div>
                              </button>
                            ))}
                          </div>
                        ) : null}

                        {slotPick ? (
                          <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                            Sélection: <b>{slotPick.name}</b>
                            {slotPick.provider ? ` (${slotPick.provider})` : ""}
                          </div>
                        ) : null}

                        {slotQ.trim().length >= 2 && !slotPick && !slotSugLoading && slotSug.length === 0 ? (
                          <div className="muted" style={{ marginTop: 8, fontSize: 12, fontWeight: 850 }}>
                            Aucune suggestion.
                          </div>
                        ) : null}
                      </div>

                      <SmallBtn disabled={busy || !slotPick} onClick={addSlotBan} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                        Ajouter
                      </SmallBtn>

                      <SmallBtn
                        disabled={busy || slotBans.length === 0}
                        onClick={clearAllSlotBans}
                        style={{ border: "1px solid rgba(255,80,80,0.35)", background: "rgba(255,80,80,0.10)" }}
                      >
                        Tout débannir
                      </SmallBtn>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {slotBans.length === 0 ? (
                        <div className="muted">Aucune slot bannie.</div>
                      ) : (
                        slotBans.map((b) => (
                          <div
                            key={String(b.id)}
                            style={{
                              display: "flex",
                              gap: 10,
                              alignItems: "center",
                              padding: 10,
                              borderRadius: 12,
                              border: "1px solid rgba(255,255,255,0.08)",
                              background: "rgba(0,0,0,0.10)",
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 950, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {b.label ? b.label : b.banKey}
                              </div>
                              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                key: {b.banKey}
                              </div>
                            </div>
                            <SmallBtn disabled={busy} onClick={() => removeSlotBanKey(b.banKey)}>
                              Déban
                            </SmallBtn>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}

                {/* PROVIDER BANS + POLICY */}
                {bansTab === "provider" ? (
                  <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ fontWeight: 950 }}>Providers</div>

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
                      <div style={{ flex: "1 1 360px", minWidth: 260 }}>
                        <input
                          value={providerQ}
                          onChange={(e) => {
                            setProviderQ(e.target.value);
                            setProviderPick(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && providerSug.length && !providerPick) {
                              setProviderPick(providerSug[0]);
                            }
                          }}
                          placeholder="Rechercher un provider (ex: pragmaticplay, hacksaw)"
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            borderRadius: 12,
                            border: "1px solid rgba(255,255,255,0.12)",
                            background: "rgba(0,0,0,0.12)",
                            color: "inherit",
                          }}
                        />

                        {providerSug.length > 0 && !providerPick ? (
                          <div
                            style={{
                              marginTop: 8,
                              borderRadius: 12,
                              border: "1px solid rgba(255,255,255,0.10)",
                              background: "rgba(0,0,0,0.12)",
                              overflow: "hidden",
                            }}
                          >
                            {providerSug.map((p) => (
                              <button
                                key={p}
                                type="button"
                                onClick={() => setProviderPick(p)}
                                style={{
                                  width: "100%",
                                  textAlign: "left",
                                  padding: 10,
                                  border: "none",
                                  background: "transparent",
                                  color: "inherit",
                                  cursor: "pointer",
                                  fontWeight: 950,
                                }}
                              >
                                {p}
                              </button>
                            ))}
                          </div>
                        ) : null}

                        {providerPick ? (
                          <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                            Sélection: <b>{providerPick}</b>
                          </div>
                        ) : null}
                      </div>

                      <SmallBtn disabled={busy} onClick={addProviderBan} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                        Ban provider
                      </SmallBtn>

                      <SmallBtn
                        disabled={busy || providerBans.length === 0}
                        onClick={clearAllProviderBans}
                        style={{ border: "1px solid rgba(255,80,80,0.35)", background: "rgba(255,80,80,0.10)" }}
                      >
                        Tout débannir
                      </SmallBtn>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {providerBans.length === 0 ? (
                        <div className="muted">Aucun provider banni.</div>
                      ) : (
                        providerBans.map((b) => (
                          <div
                            key={String(b.id)}
                            style={{
                              display: "flex",
                              gap: 10,
                              alignItems: "center",
                              padding: 10,
                              borderRadius: 12,
                              border: "1px solid rgba(255,255,255,0.08)",
                              background: "rgba(0,0,0,0.10)",
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 950, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {b.label ? b.label : b.banKey}
                              </div>
                              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                key: {b.banKey}
                              </div>
                            </div>
                            <SmallBtn disabled={busy} onClick={() => removeProviderBanKey(b.banKey)}>
                              Déban
                            </SmallBtn>
                          </div>
                        ))
                      )}
                    </div>

                    <div style={{ height: 1, background: "rgba(255,255,255,0.08)" }} />

                    <div>
                      <div style={{ fontWeight: 950 }}>Ban tous les providers sauf…</div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                        Ça correspond au mode <b>Autoriser seulement</b>.
                      </div>

                      <div style={{ marginTop: 10, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <input type="radio" checked={policyMode === "allow_all"} onChange={() => setMode("allow_all")} disabled={policyLoading} />
                          <span style={{ fontWeight: 950 }}>Autoriser tous</span>
                        </label>

                        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <input type="radio" checked={policyMode === "allow_only"} onChange={() => setMode("allow_only")} disabled={policyLoading} />
                          <span style={{ fontWeight: 950 }}>Autoriser seulement</span>
                        </label>
                      </div>

                      <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <SmallBtn disabled={policyLoading} onClick={addAllowedProvider}>
                          Ajouter whitelist
                        </SmallBtn>

                        <SmallBtn disabled={policyLoading} onClick={allowOnlyOneProvider} style={{ border: "1px solid rgba(255,190,60,0.35)" }}>
                          Tout interdire sauf celui-là
                        </SmallBtn>
                      </div>

                      {policyMode === "allow_only" ? (
                        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                          {allowedProviders.length === 0 ? (
                            <div className="muted">Whitelist vide (du coup tout est refusé).</div>
                          ) : (
                            allowedProviders.map((p) => (
                              <div
                                key={p}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  gap: 10,
                                  alignItems: "center",
                                  padding: 10,
                                  borderRadius: 12,
                                  border: "1px solid rgba(255,255,255,0.08)",
                                  background: "rgba(0,0,0,0.10)",
                                }}
                              >
                                <div style={{ fontWeight: 950 }}>{p}</div>
                                <SmallBtn disabled={policyLoading} onClick={() => removeAllowedProvider(p)}>
                                  Retirer
                                </SmallBtn>
                              </div>
                            ))
                          )}
                        </div>
                      ) : (
                        <div className="muted" style={{ marginTop: 10 }}>
                          Mode “Autoriser tous” actif.
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </Panel>

      {/* Machine en cours / Bonus en cours */}
      <Panel title={opening ? "Bonus en cours" : "Machine en cours"}>
        {!opening ? (
          currentFarm ? (
            <div className="huntCurrentCard">
              <div className="huntCurrentMain">
                <Thumb url={currentFarm.imageUrl} />
                <div className="huntCurrentInfo">
                  <div className="huntCurrentTitle">{currentFarm.slotName || "—"}</div>
                  <div className="huntCurrentMeta muted" style={{ fontSize: 12 }}>
                    {currentFarm.username ? <span>@{currentFarm.username}</span> : null}

                  </div>
                </div>
              </div>

              {canModerate ? <div className="huntActions">
                <SmallBtn
                  disabled={busy}
                  onClick={() => void copySlotName(currentFarm?.slotName)}
                  title="Copier le nom"
                  style={{ border: "1px solid rgba(255,255,255,0.16)", background: "rgba(255,255,255,0.06)" }}
                >
                  📋
                </SmallBtn>

                <SmallBtn disabled={busy} onClick={onClickBonus} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                  Bonus
                </SmallBtn>

                <SmallBtn
                  disabled={busy}
                  onClick={doPass}
                  style={{ border: "1px solid rgba(255,80,80,0.35)", background: "rgba(255,80,80,0.10)" }}
                >
                  Pass
                </SmallBtn>
              </div> : null}

              {canModerate && askBet ? (
                <div className="huntForm">
                  <label className="huntFormField">
                    <span style={{ fontWeight: 900, fontSize: 12 }}>Mise du bonus</span>
                    <input
                      autoFocus
                      inputMode="decimal"
                      value={bonusBetInp}
                      onChange={(e) => setBonusBetInp(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void doConfirmBonusWithBet(); }}
                      placeholder="Ex. 0,30 €"
                    />
                  </label>
                  <SmallBtn disabled={busy} onClick={doConfirmBonusWithBet} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                    Valider
                  </SmallBtn>
                  <SmallBtn
                    disabled={busy}
                    onClick={() => {
                      setAskBet(false);
                      setBonusBetInp("");
                    }}
                  >
                    Annuler
                  </SmallBtn>
                </div>
              ) : null}
            </div>
          ) : (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
              <div className="muted">Aucune machine.</div>
              {canModerate ? (
                <SmallBtn disabled={busy} onClick={doToggleOpenFarm} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                  Ouvrir le hunt
                </SmallBtn>
              ) : null}
            </div>
          )
        ) : allBonusesPaid ? (
          <div
            style={{
              padding: 12,
              borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(0,0,0,0.10)",
              display: "grid",
              gap: 6,
            }}
          >
            <div style={{ fontWeight: 950, fontSize: 14 }}>
              {profitOpened > 0 ? "Fin du hunt — GG ✅" : profitOpened === 0 ? "Fin du hunt — break even 😅" : "Fin du hunt — unlucky 😭"}
            </div>

            <div className="muted" style={{ fontSize: 12 }}>
              Profit : <b>{fmtEur(profitOpened)}</b>
            </div>

            <div className="muted" style={{ fontSize: 12 }}>
              Total pay : <b>{fmtEur(totalPayOpened)}</b> • Start : <b>{fmtEur(startEur)}</b>
            </div>
          </div>
        ) : currentOpen ? (
          <div className="huntCurrentCard">
            <div className="huntCurrentMain">
              <Thumb url={currentOpen.imageUrl ?? currentOpen.image_url} />
              <div className="huntCurrentInfo">
                <div className="huntCurrentTitle">{currentOpen.slotName ?? currentOpen.name ?? "—"}</div>
                <div className="huntCurrentMeta muted" style={{ fontSize: 12 }}>
                  {currentOpen.username ? <span>@{currentOpen.username}</span> : null}

                  <span>Mise <b>{fmtEur((currentOpen.betEur ?? currentOpen.bet) ?? 0)}</b></span>
                </div>
              </div>
            </div>

          {canModerate ? <div className="huntForm">
              <label className="huntFormField">
                <span style={{ fontWeight: 900, fontSize: 12 }}>Gain du bonus</span>
                <input
                  inputMode="decimal"
                  value={payInp}
                  onChange={(e) => setPayInp(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void doPay(); }}
                  placeholder="Ex. 45,20 €"
                />
              </label>
              <SmallBtn
                disabled={busy}
                onClick={() => void copySlotName(currentOpen?.slotName ?? currentOpen?.name)}
                title="Copier le nom"
                style={{ border: "1px solid rgba(255,255,255,0.16)", background: "rgba(255,255,255,0.06)" }}
              >
                📋
              </SmallBtn>
              <SmallBtn disabled={busy} onClick={doPay} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                Valider
              </SmallBtn>
            </div> : null}
          </div>
        ) : (
          <div className="muted">Aucun bonus à ouvrir.</div>
        )}
      </Panel>

      {/* ✅ Bonus drops masqués quand engrenage ouvert (gain de place) */}
      {showBonusDropsPanel ? (
        <Panel title={`Bonus (${bonusDrops.length})`}>
          {bonusDrops.length === 0 ? (
            <div className="muted">
              Aucun bonus collecté.
            </div>
          ) : (
            <>
              {/* ✅ Liste scrollable, visible 5 items approx */}
              <div
                ref={bonusListRef}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  maxHeight: 3 * 64 + 2 * 8, // ~3 items
                  overflowY: "auto",
                  paddingRight: 4,
                }}
              >
                {bonusDrops.map((b: any, idx) => {
                  const id = String(b.id ?? `${b.slotName}-${idx}`);
                  const isEditing = editBonusId === id;

                  return (
                    <div
                      key={id}
                      style={{
                        display: "flex",
                        gap: 10,
                        alignItems: "center",
                        padding: 10,
                        borderRadius: 12,
                        border: "1px solid rgba(255,255,255,0.08)",
                        background: "rgba(0,0,0,0.10)",
                      }}
                    >
                      <Thumb url={b.imageUrl} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 950, fontSize: 13, lineHeight: 1.2 }}>
                          #{idx + 1} — {b.slotName || "—"}

                        </div>

                        {b.username ? (
                          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                            @{b.username}
                          </div>
                        ) : null}

                        {!isEditing ? (
                          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                            Mise <b>{fmtEur(b.betEur ?? 0)}</b>
                            {b.payEur != null && Number(b.payEur) >= 0 ? (
                              <span className="muted">
                                {" "}
                                · Gain <b>{fmtEur(b.payEur)}</b>
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <div style={{ marginTop: 6, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            <div className="muted" style={{ fontSize: 12, fontWeight: 850 }}>
                              Modifier bet:
                            </div>
                            <input
                              value={editBonusBetInp}
                              onChange={(e) => setEditBonusBetInp(e.target.value)}
                              placeholder="ex: 0.30"
                              style={{
                                width: 140,
                                padding: "10px 12px",
                                borderRadius: 12,
                                border: "1px solid rgba(255,255,255,0.12)",
                                background: "rgba(0,0,0,0.12)",
                                color: "inherit",
                              }}
                            />
                            <SmallBtn disabled={busy} onClick={() => saveEditBonus(id)} style={{ border: "1px solid rgba(124,77,255,0.45)" }}>
                              Sauver
                            </SmallBtn>
                            <SmallBtn disabled={busy} onClick={cancelEditBonus}>
                              Annuler
                            </SmallBtn>
                          </div>
                        )}
                      </div>

                      {canModerate ? (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {!isEditing ? (
                            <SmallBtn disabled={busy} onClick={() => startEditBonus(b)}>
                              Modifier
                            </SmallBtn>
                          ) : null}
                          <SmallBtn
                            disabled={busy}
                            onClick={() => deleteBonus(id)}
                            style={{ border: "1px solid rgba(255,80,80,0.35)", background: "rgba(255,80,80,0.10)" }}
                          >
                            Supprimer
                          </SmallBtn>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>


            </>
          )}
        </Panel>
      ) : null}
    </div>
  );
}
