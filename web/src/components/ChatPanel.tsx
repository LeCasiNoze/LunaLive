import ChatEventLine from "./chat/ChatEventLine";
// web/src/components/ChatPanel.tsx
import * as React from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  Clock3,
  Gift,
  Radio,
  ShieldCheck,
  Trash2,
  UserRound,
  Volume2,
  X,
} from "lucide-react";
import { io, type Socket } from "socket.io-client";
import { startChatRecovery, reconcileChatHistory } from "../lib/chatRecovery";
import { createEmoteResolver, emotesFromPayload } from "../lib/chatEmotes";
import { useAuth } from "../auth/AuthProvider";
import { useNavigate } from "react-router-dom";
import { ChatMessageBubble } from "./chat/ChatMessageBubble";
import { messagePresentation } from './chat/messagePresentation';
import type { ChatCosmetics } from "../lib/cosmetics";
import { BotMenu } from "../components/BotMenu";
import SpecialEventCard, { type SpecialEventType } from "./chat/SpecialEventCard";
import PollCard, { pollFromPayload, type PollState } from "./chat/PollCard";
import { QuickActionsBar, type PopupAlign, type QuickAction } from "./chat/DetachedChatTools";
import ActiveEventsBar, { type ActiveEvent } from "./chat/ActiveEventsBar";
import {
  useActionableEngine, ActionablePinnedBar, ActionableChatCard, WheelOverlay, ParticipantListModal,
} from "./chat/ActionableEvents";

// Types de messages spéciaux affichés en carte "célébration" dans le flux.
const CELEBRATION_TYPES = new Set<string>(["raid", "follow", "combo", "sub", "don", "boss", "level"]);
// Types affichés en chip épinglé dans la barre d'events actifs (jamais dans le flux).
const ACTIONABLE_TYPES = new Set<string>(["rain", "wheel", "predict", "chest"]);

import {
  DEFAULT_APPEARANCE as DEFAULT_STREAMER_APPEARANCE,
  normalizeAppearance,
  type StreamerAppearance,
} from "../lib/appearance";
import { followStreamer } from "../lib/api";

/* =========================================================
   Debug flags
   ========================================================= */
const DEBUG_FORCE_COSMETICS = false; // mets false quand fini
const DEBUG_USER = "LeCasiNoze";
const CHAT_ENTER_ANIM = "slide";

// ⚠️ on caste en any pour pas se battre avec le type exact maintenant
const DEBUG_COSMETICS: any = {
  avatar: { frameId: "ghost_purple", hatId: "luna_cap" },
  badges: ["SUB", "LUNA"],
  title: { text: "Card Shark", style: "colored", color: "#a64cff" },
  username: { colorId: "ghost_purple", animId: "rainbow_scroll" },
};

/* =========================================================
   Types
   ========================================================= */
type ChatMsg = {
  id: number;
  userId: number;
  username: string;
  body: string;
  deleted?: boolean;
  createdAt: string;
  cosmetics?: ChatCosmetics | null;
  rumble?: boolean;
  rumbleLinked?: boolean;
  externalSource?: string | null;
  // Messages spéciaux (raid/follow/sub/don/coffre/rain/roue/prédiction/boss/level).
  // Émis par /internal/bot/chat/special : body vide, tout est dans type + data.
  // "recap" = ligne centrée · "sys" = message système · "act" = carte
  // actionnable (rain/roue/prédiction/coffre) pilotée par le moteur v2.
  type?: SpecialEventType | "recap" | "sys" | "act" | "poll";
  data?: any;
};

type JoinAck = {
  ok: boolean;
  error?: string;
  role?: "guest" | "viewer" | "mod" | "streamer" | "admin";
  perms?: {
    canSend: boolean;
    canDelete: boolean;
    canTimeout: boolean;
    canBan: boolean;
    canClear: boolean;
    canMod: boolean;
    canManageMods: boolean;
  };
  state?: {
    banned: boolean;
    timeoutUntil?: string | null;
  };
  me?: { id: number; username: string; role: string } | null;
  appearance?: StreamerAppearance;
};

type ChatSettings = {
  allowLinks: boolean;
  followOnly: boolean;
  subOnly: boolean;

  dliveUsername: string | null;
  dliveSyncPublic: boolean;
  dliveSyncPopup: boolean;
};



type ViewerRow = { userId: number; username: string };

/* =========================================================
   Emotes types
   ========================================================= */
type EmoteKind = "emoji" | "gif";
type EmoteScope = "native" | "global" | "channel";

type EmoteItem = {
  id?: number; // ✅ présent pour DB emotes
  kind: EmoteKind;
  scope: EmoteScope;
  streamer_id?: number | null;

  name: string; // token
  label?: string | null; // UI
  url?: string | null; // image url
  char?: string | null; // unicode emoji (front-only natives)
  status?: "active" | "disabled" | "banned" | "deleted";
};

type EmotesPayload = {
  ok: boolean;
  streamerId?: number | null;
  emotes?: EmoteItem[];
  channel?: EmoteItem[];
  global?: EmoteItem[];
  native?: EmoteItem[];
  favorites?: EmoteItem[];
};

/* =========================================================
   Helpers
   ========================================================= */
function apiBase() {
  return (import.meta as any).env?.VITE_API_BASE || "https://lunalive-api.onrender.com";
}

function fmtRemaining(untilIso?: string | null) {
  if (!untilIso) return "";
  const t = new Date(untilIso).getTime() - Date.now();
  if (t <= 0) return "0s";
  const s = Math.ceil(t / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.ceil(m / 60);
  if (h < 48) return `${h}h`;
  const d = Math.ceil(h / 24);
  return `${d}j`;
}
function errMessage(e: unknown) {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) {
    const m = (e as any).message;
    if (typeof m === "string") return m;
  }
  return String(e || "error");
}

function normKey(s: any) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isStreamerSender(msg: ChatMsg, currentSlug: string) {
  if (!msg) return false;
  if (Number(msg.userId) <= 0) return false; // externe
  const a = normKey((msg as any).username);
  const b = normKey(currentSlug);
  return !!a && !!b && a === b;
}

function computeMentionCtx(value: string, caret: number) {
  const left = value.slice(0, caret);
  const at = left.lastIndexOf("@");
  if (at < 0) return null;

  const prev = at === 0 ? " " : left[at - 1];
  // faut que @ démarre un "mot" (début ou espace)
  if (prev && !/\s/.test(prev)) return null;

  const q = left.slice(at + 1);
  // si y'a un espace dans la partie tapée => pas une mention active
  if (/\s/.test(q)) return null;

  return { start: at, end: caret, q };
}

function isRainOpenMessage(msg: ChatMsg) {
  return typeof msg.body === "string" && msg.body.includes("[RAIN_OPEN]");
}
function stripRainToken(text: string) {
  return text.replace("[RAIN_OPEN]", "").trim();
}

/* =========================================================
   Emotes: natives + SVG “GIFs”
   ========================================================= */
function favKeyOf(e: EmoteItem) {
  return e.id != null ? String(e.id) : ""; // ✅ DB id uniquement
}

/* =========================================================
   Cosmetics helpers (viewer policy)
   ========================================================= */
function cloneCosmetics<T>(x: T): T {
  try {
    // @ts-ignore
    if (typeof structuredClone === "function") return structuredClone(x);
  } catch {}
  return JSON.parse(JSON.stringify(x));
}

function applyViewerPolicy(cos: any, level: 1 | 2 | 3) {
  if (!cos) return null;
  const c = cloneCosmetics(cos);

  const hasUsernameSkinLocal = (x: any) => {
    const u = x?.username ?? x?.user ?? x?.name ?? x?.pseudo ?? null;
    const color =
      u?.color ?? u?.hex ?? u?.colorId ?? x?.usernameColorId ?? x?.nameColorId ?? x?.pseudoColorId ?? null;
    const effect =
      u?.effect ??
      u?.animId ??
      u?.animationId ??
      x?.usernameAnimId ??
      x?.nameAnimId ??
      x?.pseudoAnimId ??
      null;
    return color != null || (effect != null && effect !== "none");
  };

  const stripUsernameLocal = (x: any) => {
    if (!x) return null;
    const out: any = { ...x };

    delete out.usernameColorId;
    delete out.nameColorId;
    delete out.pseudoColorId;
    delete out.usernameAnimId;
    delete out.nameAnimId;
    delete out.pseudoAnimId;

    if (out.username && typeof out.username === "object") {
      out.username = { ...out.username };
      delete out.username.color;
      delete out.username.hex;
      delete out.username.colorId;
      delete out.username.effect;
      delete out.username.animId;
      delete out.username.animationId;
    }
    if (out.name && typeof out.name === "object") {
      out.name = { ...out.name };
      delete out.name.color;
      delete out.name.hex;
      delete out.name.colorId;
      delete out.name.effect;
      delete out.name.animId;
      delete out.name.animationId;
    }
    if (out.pseudo && typeof out.pseudo === "object") {
      out.pseudo = { ...out.pseudo };
      delete out.pseudo.color;
      delete out.pseudo.hex;
      delete out.pseudo.colorId;
      delete out.pseudo.effect;
      delete out.pseudo.animId;
      delete out.pseudo.animationId;
    }
    return out;
  };

  if (level === 1) {
    return hasUsernameSkinLocal(c) ? c : stripUsernameLocal(c);
  }

  const noUsername = stripUsernameLocal(c);

  if (level >= 3 && noUsername) {
    (noUsername as any).frame = null;
    (noUsername as any).frameId = null;

    if ((noUsername as any).avatar && typeof (noUsername as any).avatar === "object") {
      (noUsername as any).avatar = { ...(noUsername as any).avatar, frame: null, frameId: null };
    }
  }

  return noUsername;
}

/* =========================================================
   Small UI components
   ========================================================= */
function ChatHeader(props: {
  compact: boolean;
  join: JoinAck | null;
  isBanned: boolean;
  isTimedOut: boolean;
  timeoutUntil: string | null;
  onClickGear: () => void;
  canManageSettings: boolean;
  onOpenPopup?: () => void;
}) {
  if (props.compact && !props.onOpenPopup) return null;
  const headBtn: React.CSSProperties = {
    padding: "6px 10px",
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.10)",
    background: "rgba(124,77,255,0.16)",
    color: "white",
    fontWeight: 900,
    cursor: "pointer",
    fontSize: 13,
    lineHeight: 1.2,
  };
  return (
    // une seule ligne compacte : titre + rôle inline + actions à droite
    <div className="llcHeader" style={{ padding: "8px 12px", borderBottom: "1px solid rgba(255,255,255,0.06)", display: "flex", alignItems: "center", gap: 8 }}>
      <div className="llcHeaderTitle" style={{ fontWeight: 800, fontSize: 14, letterSpacing: 0.2 }}>Chat</div>
      <div style={{ opacity: 0.6, fontSize: 11, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {props.join?.role ? props.join.role : ""}
        {props.isBanned ? " • banni" : props.isTimedOut ? ` • timeout ${fmtRemaining(props.timeoutUntil)}` : ""}
      </div>
      <div style={{ flex: 1 }} />
      {props.onOpenPopup ? (
        <button
          type="button"
          className="llcHeadBtn"
          style={headBtn}
          onClick={props.onOpenPopup}
          title="Ouvrir le chat dans une fenêtre séparée"
          aria-label="Détacher le chat"
        >
          ↗ Détacher
        </button>
      ) : null}
      {!props.compact && props.canManageSettings ? (
        <button
          type="button"
          className="llcHeadBtn"
          style={{ ...headBtn, background: "rgba(255,255,255,0.06)" }}
          onClick={props.onClickGear}
          title="Options du chat"
          aria-label="Options du chat"
        >
          ⚙️
        </button>
      ) : null}
    </div>
  );
}

function SystemMessageCard(props: {
  msg: ChatMsg;
  joinRain: (_from: "toast" | "chat") => void;
  animated: boolean;
  margin?: string;
  origin?: string;
}) {
  const isRain = isRainOpenMessage(props.msg);
  const body = isRain ? stripRainToken(props.msg.body) : props.msg.body;

  return (
    <div
      className={props.animated ? `chat-enter ${CHAT_ENTER_ANIM}` : undefined}
      style={{
        cursor: "default",
        padding: props.animated ? 11 : 10,
        borderRadius: 14,
        background: "rgba(124,77,255,0.10)",
        border: "1px solid rgba(255,255,255,0.06)",

        // ✅ popup look
        width: "100%",
        maxWidth: 560,
        margin: props.margin ?? "0 auto",
        transform: "scale(1.06)",
        transformOrigin: props.origin ?? "center top",
      }}
    >
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontWeight: 800, fontSize: 13, color: "rgba(255,255,255,0.95)" }}>{props.msg.username}</div>
        <div style={{ fontSize: 11, opacity: 0.55 }}>
          {new Date(props.msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </div>
      </div>

      <div style={{ marginTop: 6, fontSize: 15, opacity: 0.95, color: "white", textAlign: "center" }}>{body}</div>

      {isRain ? (
        <div style={{ marginTop: 10 }}>
          <button
            type="button"
            onClick={() => props.joinRain("chat")}
            style={{
              padding: "8px 14px",
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,0.12)",
              background: "rgba(124,77,255,0.30)",
              color: "white",
              fontWeight: 900,
              cursor: "pointer",
            }}
          >
            🌧️ Rejoindre la rain
          </button>
        </div>
      ) : null}
    </div>
  );
}

function JumpToBottomButton(props: { show: boolean; onClick: () => void }) {
  if (!props.show) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        props.onClick();
      }}
      style={{
        position: "absolute",
        right: 12,
        bottom: 12,
        zIndex: 5,
        padding: "10px 12px",
        borderRadius: 999,
        border: "1px solid rgba(255,255,255,0.12)",
        background: "rgba(17,10,23,0.85)",
        color: "white",
        fontWeight: 900,
        cursor: "pointer",
        boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
      }}
      aria-label="Aller au dernier message"
      title="Aller au dernier message"
    >
      ↓
    </button>
  );
}

function MentionPopover(props: {
  open: boolean;
  items: ViewerRow[];
  mention: { start: number; end: number; q: string; active: number } | null;
  input: string;
  setInput: (v: string) => void;
  setMention: (v: any) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  bottomOffsetPx: number;
}) {
  if (!props.open || !props.mention || !props.items.length) return null;

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: props.bottomOffsetPx,
        zIndex: 50,
        padding: 8,
        borderRadius: 14,
        border: "1px solid rgba(255,255,255,0.12)",
        background: "rgba(18,14,26,0.98)",
        boxShadow: "0 18px 70px rgba(0,0,0,0.55)",
        maxHeight: 260,
        overflow: "auto",
      }}
      onMouseDown={(e) => e.preventDefault()} // empêche blur input
    >
      <div style={{ fontSize: 12, opacity: 0.7, fontWeight: 900, padding: "2px 6px 8px" }}>Mentionner quelqu’un</div>

      {props.items.map((u, i) => {
        const active = i === (props.mention!.active ?? 0);
        return (
          <button
            key={`${u.userId}:${u.username}`}
            type="button"
            onClick={() => {
              const before = props.input.slice(0, props.mention!.start);
              const after = props.input.slice(props.mention!.end);
              const inserted = `${before}@${u.username} ${after}`;
              props.setInput(inserted);
              props.setMention(null);

              window.setTimeout(() => {
                const pos = (before + "@" + u.username + " ").length;
                props.inputRef.current?.focus();
                props.inputRef.current?.setSelectionRange(pos, pos);
              }, 0);
            }}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "10px 10px",
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,0.08)",
              background: active ? "rgba(124,77,255,0.22)" : "rgba(255,255,255,0.04)",
              color: "white",
              fontWeight: 900,
              cursor: "pointer",
              marginBottom: 6,
              outline: "none",
            }}
          >
            @{u.username}
          </button>
        );
      })}
    </div>
  );
}

function EmotePicker(props: {
  open: boolean;
  bottomOffsetPx: number;
  emoteTab: EmoteKind;
  setEmoteTab: (k: EmoteKind) => void;
  emotesChannel: EmoteItem[];
  emotesGlobal: EmoteItem[];
  favs: { emoji: string[]; gif: string[] };
  /** clic sur une emote : envoi direct si la zone est vide, sinon insertion */
  onPick: (e: EmoteItem) => void;
  toggleFav: (e: EmoteItem) => void;
  onClose: () => void;
}) {
  if (!props.open) return null;

  // rework 11 juil (retours Lucas) : plus de recherche, plus de noms,
  // plus d'emojis natifs (tout le monde les a déjà) — que des vignettes
  const isGif = props.emoteTab === "gif";

  const global = props.emotesGlobal.filter((e) => e.kind === props.emoteTab);
  const channel = props.emotesChannel.filter((e) => e.kind === props.emoteTab);

  const favKeys = isGif ? props.favs.gif : props.favs.emoji;

  const byKey = new Map<string, EmoteItem>();
  for (const e of [...global, ...channel]) byKey.set(favKeyOf(e), e);

  const favItems = favKeys.map((k) => byKey.get(k)).filter(Boolean) as EmoteItem[];

  const sections: Array<{ title: string; items: EmoteItem[] }> = [
    { title: "⭐ Favoris", items: favItems },
    { title: "🌍 Global", items: global },
    { title: "🎯 Chaîne", items: channel },
  ];

  // vignette carrée : l'image remplit le bouton, l'étoile est un badge coin
  const gridBtn: React.CSSProperties = {
    position: "relative",
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.10)",
    background: "rgba(255,255,255,0.05)",
    color: "white",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    aspectRatio: "1 / 1",
    padding: 4,
    width: "100%",
  };

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: props.bottomOffsetPx,
        zIndex: 60,
        padding: 10,
        borderRadius: 16,
        border: "1px solid rgba(255,255,255,0.12)",
        background: "rgba(18,14,26,0.98)",
        boxShadow: "0 18px 70px rgba(0,0,0,0.55)",
        overflow: "hidden",
      }}
      onMouseDown={(e) => e.preventDefault()} // keep focus
    >
      {/* tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {(
          [
            { k: "emoji", label: "Emojis" },
            { k: "gif", label: "GIFs" },
          ] as const
        ).map((t) => {
          const active = props.emoteTab === t.k;
          return (
            <button
              key={t.k}
              type="button"
              onClick={() => props.setEmoteTab(t.k)}
              style={{
                padding: "8px 10px",
                borderRadius: 12,
                border: "1px solid rgba(255,255,255,0.10)",
                background: active ? "rgba(124,77,255,0.22)" : "rgba(255,255,255,0.06)",
                color: "white",
                fontWeight: 950,
                cursor: "pointer",
              }}
            >
              {t.label}
            </button>
          );
        })}

        <div style={{ flex: 1 }} />

        <button
          type="button"
          onClick={props.onClose}
          style={{
            padding: "8px 10px",
            borderRadius: 12,
            border: "1px solid rgba(255,255,255,0.10)",
            background: "rgba(255,255,255,0.06)",
            color: "white",
            fontWeight: 950,
            cursor: "pointer",
          }}
          title="Fermer"
        >
          ✕
        </button>
      </div>

      <div style={{ maxHeight: 320, overflow: "auto", paddingRight: 2 }}>
        {sections.map((sec) => (
          <div key={sec.title} style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, opacity: 0.8, fontWeight: 950, marginBottom: 8 }}>{sec.title}</div>

            {sec.items.length === 0 ? (
              <div style={{ fontSize: 12, opacity: 0.6, fontWeight: 800, padding: "6px 2px" }}>—</div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(56px, 1fr))", gap: 8 }}>
                {sec.items.slice(0, 80).map((e) => {
                  const canFav = e.scope !== "channel" && e.id != null;
                  const fk = favKeyOf(e);
                  const isFav = (isGif ? props.favs.gif : props.favs.emoji).includes(fk);

                  return (
                    <button
                      key={`${e.scope}:${e.kind}:${e.name}`}
                      type="button"
                      style={gridBtn}
                      title={e.label || e.name}
                      onClick={() => props.onPick(e)}
                    >
                      {e.url ? (
                        <img
                          src={e.url}
                          alt={e.label || e.name}
                          style={{
                            width: "100%",
                            height: "100%",
                            objectFit: "contain",
                            borderRadius: 8,
                          }}
                        />
                      ) : (
                        <span style={{ fontSize: 28 }}>{e.kind === "gif" ? "🎞️" : "🙂"}</span>
                      )}

                      {canFav ? (
                        <span
                          onClick={(ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            props.toggleFav(e);
                          }}
                          title={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                          style={{
                            position: "absolute",
                            top: 1,
                            right: 1,
                            padding: "1px 3px",
                            borderRadius: 8,
                            fontSize: 10,
                            lineHeight: 1.2,
                            background: isFav ? "rgba(255,210,110,0.30)" : "rgba(0,0,0,0.35)",
                            opacity: isFav ? 1 : 0.55,
                          }}
                        >
                          ⭐
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChatSettingsModal(props: {
  open: boolean;
  onClose: () => void;
  token: string | null;
  onRequireLogin: () => void;
  settingsLoading: boolean;
  setSettingsLoading: (v: boolean) => void;
  chatSettings: ChatSettings;
  setChatSettings: React.Dispatch<React.SetStateAction<ChatSettings>>;
  emitSocket: (event: string, payload: any) => Promise<any>;
  slug: string;
  setError: (s: string | null) => void;

  // ✅ NEW
  onOpenPopup: () => void;
}) {

  if (!props.open) return null;

  return (
    <div
      onClick={props.onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        background: "rgba(0,0,0,0.55)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        padding: 14,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 520,
          borderRadius: 18,
          border: "1px solid rgba(255,255,255,0.10)",
          background: "rgba(18,14,26,0.98)",
          boxShadow: "0 20px 80px rgba(0,0,0,0.55)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: 14,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottom: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <div style={{ fontWeight: 950 }}>Options du chat</div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              props.onClose();
            }}
            style={{
              padding: "8px 10px",
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(255,255,255,0.06)",
              color: "white",
              fontWeight: 900,
              cursor: "pointer",
            }}
            aria-label="Fermer"
            title="Fermer"
          >
            ✕
          </button>
        </div>

        <div style={{ padding: 14 }}>
          <div style={{ fontSize: 12, opacity: 0.75, fontWeight: 800, marginBottom: 10 }}>
            Modérateur / propriétaire / admin uniquement. Les changements sont instantanés.
          </div>
          <div
            style={{
              padding: 12,
              borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(255,255,255,0.04)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 950 }}>🗔 Chat pop-up</div>
              <div style={{ marginTop: 4, fontSize: 12, opacity: 0.8, fontWeight: 700 }}>
                Ouvre le chat dans une petite fenêtre séparée (skins, règles, emotes, etc.).
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenPopup();
              }}
              style={{
                padding: "10px 12px",
                borderRadius: 14,
                border: "1px solid rgba(255,255,255,0.12)",
                background: "rgba(124,77,255,0.22)",
                color: "white",
                fontWeight: 950,
                cursor: "pointer",
                whiteSpace: "nowrap",
                minWidth: 92,
                textAlign: "center",
              }}
            >
              Ouvrir
            </button>
          </div>

          {(
            [
              {
                key: "allowLinks",
                title: "Autoriser les liens",
                desc: "Bloque les URLs dans les messages.",
                value: props.chatSettings.allowLinks,
              },
              {
                key: "followOnly",
                title: "Follow-only",
                desc: "Seuls les followers peuvent parler. (désactive sub-only si activé)",
                value: props.chatSettings.followOnly,
              },
              {
                key: "subOnly",
                title: "Sub-only",
                desc: "Seuls les subs actifs peuvent parler. (désactive follow-only si activé)",
                value: props.chatSettings.subOnly,
              },

              // ✅ NEW: DLive sync routing
              {
                key: "dliveSyncPublic",
                title: "Sync DLive → Chat public",
                desc: "Réplique le chat DLive dans le chat public (page stream).",
                value: props.chatSettings.dliveSyncPublic,
              },
              {
                key: "dliveSyncPopup",
                title: "Sync DLive → Chat pop-up",
                desc: "Réplique le chat DLive dans le chat pop-up (popout).",
                value: props.chatSettings.dliveSyncPopup,
              },
            ] as const
          ).map((it) => (
            <div
              key={it.key}
              style={{
                padding: 12,
                borderRadius: 14,
                border: "1px solid rgba(255,255,255,0.10)",
                background: "rgba(255,255,255,0.04)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                marginBottom: 10,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 950 }}>{it.title}</div>
                <div style={{ marginTop: 4, fontSize: 12, opacity: 0.8, fontWeight: 700 }}>{it.desc}</div>
              </div>

              <button
                type="button"
                disabled={props.settingsLoading}
                onClick={async () => {
                  if (!props.token) return props.onRequireLogin();
                  props.setSettingsLoading(true);
                  props.setError(null);
                  try {
                    const patch: any = { [it.key]: !it.value };
                    const ack = await props.emitSocket("chat:settings_set", { slug: props.slug, patch });
                    if (!ack?.ok) throw new Error(String(ack?.error || "settings_failed"));

                    const s = ack.settings || {};
                    props.setChatSettings((prev) => ({
                      ...prev,
                      allowLinks: !!s.allowLinks,
                      followOnly: !!s.followOnly,
                      subOnly: !!s.subOnly,
                      dliveSyncPublic: !!s.dliveSyncPublic,
                      dliveSyncPopup: !!s.dliveSyncPopup,
                    }));
                  } catch (e: any) {
                    props.setError(String(e?.message || "Erreur"));
                  } finally {
                    props.setSettingsLoading(false);
                  }
                }}
                style={{
                  padding: "10px 12px",
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.12)",
                  background: it.value ? "rgba(80,255,160,0.14)" : "rgba(255,255,255,0.06)",
                  color: "white",
                  fontWeight: 950,
                  cursor: props.settingsLoading ? "not-allowed" : "pointer",
                  opacity: props.settingsLoading ? 0.7 : 1,
                  whiteSpace: "nowrap",
                  minWidth: 64,
                  textAlign: "center",
                }}
              >
                {props.settingsLoading ? "…" : it.value ? "ON" : "OFF"}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const USER_MENU_STYLES = `
.chat-user-menu-backdrop { position:fixed; inset:0; z-index:100005; display:grid; place-items:center; padding:16px; background:rgba(2,1,7,.74); backdrop-filter:blur(8px); }
.chat-user-menu { width:min(390px,100%); max-height:min(680px,calc(100dvh - 32px)); display:flex; flex-direction:column; overflow:hidden; border:1px solid rgba(196,181,253,.18); border-radius:20px; background:linear-gradient(155deg,rgba(22,16,38,.99),rgba(8,6,16,.99)); box-shadow:0 30px 100px rgba(0,0,0,.7); color:#f4f0fc; font-family:'Manrope',sans-serif; }
.chat-user-menu__head { display:flex; align-items:center; gap:11px; padding:15px; border-bottom:1px solid rgba(167,139,250,.11); }
.chat-user-menu__avatar { width:42px; height:42px; display:grid; flex:0 0 auto; place-items:center; border:1px solid rgba(167,139,250,.25); border-radius:13px; background:linear-gradient(145deg,rgba(139,92,246,.3),rgba(59,130,246,.12)); color:#eee8ff; font-size:12px; font-weight:800; text-transform:uppercase; }
.chat-user-menu__identity { min-width:0; flex:1; }
.chat-user-menu__name { overflow:hidden; color:#f5f2ff; font-size:13px; font-weight:800; text-overflow:ellipsis; white-space:nowrap; }
.chat-user-menu__source { display:flex; align-items:center; gap:5px; margin-top:4px; color:#857b96; font-size:8px; font-weight:750; letter-spacing:.08em; text-transform:uppercase; }
.chat-user-menu__close { width:34px; height:34px; display:grid; place-items:center; border:1px solid rgba(167,139,250,.14); border-radius:10px; background:rgba(255,255,255,.035); color:#aaa1b9; cursor:pointer; }
.chat-user-menu__body { min-height:0; overflow:auto; padding:13px; }
.chat-user-menu__section + .chat-user-menu__section { margin-top:14px; padding-top:14px; border-top:1px solid rgba(167,139,250,.1); }
.chat-user-menu__label { margin-bottom:8px; color:#746b82; font-size:8px; font-weight:800; letter-spacing:.12em; text-transform:uppercase; }
.chat-user-menu__grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.chat-user-action { min-height:42px; display:flex; align-items:center; gap:9px; padding:9px 11px; border:1px solid rgba(167,139,250,.13); border-radius:11px; background:rgba(255,255,255,.028); color:#cdc6d8; font:750 9px 'Manrope',sans-serif; text-align:left; cursor:pointer; }
.chat-user-action:hover { border-color:rgba(167,139,250,.3); background:rgba(139,92,246,.09); color:#f2edfa; }
.chat-user-action svg { flex:0 0 auto; color:#9989d9; }
.chat-user-action.accent { border-color:rgba(139,92,246,.28); background:rgba(124,58,237,.12); }
.chat-user-action.danger { border-color:rgba(248,113,113,.16); color:#f3a2ad; }
.chat-user-action.danger svg { color:#ef8291; }
.chat-user-action:disabled { opacity:.45; cursor:not-allowed; }
.chat-user-status { display:flex; align-items:center; gap:7px; margin-top:9px; color:#7f758e; font-size:8px; font-weight:700; }
.chat-timeouts { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:6px; }
.chat-timeout { min-height:32px; border:1px solid rgba(167,139,250,.13); border-radius:9px; background:rgba(139,92,246,.06); color:#bdb5ca; font:800 8px 'Manrope',sans-serif; cursor:pointer; }
.chat-timeout:hover { border-color:rgba(167,139,250,.32); color:#f2ecfa; }
@media(max-width:560px){
  .chat-user-menu-backdrop { align-items:end; padding:0; }
  .chat-user-menu { width:100%; max-height:min(82dvh,680px); border-right:0; border-bottom:0; border-left:0; border-radius:20px 20px 0 0; padding-bottom:env(safe-area-inset-bottom); }
}
`;

/* =========================================================
   User actions
   ========================================================= */
function UserMenu(props: {
  menu: {
    open: boolean;
    x: number;
    y: number;
    msg: ChatMsg | null;

    modLoading?: boolean;
    isTargetMod?: boolean | null;

    timeoutLoading?: boolean;
    targetTimeoutUntil?: string | null;

    subLoading?: boolean;
    isTargetSub?: boolean | null;
    giftSubLoading?: boolean;
  };
  setMenu: React.Dispatch<any>;
  closeMenu: () => void;

  perms?: JoinAck["perms"];
  isAuthed: boolean;
  myId: number | null;
  token: string | null;
  slug: string;

  navigateToChannel: (streamerSlugOrUsername: string) => void;

  emitSocket: (event: string, payload: any) => Promise<any>;
  doGiftSub: (msg: ChatMsg) => void;
  doDelete: (msg: ChatMsg) => void;
  doTimeout: (msg: ChatMsg, seconds: number) => void;
  doUnmute: (msg: ChatMsg) => void;
  doBan: (msg: ChatMsg) => void;
  doSetMod: (msg: ChatMsg, enabled: boolean) => void;
}) {
  React.useEffect(() => {
    if (!props.menu.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.closeMenu();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.menu.open, props.closeMenu]);

  if (!props.menu.open || !props.menu.msg) return null;

  const msg = props.menu.msg;
  const showGoChannel = isStreamerSender(msg, props.slug);
  const targetIsSelf = props.myId != null && Number(msg.userId) === Number(props.myId);
  const targetIsTimedOut =
    !!props.menu.targetTimeoutUntil && new Date(props.menu.targetTimeoutUntil).getTime() > Date.now();
  const hasModeration = !!(
    props.perms?.canManageMods ||
    props.perms?.canDelete ||
    props.perms?.canTimeout ||
    props.perms?.canBan
  );
  const initials = String(msg.username || "?").trim().slice(0, 2);

  return createPortal(
    <div className="chat-user-menu-backdrop" onClick={props.closeMenu} role="presentation">
      <style>{USER_MENU_STYLES}</style>
      <section className="chat-user-menu" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Actions pour ${msg.username}`}>
        <header className="chat-user-menu__head">
          <div className="chat-user-menu__avatar">{initials || <UserRound size={17} />}</div>
          <div className="chat-user-menu__identity">
            <div className="chat-user-menu__name">{msg.username}</div>
            <div className="chat-user-menu__source"><Radio size={10} /> {msg.rumble ? "Message Rumble" : "Utilisateur LunaLive"}</div>
          </div>
          <button type="button" className="chat-user-menu__close" onClick={props.closeMenu} aria-label="Fermer"><X size={16} /></button>
        </header>

        <div className="chat-user-menu__body">
          {(showGoChannel || (!targetIsSelf && props.menu.isTargetSub !== true)) ? (
            <div className="chat-user-menu__section">
              <div className="chat-user-menu__label">Actions</div>
              <div className="chat-user-menu__grid">
                {showGoChannel ? (
                  <button type="button" className="chat-user-action accent" onClick={() => props.navigateToChannel(props.slug)}><Radio size={15} /> Voir la chaîne</button>
                ) : null}
                {!targetIsSelf && props.menu.isTargetSub !== true ? (
                  <button type="button" className="chat-user-action" onClick={() => props.doGiftSub(msg)} disabled={!!props.menu.giftSubLoading}>
                    <Gift size={15} /> {props.menu.giftSubLoading ? "Envoi…" : "Offrir un sub"}
                  </button>
                ) : null}
              </div>
              {!targetIsSelf && props.isAuthed && props.menu.subLoading ? <div className="chat-user-status">Vérification de l'abonnement…</div> : null}
              {!targetIsSelf && props.isAuthed && props.menu.isTargetSub === true ? <div className="chat-user-status"><ShieldCheck size={11} /> Déjà abonné à la chaîne</div> : null}
            </div>
          ) : null}

          {hasModeration ? (
            <div className="chat-user-menu__section">
              <div className="chat-user-menu__label">Modération</div>
              <div className="chat-user-menu__grid">
                {props.perms?.canManageMods ? (
                  <button type="button" className="chat-user-action" onClick={() => props.doSetMod(msg, !(props.menu.isTargetMod === true))} disabled={!!props.menu.modLoading || props.menu.isTargetMod == null}>
                    <ShieldCheck size={15} /> {props.menu.modLoading ? "Chargement…" : props.menu.isTargetMod ? "Retirer modérateur" : "Mettre modérateur"}
                  </button>
                ) : null}
                {props.perms?.canDelete ? (
                  <button type="button" className="chat-user-action danger" onClick={() => props.doDelete(msg)}><Trash2 size={15} /> Supprimer le message</button>
                ) : null}
                {props.perms?.canTimeout && !targetIsSelf && targetIsTimedOut ? (
                  <button type="button" className="chat-user-action" onClick={() => props.doUnmute(msg)}><Volume2 size={15} /> Retirer le timeout</button>
                ) : null}
                {props.perms?.canBan && !targetIsSelf ? (
                  <button type="button" className="chat-user-action danger" onClick={() => props.doBan(msg)}><Ban size={15} /> Bannir du chat</button>
                ) : null}
              </div>

              {props.perms?.canTimeout && !targetIsSelf ? (
                <div style={{ marginTop: 12 }}>
                  <div className="chat-user-menu__label"><Clock3 size={10} style={{ verticalAlign: -2, marginRight: 5 }} /> Durée du timeout</div>
                  <div className="chat-timeouts">
                    {[
                      { label: "10 s", sec: 10 },
                      { label: "1 min", sec: 60 },
                      { label: "10 min", sec: 600 },
                      { label: "1 h", sec: 3600 },
                      { label: "24 h", sec: 86400 },
                    ].map((item) => (
                      <button type="button" className="chat-timeout" key={item.sec} onClick={() => props.doTimeout(msg, item.sec)}>{item.label}</button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </div>,
    document.body
  );
}

/* =========================================================
   Main component
   ========================================================= */
export function ChatPanel({
  slug,
  onRequireLogin,
  compact = false,
  autoFocus = false,
  onFollowsCount,
  // dock par défaut (11 juil) : le menu bot est un popup contextuel
  // draggable par-dessus le reste, ouvert par le bouton flottant 🤖
  botMenuVariant = "dock",
  visualMode = "default",

  // ✅ NEW
  botMenuDockWidth,
  // ✅ NEW : si true, les commandes (texte commençant par "!") envoyées
  // depuis ce panel sont exécutées par le bot mais N'APPARAISSENT PAS dans
  // le chat (épure la timeline pour les FSB depuis stream-control).
  streamControl = false,
  actionsRef,
  onCanManageSettings,
  showBotFab = true,
  popupAlign = "center",
  quickActions,
  onJoinRole,
}: {
  slug: string;
  onRequireLogin: () => void;
  compact?: boolean;
  autoFocus?: boolean;
  onFollowsCount?: (n: number) => void;

  botMenuVariant?: "modal" | "dock";
  visualMode?: "default" | "popup";

  // ✅ NEW
  botMenuDockWidth?: number;
  streamControl?: boolean;
  /** en mode compact (header caché), le parent peut piloter bot/options
      depuis sa propre barre (mobile : bot à côté du plein écran) */
  actionsRef?: React.MutableRefObject<{ openBot?: () => void; openSettings?: () => void } | null>;
  /** notifie le parent si l'utilisateur peut gérer les options (⚙️ mobile) */
  onCanManageSettings?: (v: boolean) => void;
  /** false = pas de bouton/menu bot interne (la page fournit son propre
      FloatingBot détaché). true par défaut = popout chat autonome. */
  showBotFab?: boolean;
  /** chat détaché : position de la colonne de messages */
  popupAlign?: PopupAlign;
  /** chat détaché : boutons qui envoient une commande perso en un clic */
  quickActions?: QuickAction[];
  /** notifie la page du rôle obtenu à l'arrivée dans le chat */
  onJoinRole?: (role: string | null) => void;
}) {



  /* -------------------------
     Refs / callbacks
     ------------------------- */
  const onFollowsCountRef = React.useRef<((n: number) => void) | undefined>(undefined);
  React.useEffect(() => {
    onFollowsCountRef.current = onFollowsCount;
  }, [onFollowsCount]);

  const sockRef = React.useRef<Socket | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);

  const lastCaretRef = React.useRef<number>(0);
  const focusedRef = React.useRef(false);

  /* -------------------------
     Auth + nav
     ------------------------- */
  const { token, user } = useAuth();
  const navigate = useNavigate();

  /* -------------------------
     State (chat core)
     ------------------------- */
  const [messages, setMessages] = React.useState<ChatMsg[]>([]);
  const [activeEvents, setActiveEvents] = React.useState<ActiveEvent[]>([]);
  const specialSeqRef = React.useRef(0);
  const [viewerFollows, setViewerFollows] = React.useState<boolean | null>(null);
  const [viewerSubbed, setViewerSubbed] = React.useState<boolean | null>(null);
  const [predictionStake,setPredictionStake] = React.useState<number | null>(null);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [socketConnected, setSocketConnected] = React.useState(true);

  // ✅ IMPORTANT: join DOIT être déclaré avant mentionList/useMemo
  const [join, setJoin] = React.useState<JoinAck | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [appearance, setAppearance] = React.useState<StreamerAppearance>(DEFAULT_STREAMER_APPEARANCE);
  const [initialLoading, setInitialLoading] = React.useState(true);

  /* -------------------------
     Scroll
     ------------------------- */
  const atBottomRef = React.useRef(true);
  const [showJump, setShowJump] = React.useState(false);
  const userScrolledRef = React.useRef(false);
  const ignoreScrollRef = React.useRef(false);
  const pendingInitScrollRef = React.useRef(false);
  const animatedMsgIdsRef = React.useRef<Set<number>>(new Set());

  function isAtBottom(thresholdPx: number = 8) {
    const el = listRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= thresholdPx;
  }

  function scrollToBottom(behavior: ScrollBehavior = "auto") {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    atBottomRef.current = true;
    setShowJump(false);
  }

  function forceScrollBottomMultiPass() {
    const el = listRef.current;
    if (!el) return;

    const scroll = () => {
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
      setShowJump(false);
    };

    scroll();
    requestAnimationFrame(scroll);
    setTimeout(scroll, 50);
    setTimeout(scroll, 150);
    setTimeout(scroll, 300);
    setTimeout(scroll, 600);
  }

  function onScrollList() {
    const el = listRef.current;
    if (!el) return;

    const atBottom = isAtBottom();
    atBottomRef.current = atBottom;

    if (ignoreScrollRef.current) return; // ⛔ scroll causé par un nouveau message → on ignore

    if (atBottom) {
      userScrolledRef.current = false;
      setShowJump(false);
    } else {
      userScrolledRef.current = true;
      setShowJump(true);
    }
  }

  React.useLayoutEffect(() => {
    if (initialLoading) return;
    if (userScrolledRef.current) return;

    const el = listRef.current;
    if (!el) return;

    const scroll = () => {
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
    };

    scroll();
    requestAnimationFrame(scroll);

    const timers = [
      window.setTimeout(scroll, 50),
      window.setTimeout(scroll, 150),
      window.setTimeout(scroll, 300),
      window.setTimeout(scroll, 600),
    ];
    return () => timers.forEach(clearTimeout);
  }, [messages.length, initialLoading]);

  /* -------------------------
     Derived values
     ------------------------- */
  const perms = join?.perms;
  const state = join?.state;

  const isAuthed = !!token;
  const isBanned = !!state?.banned;
  const timeoutUntil = state?.timeoutUntil || null;
  const isTimedOut = !!timeoutUntil && new Date(timeoutUntil).getTime() > Date.now();
  const canSend = isAuthed && !isBanned && !isTimedOut;
  const isPopup = visualMode === "popup";
  const popupMargin = popupAlign === "left" ? "0 auto 0 0" : popupAlign === "right" ? "0 0 0 auto" : "0 auto";
  const popupOrigin = popupAlign === "left" ? "left top" : popupAlign === "right" ? "right top" : "center top";
  const popupItems = popupAlign === "left" ? "flex-start" : popupAlign === "right" ? "flex-end" : "center";

  const nameColor = appearance.chat.usernameColor;
  const msgColor = appearance.chat.messageColor;
  const viewerSkinsLevel = (appearance.chat.viewerSkinsLevel ?? 1) as 1 | 2 | 3;

  const myId = join?.me?.id != null ? Number(join.me.id) : null;

  /* -------------------------
     Mobile keyboard handling
     ------------------------- */
  const [kbInset, setKbInset] = React.useState(0);
  const isCoarse = React.useMemo(() => {
    if (typeof window === "undefined") return false;
    return (
      window.matchMedia?.("(pointer: coarse)")?.matches || window.matchMedia?.("(max-width: 820px)")?.matches
    );
  }, []);

  React.useEffect(() => {
    if (!isCoarse) return;

    const vv: any = (window as any).visualViewport;
    if (!vv) return;

    const compute = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - (vv.offsetTop || 0)));
      setKbInset(inset);
    };

    compute();
    vv.addEventListener?.("resize", compute);
    vv.addEventListener?.("scroll", compute);

    return () => {
      vv.removeEventListener?.("resize", compute);
      vv.removeEventListener?.("scroll", compute);
    };
  }, [isCoarse]);

  React.useEffect(() => {
    if (!isCoarse) return;
    if (!kbInset) return;
    requestAnimationFrame(() => {
      if (atBottomRef.current) scrollToBottom("auto");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kbInset, isCoarse]);

  /* -------------------------
     Mention state (kept)
     ------------------------- */
  const [viewers] = React.useState<ViewerRow[]>([]);
  const [mention, setMention] = React.useState<null | { start: number; end: number; q: string; active: number }>(
    null
  );

  function viewerCandidates(): ViewerRow[] {
    const base = Array.isArray(viewers) && viewers.length ? viewers : [];

    if (base.length) {
      const seen = new Set<string>();
      const out: ViewerRow[] = [];
      for (const v of base) {
        const k = normKey(v?.username);
        if (!k) continue;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ userId: Number(v.userId || 0), username: String(v.username) });
      }
      out.sort((a, b) => a.username.localeCompare(b.username));
      return out;
    }

    const seen = new Set<string>();
    const out: ViewerRow[] = [];

    const me = join?.me?.username ? String(join.me.username) : "";
    if (me) {
      seen.add(normKey(me));
      out.push({ userId: join?.me?.id ? Number(join.me.id) : 0, username: me });
    }

    for (const m of messages) {
      if (!m || !m.username) continue;
      const k = normKey(m.username);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push({ userId: Number((m as any).userId || 0), username: String(m.username) });
    }

    out.sort((a, b) => a.username.localeCompare(b.username));
    return out;
  }

  const mentionList = React.useMemo(() => {
    if (!mention) return [];
    const q = normKey(mention.q);
    const list = viewerCandidates();
    const filtered = q ? list.filter((u) => normKey(u.username).startsWith(q)) : list;
    return filtered.slice(0, 10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mention, viewers, messages.length, join?.me?.username]);

  /* -------------------------
     Socket helpers
     ------------------------- */
  function emitSocket(event: string, payload: any) {
    return new Promise<any>((resolve) => {
      sockRef.current?.emit(event as any, payload, (ack: any) => resolve(ack));
    });
  }

  /* -------------------------
     Rain join
     ------------------------- */
  async function joinRain(_from: "toast" | "chat" = "toast") {
    if (!token) { onRequireLogin(); return false; }

    try {
      const r = await fetch(`${apiBase()}/me/bot/bot_rain/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ slug }),
      }).then((x) => x.json());

      if (!r?.ok) {
        const err = String(r?.error || "join_failed");
        const msg =
          err === "already_joined"
            ? "Tu es déjà inscrit ✅"
            : err === "not_open"
            ? "Inscription fermée."
            : err === "offline"
            ? "Stream offline."
            : err === "disabled"
            ? "Rain désactivée."
            : err;

        window.dispatchEvent(
          new CustomEvent("ui:toast", {
            detail: { kind: err === "already_joined" ? "info" : "error", title: "🌧️ Rain", message: msg },
          })
        );
        return err === "already_joined";
      }

      window.dispatchEvent(
        new CustomEvent("ui:toast", { detail: { kind: "success", title: "🌧️ Rain", message: "Inscription validée ✅" } })
      );
      return true;
    } catch (e: any) {
      window.dispatchEvent(
        new CustomEvent("ui:toast", { detail: { kind: "error", title: "🌧️ Rain", message: String(e?.message || "Erreur") } })
      );
      return false;
    }
  }

  /* -------------------------
     Messages spéciaux : handlers
     ------------------------- */
  // Ajoute une ligne "récap" centrée dans le flux (ex: "🌧️ Rain terminée…").
  function pushRecap(html: string) {
    const id = -(Date.now() * 100000 + (specialSeqRef.current = (specialSeqRef.current + 1) % 100000));
    const m: ChatMsg = {
      id, userId: 0, username: "LunaLive", body: "", createdAt: new Date().toISOString(),
      type: "recap" as any, data: { html },
    };
    animatedMsgIdsRef.current.add(id);
    setMessages((prev) => {
      const next = [...prev, m];
      if (next.length > 50) next.splice(0, next.length - 50);
      return next;
    });
    forceScrollBottomMultiPass();
  }

  // Message système dans le flux ("X a récupéré ses rubis"…).
  function pushSystem(html: string) {
    const id = -(Date.now() * 100000 + (specialSeqRef.current = (specialSeqRef.current + 1) % 100000));
    const m: ChatMsg = {
      id, userId: 0, username: "LunaLive", body: "", createdAt: new Date().toISOString(),
      type: "sys" as any, data: { html },
    };
    animatedMsgIdsRef.current.add(id);
    setMessages((prev) => {
      const next = [...prev, m];
      if (next.length > 50) next.splice(0, next.length - 50);
      return next;
    });
    forceScrollBottomMultiPass();
  }

  // Carte actionnable (rain/roue/prédiction/coffre) dans le flux → référence
  // l'event vivant du moteur par actId.
  function pushActCard(actId: string) {
    const id = -(Date.now() * 100000 + (specialSeqRef.current = (specialSeqRef.current + 1) % 100000));
    const m: ChatMsg = {
      id, userId: 0, username: "LunaLive", body: "", createdAt: new Date().toISOString(),
      type: "act" as any, data: { actId },
    };
    animatedMsgIdsRef.current.add(id);
    setMessages((prev) => {
      const next = [...prev, m];
      if (next.length > 50) next.splice(0, next.length - 50);
      return next;
    });
    forceScrollBottomMultiPass();
  }

  // Moteur d'events actionnables v2 (état partagé chat ↔ épinglé). En vrai
  // chat : simulate=false (pas de faux participants ; le backend socket
  // gère les participations et résultats partagés).
  async function runEventAction(path:string,body:any) {
    if(!token){onRequireLogin();return false;}
    try {
      const response=await fetch(`${apiBase()}${path}`,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
      const result=await response.json();
      if(!response.ok||result.ok===false) throw new Error(result.reason==="forbidden"?"Action réservée au streamer.":"Action refusée. Réessaie.");
      if(path.endsWith("/draw")&&!result.winner) throw new Error("Aucun participant inscrit à la roue.");
      return true;
    }catch(error:any){window.dispatchEvent(new CustomEvent("ui:toast",{detail:{kind:"error",title:"Événement",message:error?.message||"Action indisponible."}}));return false;}
  }
  const actEngine = useActionableEngine({
    me: join?.me?.username ?? "Toi",
    poolNames: [],
    emitSystem: pushSystem,
    emitRecap: pushRecap,
    addChatCard: pushActCard,
    simulate: false,
    stake: predictionStake,
    // Participation RÉELLE : chaque action de carte route vers le vrai endpoint
    // LunaLive ; l'état (compteur, %, résultat) revient par socket.
    onRealJoin: async (e) => {
      if (e.kind === "rain") return joinRain("chat");
      if (!token) { onRequireLogin(); return false; }
      const path = e.kind === "wheel" ? "/me/bot/bot_wheel/join" : `/streamers/${encodeURIComponent(slug)}/chest/join`;
      try {
        const response = await fetch(`${apiBase()}${path}`, {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ slug }), signal: AbortSignal.timeout(10000),
        });
        const result = await response.json();
        if (!response.ok || result?.ok === false) throw new Error(result.error === "need_watchtime" ? "Il faut regarder le stream plus longtemps." : "Participation refusée.");
        return true;
      } catch (error: any) {
        window.dispatchEvent(new CustomEvent("ui:toast", { detail: { kind: "error", title: "Participation", message: error?.message || "Réessaie dans un instant." } }));
        return false;
      }
    },
    onRealVote: async (_e, opt) => {
      if (!token) { onRequireLogin(); return false; }
      try {
        const response = await fetch(`${apiBase()}/api/bot/predictions/bet`, {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ streamerSlug: slug, choice: opt === "yes" ? 1 : 2, round: _e.round, stake: predictionStake }), signal: AbortSignal.timeout(10000),
        });
        const result = await response.json();
        if (result.reason === "already_bet") return true;
        if (!response.ok || result?.ok === false) throw new Error(result.reason === "not_enough_rubis" ? "Pas assez de rubis." : "Mise refusée.");
        return true;
      } catch (error: any) {
        window.dispatchEvent(new CustomEvent("ui:toast", { detail: { kind: "error", title: "Prédiction", message: error?.message || "Mise refusée." } }));
        return false;
      }
    },
    onRealResolveWheel: async () => runEventAction("/me/bot/bot_wheel/draw", { slug }),
    onRealResolvePredict: async (event,winner) => runEventAction("/api/bot/predictions/resolve", { streamerSlug:slug,round:event.round,winning:winner==="yes"?1:2 }),

  });
  const isStreamerRole = join?.role === "streamer" || join?.role === "admin";
  React.useEffect(() => { actEngine.reset(); setActiveEvents([]); }, [slug, actEngine.reset]);

  // Sondages : état serveur (poll:update) + vote du viewer, carte dans le flux.
  const [polls, setPolls] = React.useState<Record<number, PollState>>({});
  React.useEffect(() => { setPolls({}); }, [slug]);
  const mergePoll = React.useCallback((payload: any) => {
    setPolls((prev) => {
      const id = Number(payload?.id ?? payload?.pollId);
      const next = pollFromPayload(payload, prev[id]);
      return next ? { ...prev, [next.id]: next } : prev;
    });
  }, []);
  const votePoll = React.useCallback(async (pollId: number, choice: number) => {
    if (!token) { onRequireLogin(); return; }
    try {
      const response = await fetch(`${apiBase()}/api/bot/polls/vote`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ streamerSlug: slug, pollId, choice }), signal: AbortSignal.timeout(10000),
      });
      const result = await response.json();
      if (!response.ok || result?.ok === false) throw new Error(result?.reason === "poll_closed" ? "Le sondage est terminé." : "Vote refusé.");
      if (result.poll) mergePoll(result.poll);
    } catch (error: any) {
      window.dispatchEvent(new CustomEvent("ui:toast", { detail: { kind: "error", title: "Sondage", message: error?.message || "Vote refusé." } }));
    }
  }, [token, slug, onRequireLogin, mergePoll]);
  React.useEffect(() => { setPredictionStake(null); }, [token]);

  // Prompt "annoncer ton rank-up ?" : si le viewer a monté de niveau ailleurs
  // sur le site dans les 10 dernières minutes, on lui propose à l'ouverture du
  // chat. Oui → carte level ; Non → on retire pour ce niveau (ne réapparaît plus).
  const [rankupLevel, setRankupLevel] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!token) { setRankupLevel(null); return; }
    let alive = true;
    fetch(`${apiBase()}/me/rankup/pending`, { headers: { Authorization: `Bearer ${token}` } })
      .then((x) => x.json())
      .then((r) => { if (alive && r?.ok && r.pending) setRankupLevel(Number(r.pending.level)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [token, slug]);
  function announceRankup() {
    setRankupLevel(null);
    void fetch(`${apiBase()}/me/rankup/announce`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ slug }),
    }).catch(() => {});
  }
  function dismissRankup() {
    setRankupLevel(null);
    void fetch(`${apiBase()}/me/rankup/dismiss`, {
      method: "POST", headers: { Authorization: `Bearer ${token || ""}` },
    }).catch(() => {});
  }

  // Bouton GG! → envoie un message COHÉRENT avec le contexte de la carte.
  const GG_MESSAGES: Record<string, string[]> = {
    boss: ["ON L'A EU ! 🔥", "GG la team, boss à terre 💀", "Quelle bataille ⚔️", "La commu est trop forte 💪", "Boss down, bien joué à tous 🏆"],
    sub: ["Merci pour le sub, énorme 💜", "GG le sub, bienvenue au club ⭐", "Big up pour le soutien 🙌", "Un sub de plus, la famille grandit 🔥", "Respect pour le soutien 🙏"],
    follow: ["Bienvenue sur la chaîne ! 👋", "GG le follow, content de t'avoir 💙", "+1 dans la famille 🎉", "Yo bienvenue à toi 🙌", "Un follow de plus, on monte 🚀"],
    combo: ["Ça enchaîne, on lâche rien 🔥", "Combo de malade 💪", "La hype monte 🚀", "On est chauds là 🔥", "Enchaînement parfait 👏"],
    don: ["Merci pour le don, énorme 💚", "Trop généreux, respect 🙏", "Merci beaucoup, ça fait plaisir 👏", "Big up pour le don 💚", "Générosité au top 🙌"],
    level: ["GG le level up ⭐", "Bravo, ça grimpe 🎉", "Nouveau palier, bien joué 💪", "Ça monte fort 🚀", "Level up mérité 👏"],
    raid: ["Bienvenue les raiders ! 🔥", "Merci pour le raid, énorme 💜", "Hello la commu, installez-vous 👋", "Trop stylé ce raid 🙌", "Bienvenue à tous, faites comme chez vous 🎉"],
  };
  function handleGg(who: string | null, kind: SpecialEventType) {
    const pool = GG_MESSAGES[kind] || GG_MESSAGES.follow;
    const base = pool[Math.floor(Math.random() * pool.length)];
    const nameable = kind === "follow" || kind === "sub" || kind === "don" || kind === "level";
    const txt = who && nameable && Math.random() > 0.5 ? `${base} @${who}` : base;
    void sendBody(txt);
  }

  // Combo : seule une action confirmée par le serveur déclenche une carte.
  const followingBusy = React.useRef(new Set<string>());
  async function handleCombo(_nextMult: number, kind: "follow" | "sub") {
    if(kind==="sub"){handleSubscribe();return false;}
    if(viewerFollows!==false) return false;
    return handleFollowChannel(slug);
  }

  function removeActiveEvent(id: string) {
    setActiveEvents((prev) => prev.filter((e) => e.id !== id));
  }

  // État follow/sub du viewer pour la chaîne courante (conditionne Combo / S'abonner).
  React.useEffect(() => {
    if (!token || !slug) {
      setViewerFollows(false);
      setViewerSubbed(false);
      return;
    }
    let alive = true;
    setViewerFollows(null);setViewerSubbed(null);
    const refreshMembership = async () => {
      try {
        const r = await fetch(`${apiBase()}/streamers/${encodeURIComponent(slug)}`, {
          headers: { Authorization: `Bearer ${token}` },
        }).then((x) => x.json());
        if (alive && r?.ok !== false && typeof r?.isFollowing === "boolean") setViewerFollows(!!r?.isFollowing || Number(r?.ownerUserId)===Number(user?.id));
      } catch { /* ignore */ }
      try {
        const st = await fetch(`${apiBase()}/streamers/${encodeURIComponent(slug)}/gift-subs/status`, {
          headers: { Authorization: `Bearer ${token}` },
        }).then((x) => x.json());
        if (alive && st?.ok && typeof st.isSub === "boolean") setViewerSubbed(st.isSub);
      } catch { /* ignore */ }
    };
    void refreshMembership();
    const interval=window.setInterval(()=>void refreshMembership(),15000);
    window.addEventListener("focus",refreshMembership);
    window.addEventListener("ui:follow_changed",refreshMembership);
    return () => {alive=false;window.clearInterval(interval);window.removeEventListener("focus",refreshMembership);window.removeEventListener("ui:follow_changed",refreshMembership);};
  }, [token, slug, user?.id]);

  /* -------------------------
     Messages spéciaux : actions des cartes (follow / sub / boss)
     ------------------------- */
  // Bouton "Suivre"/"Soutenir" (carte raid) → follow réel de la chaîne visée.
  // asFollowEvent (chaîne raidée) → spawn en plus une carte "follow" contexte
  // pour le viewer, comme un vrai follow apparaîtrait dans le chat.
  async function handleFollowChannel(chSlug: string, _asFollowEvent?: boolean) {
    if(!token){onRequireLogin();return false;}
    const target=String(chSlug||"").trim();
    if(!target||followingBusy.current.has(target.toLowerCase())) return false;
    followingBusy.current.add(target.toLowerCase());
    try {
      await followStreamer(target,token);
      if(target.toLowerCase()===String(slug).toLowerCase()) setViewerFollows(true);
      window.dispatchEvent(new CustomEvent("ui:toast",{detail:{kind:"success",title:"Suivi",message:`Tu suis désormais ${target}`}}));
      return true;
    } catch {
      window.dispatchEvent(new CustomEvent("ui:toast",{detail:{kind:"error",title:"Suivi",message:"Impossible de suivre cette chaîne. Réessaie."}}));
      return false;
    } finally {followingBusy.current.delete(target.toLowerCase());}
  }
  const loadFollowing=React.useCallback(async(target:string)=>{
    if(!target) return true;
    if(!token) return false;
    const r=await fetch(`${apiBase()}/streamers/${encodeURIComponent(target)}`,{headers:{Authorization:`Bearer ${token}`},cache:"no-store"});
    if(!r.ok) throw new Error("follow_status_failed");
    const data=await r.json();
    return !!data.isFollowing||Number(data.ownerUserId)===Number(user?.id);
  },[token,user?.id]);

  // Bouton "S'abonner aussi" (carte sub) → ouvre la SubModal de la page
  // streamer (elle écoute cet event). Fallback : page streamer.
  function handleSubscribe() {
    if (!token) return onRequireLogin();
    if (isPopup) { window.open(`/s/${encodeURIComponent(slug)}?subscribe=1`, `lunalive_sub_${slug}`, "noopener"); return; }
    window.dispatchEvent(new CustomEvent("ui:open_sub", { detail: { slug } }));
  }

  // Bouton "Voir l'event" (carte boss) → page événement boss.
  function handleBossPage() {
    navigate("/event/boss");
  }

  /* -------------------------
     Chat settings (gear)
     ------------------------- */
  const canManageSettings = join?.role === "mod" || join?.role === "streamer" || join?.role === "admin";
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsLoading, setSettingsLoading] = React.useState(false);
  const [chatSettings, setChatSettings] = React.useState<ChatSettings>({
    allowLinks: true,
    followOnly: false,
    subOnly: false,
    dliveUsername: null,
    dliveSyncPublic: false,
    dliveSyncPopup: false,
  });


  async function fetchSettings() {
    if (!token) return;
    try {
      const st = await emitSocket("chat:settings_get", { slug });
      if (st?.ok && st.settings) {
      setChatSettings({
        allowLinks: !!st.settings.allowLinks,
        followOnly: !!st.settings.followOnly,
        subOnly: !!st.settings.subOnly,
        dliveSyncPublic: !!st.settings.dliveSyncPublic,
        dliveSyncPopup: !!st.settings.dliveSyncPopup,
        dliveUsername: st.settings.dliveUsername ? String(st.settings.dliveUsername) : null,
      });
      }
    } catch {}
  }

  /* -------------------------
     Bot / Emotes state
     ------------------------- */
  const [botOpen, setBotOpen] = React.useState(false);

  const [emoteOpen, setEmoteOpen] = React.useState(false);
  const [emoteTab, setEmoteTab] = React.useState<EmoteKind>("emoji");
  const [emotesChannel, setEmotesChannel] = React.useState<EmoteItem[]>([]);
  const [emotesGlobal, setEmotesGlobal] = React.useState<EmoteItem[]>([]);
  const [favs, setFavs] = React.useState<{ emoji: string[]; gif: string[] }>({ emoji: [], gif: [] });
  async function fetchEmotes() {
    try {
      const r = await fetch(`${apiBase()}/chat/${encodeURIComponent(String(slug))}/emotes`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(8000),
      }).then((x) => x.json());

      const j = r as EmotesPayload;
      if (!j?.ok) throw new Error("bad_payload");

      const all = emotesFromPayload(j);

      const favorites = Array.isArray(j.favorites) ? j.favorites : [];
      const act = all.filter((e) => ((e as any).status ? (e as any).status === "active" : true));

      setEmotesChannel(act.filter((e) => e.scope === "channel"));
      setEmotesGlobal(act.filter((e) => e.scope === "global" || e.scope === "native"));

      setFavs({
        emoji: favorites.filter((e) => e.kind === "emoji" && e.id != null).map((e) => String(e.id)),
        gif: favorites.filter((e) => e.kind === "gif" && e.id != null).map((e) => String(e.id)),
      });
    } catch {
      setEmotesChannel([]);
      setEmotesGlobal([]);
      setFavs({ emoji: [], gif: [] });
    }
  }

  // Resolver identity changes with the catalogue, so memoized history bubbles
  // update when images arrive after their messages.
  const resolveEmote = React.useMemo(
    () => createEmoteResolver([...emotesGlobal, ...emotesChannel], apiBase()),
    [emotesGlobal, emotesChannel]
  );
  React.useLayoutEffect(() => {
    if (atBottomRef.current) forceScrollBottomMultiPass();
  }, [resolveEmote]);

  function insertAtCaret(text: string) {
    const el = inputRef.current;
    const cur = String(input || "");

    const start = el?.selectionStart ?? lastCaretRef.current ?? cur.length;
    const end = el?.selectionEnd ?? start;

    const next = cur.slice(0, start) + text + cur.slice(end);
    setInput(next);

    window.setTimeout(() => {
      const pos = start + text.length;
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
      lastCaretRef.current = pos;
    }, 0);
  }

  async function toggleFav(item: EmoteItem) {
    if (item.scope === "channel") return;
    if (!token) return onRequireLogin();
    if (item.id == null) return;

    const id = Number(item.id);
    if (!id) return;

    const listKey = item.kind === "emoji" ? "emoji" : "gif";
    const isFav = (listKey === "emoji" ? favs.emoji : favs.gif).includes(String(id));

    try {
      if (isFav) {
        await fetch(`${apiBase()}/me/emotes/favorites/${id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }).then((x) => x.json());
      } else {
        await fetch(`${apiBase()}/me/emotes/favorites/${id}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }).then((x) => x.json());
      }

      setFavs((prev) => {
        const nextList = listKey === "emoji" ? [...prev.emoji] : [...prev.gif];
        const sid = String(id);
        const idx = nextList.indexOf(sid);
        if (idx >= 0) nextList.splice(idx, 1);
        else nextList.unshift(sid);
        return listKey === "emoji" ? { ...prev, emoji: nextList } : { ...prev, gif: nextList };
      });
    } catch {}
  }

  /* -------------------------
     Auto-refresh when my timeout ends
     ------------------------- */
  React.useEffect(() => {
    if (!join?.state?.timeoutUntil) return;

    const until = new Date(join.state.timeoutUntil).getTime();
    const ms = until - Date.now() + 250;
    if (ms <= 0) {
      sockRef.current?.emit("chat:refresh", { slug });
      return;
    }

    const t = window.setTimeout(() => {
      setJoin((prev) => (prev ? { ...prev, state: { ...(prev.state || { banned: false }), timeoutUntil: null } } : prev));
      sockRef.current?.emit("chat:refresh", { slug });
    }, ms);

    return () => window.clearTimeout(t);
  }, [slug, join?.state?.timeoutUntil]);

  React.useEffect(() => {
    const onJoin = (ev: any) => {
      const s = String(ev?.detail?.slug || "");
      if (!s) return;
      if (s.toLowerCase() !== String(slug).toLowerCase()) return;
      joinRain("toast");
    };

    window.addEventListener("ui:rain_join", onJoin as any);
    return () => window.removeEventListener("ui:rain_join", onJoin as any);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, token]);

  /* -------------------------
     Socket connect + join
     ------------------------- */
  React.useEffect(() => {
    const s = String(slug || "").trim();
    const slugLower = s.toLowerCase();
    if (!s) return;

    setMessages([]);
    setShowJump(false);
    atBottomRef.current = true;
    setInitialLoading(true);
    pendingInitScrollRef.current = false;

    try {
      sockRef.current?.disconnect();
    } catch {}
    sockRef.current = null;

    const socket = io(apiBase(), {
      transports: ["websocket", "polling"],
      withCredentials: false,
      auth: token ? { token } : {},
    });

    sockRef.current = socket;
    setSocketConnected(false);
    let disposed = false;
    let historyRequest: AbortController | null = null;
    let arrived: ChatMsg[] = [];
    let deletedDuringHistory = new Set<number>();
    const syncHistory = async () => {
      if (disposed || historyRequest) return;
      const controller = new AbortController();
      historyRequest = controller;
      arrived = [];
      deletedDuringHistory = new Set();
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const r = await fetch(`${apiBase()}/chat/${encodeURIComponent(s)}/messages?limit=50`, {
          signal: controller.signal, cache: "no-store",
        });
        const j = await r.json();
        if (!r.ok || !j?.ok) throw new Error(j?.error || "messages_failed");
        if (disposed || controller.signal.aborted) return;
        const liveMessages = arrived;
        const deletedIds = deletedDuringHistory;
        setMessages(current => reconcileChatHistory<ChatMsg>(
          j.messages || [], liveMessages, current.filter(message => message.id < 0),
        ).filter(message => !deletedIds.has(message.id)));
        pendingInitScrollRef.current = true;
        setError(null);
      } catch (e: any) {
        if (!disposed && !controller.signal.aborted) setError(String(e?.message || "messages_failed"));
      } finally {
        window.clearTimeout(timeout);
        if (historyRequest === controller) historyRequest = null;
        if (!disposed) setInitialLoading(false);
      }
    };
    const cancelHistory = () => { historyRequest?.abort(); historyRequest = null; };
    socket.on("disconnect", cancelHistory);

    socket.on("connect_error", (e: any) => {
      setSocketConnected(false);
      setError(String(e?.message || "socket_connect_error"));
    });

    socket.on("ui:toast", (payload: any) => {
      if (!payload?.title) return;
      window.dispatchEvent(new CustomEvent("ui:toast", { detail: payload }));
    });

    // État partagé (compteur / % / clôture / résultat) diffusé par le backend.
    socket.on("act:rain", (p: any) => {
      if (!p || p.round == null) return;
      actEngine.patchByRound("rain", p.round, {
        serverCount: p.count != null ? Number(p.count) : undefined,
        resolved: !!p.resolved,
      });
    });
    socket.on("act:chest", (p: any) => {
      if (!p || p.round == null) return;
      actEngine.patchByRound("chest", p.round, {
        serverCount: p.count != null ? Number(p.count) : undefined,
        resolved: !!p.resolved,
      });
    });
    socket.on("act:predict", (p: any) => {
      if (!p || p.round == null) return;
      actEngine.patchByRound("predict", p.round, {
        pctYes: p.pctYes != null ? Number(p.pctYes) : undefined,
        serverCount: p.count != null ? Number(p.count) : undefined,
        totalStake: p.totalStake != null ? Number(p.totalStake) : undefined,
        resolved: !!p.resolved,
      });
    });
    socket.on("poll:update", (p: any) => mergePoll(p));
    socket.on("act:wheel", (p: any) => {
      if (!p) return;
      // Tirage : même roue/gagnant chez tous. Sinon simple maj compteur.
      if (Array.isArray(p.names) && p.winner) {
        actEngine.applyWheelResult(p.round ?? null, p.names.map(String), String(p.winner));
      } else if (p.count != null && p.round != null) {
        actEngine.patchByRound("wheel", p.round, { serverCount: Number(p.count) });
      } else if (p.resolved && p.round != null) {
        actEngine.patchByRound("wheel", p.round, { resolved: true });
      }
    });

    socket.on("chat:message", (msg: ChatMsg) => {
      // Events actionnables (rain/roue/prédiction/coffre) → moteur v2 : carte
      // dans le flux + chip épinglé synchronisés (actEngine.open est stable).
      if (msg && typeof msg.type === "string" && ACTIONABLE_TYPES.has(msg.type)) {
        actEngine.open(msg.type as any, { ...(msg.data || {}), createdAt: msg.createdAt, messageId: msg.id });
        return;
      }
      if (msg.type === "poll") mergePoll(msg.data);
      if (msg.type==="combo"&&msg.data?.real) {
        const kind=msg.data.kind==="sub"?"sub":"follow";
        setActiveEvents(prev=>[...prev.filter(e=>e.id!==`combo:${kind}`),{id:`combo:${kind}`,type:"combo",data:msg.data}]);
      }
      if (historyRequest) arrived.push(msg);
      animatedMsgIdsRef.current.add(msg.id);
      setMessages((prev) => {
        // Dédup par id : un même socket peut être dans plusieurs rooms (public+popup)
        // après un changement de mode et recevoir le même chat:message 2x.
        if (prev.some((p) => p.id === msg.id)) return prev;
        const next = [...prev, msg];
        if (next.length > 50) next.splice(0, next.length - 50);
        return next;
      });
      forceScrollBottomMultiPass();
    });

    socket.on("chat:settings", (payload: any) => {
      if (!payload?.ok) return;
      const st = payload.settings || {};
      setChatSettings({
        allowLinks: !!st.allowLinks,
        followOnly: !!st.followOnly,
        subOnly: !!st.subOnly,
        dliveSyncPublic: !!st.dliveSyncPublic,
        dliveSyncPopup: !!st.dliveSyncPopup,
        dliveUsername: st.dliveUsername ? String(st.dliveUsername) : null,
      });
    });

    socket.on("stream:follows", (payload: any) => {
      const evSlug = String(payload?.slug || "").trim().toLowerCase();
      if (!evSlug || evSlug !== slugLower) return;

      const n = Number(payload?.followsCount);
      if (!Number.isFinite(n)) return;

      onFollowsCountRef.current?.(n);
    });

    socket.on("chat:cleared", () => {
      cancelHistory();
      setMessages([]);
      pendingInitScrollRef.current = true;
      requestAnimationFrame(() => scrollToBottom("auto"));
    });

    socket.on("chat:message_deleted", (payload: any) => {
      const id = Number(payload?.id || 0);
      if (!id) return;
      if (historyRequest) deletedDuringHistory.add(id);
      setMessages((prev) => prev.filter((m) => m.id !== id));
    });

    socket.on("chat:perms", (ack: JoinAck) => {
      if (!ack?.ok) return;
      setJoin((prev) => ({ ...(prev || {}), ...ack }));
      if (ack?.appearance) setAppearance(normalizeAppearance(ack.appearance));
    });

    socket.on("chat:appearance", (payload: any) => {
      if (!payload?.ok) return;
      setAppearance(normalizeAppearance(payload.appearance));
    });

    socket.on("chat:moderation_changed", () => {
      socket.emit("chat:refresh", { slug: s });
    });

    const mode = visualMode === "popup" ? "popup" : "public";
    let syncingEvents=false;
    const syncEvents = async () => {
      if(disposed||syncingEvents) return;
      syncingEvents=true;
      const requestedAt=Date.now();
      try {
        const response=await fetch(`${apiBase()}/chat/${encodeURIComponent(s)}/events`,{
          headers:token?{Authorization:`Bearer ${token}`}:{},cache:"no-store",signal:AbortSignal.timeout(10000),
        });
        const state=await response.json();
        if(disposed||!response.ok||!state.ok) return;
        actEngine.sync(state.events||[],state.complete||[],requestedAt);
        const pr=await fetch(`${apiBase()}/api/bot/polls/current?streamerSlug=${encodeURIComponent(s)}`,{
          headers:token?{Authorization:`Bearer ${token}`}:{},cache:"no-store",signal:AbortSignal.timeout(10000),
        });
        const pollState=await pr.json().catch(()=>null);
        if(!disposed&&pr.ok&&pollState?.poll) mergePoll(pollState.poll);
        if(token){
          const r=await fetch(`${apiBase()}/api/bot/predictions/stake`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
          const stake=await r.json();if(!disposed&&r.ok&&stake.ok) setPredictionStake(Number(stake.selected));
        }
      } catch {} finally {syncingEvents=false;}
    };
    const eventsPoll=window.setInterval(()=>{if(document.visibilityState==="visible") void syncEvents();},10000);
    const recovery = startChatRecovery(socket, {
      slug: s, mode,
      onStatus: setSocketConnected,
      onError: (error) => { setError(error); setInitialLoading(false); },
      onSync: () => { void syncHistory(); void syncEvents(); },
      onJoined: (ack: JoinAck) => {
        setJoin(ack);
        void syncEvents();
        setError(null);
        setAppearance(normalizeAppearance(ack.appearance));
        void syncHistory();
        if (ack.role === "mod" || ack.role === "streamer" || ack.role === "admin") void fetchSettings();
        void fetchEmotes();
        if (autoFocus) window.setTimeout(() => { if (!disposed) inputRef.current?.focus(); }, 50);
      },
    });
    const onVisible = () => { if (document.visibilityState === "visible") recovery.recover(); };
    window.addEventListener("online", recovery.recover);
    window.addEventListener("pageshow", recovery.recover);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      window.clearInterval(eventsPoll);
      recovery.dispose();
      historyRequest?.abort();
      window.removeEventListener("online", recovery.recover);
      window.removeEventListener("pageshow", recovery.recover);
      document.removeEventListener("visibilitychange", onVisible);
      try {
        try {
          socket.off("stream:follows");
        } catch {}
        socket.disconnect();
      } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, token, visualMode]);

  /* -------------------------
     Send message
     ------------------------- */
  async function send() {
    const text = input.replace(/\r/g, "").trim();
    await sendBody(text, { clearInput: true });
  }

  // envoi direct d'un body arbitraire (emote cliquée avec zone vide, etc.)
  async function sendBody(text: string, opts?: { clearInput?: boolean }) {
    setError(null);

    if (!isAuthed) {
      onRequireLogin();
      return;
    }
    if (isBanned) return setError("Tu es banni de ce chat.");
    if (isTimedOut) return setError(`Tu es en timeout (${fmtRemaining(timeoutUntil)}).`);

    if (!text) return;

    setSending(true);
    try {
      await new Promise<void>((resolve) => {
        sockRef.current?.emit("chat:send", { slug, body: text, streamControl }, (ack: any) => {
          if (!ack?.ok) {
            if (ack?.error === "auth_required") onRequireLogin();
            else if (ack?.error === "rate_limited") setError("Trop vite (slow mode 0.2s).");
            else if (ack?.error === "banned") setError("Tu es banni de ce chat.");
            else if (ack?.error === "links_disabled") setError("Les liens sont désactivés sur ce chat.");
            else if (ack?.error === "follow_only") setError("Chat réservé aux followers.");
            else if (ack?.error === "sub_only") setError("Chat réservé aux subs.");
            else if (ack?.error === "timed_out") {
              const ex = String(ack?.expiresAt || "");
              setJoin((prev) =>
                prev ? { ...prev, state: { ...(prev.state || { banned: false }), timeoutUntil: ex } } : prev
              );
              setError(`Tu es en timeout (${fmtRemaining(ex)}).`);
            } else if (ack?.error === "cannot_self") {
              setError("Action impossible sur toi-même.");
            } else {
              setError(String(ack?.error || "send_failed"));
            }
          } else {
            if (opts?.clearInput) setInput("");
            atBottomRef.current = true;
            forceScrollBottomMultiPass();
            if (focusedRef.current) window.setTimeout(() => inputRef.current?.focus(), 0);
          }
          resolve();
        });
      });
    } finally {
      setSending(false);
    }
  }

  /* -------------------------
     Menu actions (logic)
     ------------------------- */
  const [menu, setMenu] = React.useState<{
    open: boolean;
    x: number;
    y: number;
    msg: ChatMsg | null;

    modLoading?: boolean;
    isTargetMod?: boolean | null;

    timeoutLoading?: boolean;
    targetTimeoutUntil?: string | null;

    subLoading?: boolean;
    isTargetSub?: boolean | null;
    giftSubLoading?: boolean;
  }>({
    open: false,
    x: 0,
    y: 0,
    msg: null,
    isTargetMod: null,
    modLoading: false,
    timeoutLoading: false,
    targetTimeoutUntil: null,
    subLoading: false,
    isTargetSub: null,
    giftSubLoading: false,
  });

  function closeMenu() {
    setMenu({
      open: false,
      x: 0,
      y: 0,
      msg: null,
      isTargetMod: null,
      modLoading: false,
      timeoutLoading: false,
      targetTimeoutUntil: null,
      subLoading: false,
      isTargetSub: null,
      giftSubLoading: false,
    });
  }

  async function openMenuAt(x: number, y: number, msg: ChatMsg) {
    const hasUser = Number(msg.userId) > 0;

    const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

    const w = 320;   // largeur menu (comme dans ton drag)
    const h = 420;   // hauteur menu (comme dans ton drag)
    const maxX = window.innerWidth - 20;
    const maxY = window.innerHeight - 20;

    const cx = clamp(x, 8, maxX - w);
    const cy = clamp(y, 8, maxY - h);

    setMenu({
      open: true,
      x: cx,
      y: cy,
      msg,
      isTargetMod: null,
      modLoading: false,
      timeoutLoading: false,
      targetTimeoutUntil: null,
      subLoading: false,
      isTargetSub: null,
      giftSubLoading: false,
    });

    // Marque que le menu vient d'être ouvert pour éviter la fermeture immédiate
    menuJustOpened.current = true;
    setTimeout(() => {
      menuJustOpened.current = false;
    }, 100);

    // ✅ si pas d'utilisateur (DLive/externe), on ne fait pas les checks user-based
    // mais on laisse le menu ouvert pour au moins "Voir le profil"
    if (!hasUser) return;

    const isSelf = myId != null && Number(msg.userId) === Number(myId);

    if (!isSelf) {
      setMenu((m) => ({ ...m, subLoading: true, isTargetSub: null }));
      try {
        const r = await fetch(
          `${apiBase()}/streamers/${encodeURIComponent(String(slug))}/sub-status/${encodeURIComponent(String(msg.userId))}`,
          { headers: token ? { Authorization: `Bearer ${token}` } : undefined }
        ).then((x) => x.json());
        if (r?.ok) setMenu((m) => ({ ...m, subLoading: false, isTargetSub: !!r.isSub }));
        else setMenu((m) => ({ ...m, subLoading: false, isTargetSub: null }));
      } catch {
        setMenu((m) => ({ ...m, subLoading: false, isTargetSub: null }));
      }
    }

    if (perms?.canManageMods) {
      setMenu((m) => ({ ...m, modLoading: true }));
      const ack = await emitSocket("chat:mod_status", { slug, userId: msg.userId });
      if (ack?.ok) setMenu((m) => ({ ...m, modLoading: false, isTargetMod: !!ack.isMod }));
      else setMenu((m) => ({ ...m, modLoading: false, isTargetMod: null }));
    }

    if (perms?.canTimeout && !isSelf) {
      setMenu((m) => ({ ...m, timeoutLoading: true }));
      const ack = await emitSocket("chat:timeout_status", { slug, userId: msg.userId });
      if (ack?.ok) setMenu((m) => ({ ...m, timeoutLoading: false, targetTimeoutUntil: ack.timeoutUntil || null }));
      else setMenu((m) => ({ ...m, timeoutLoading: false, targetTimeoutUntil: null }));
    }
  }

  function openMenuMouse(e: React.MouseEvent, msg: ChatMsg) {
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    openMenuAt(e.clientX, e.clientY, msg);
  }

  const longPressTimer = React.useRef<number | null>(null);
  const menuJustOpened = React.useRef(false);
  function onTouchStartMsg(e: React.TouchEvent, msg: ChatMsg) {
    if (msg.userId <= 0) return;
    const t = e.touches?.[0];
    if (!t) return;

    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      openMenuAt(t.clientX, t.clientY, msg);
    }, 450);
  }
  function cancelLongPress() {
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  }

  function navigateToChannel(streamerSlugOrUsername: string) {
    closeMenu();
    // ⚠️ adapte si ta route n'est pas /streamer/:slug
    navigate(`/s/${encodeURIComponent(streamerSlugOrUsername)}`);
  }

  async function doGiftSub(msg: ChatMsg) {
    if (!token) {
      closeMenu();
      onRequireLogin();
      return;
    }

    setError(null);
    setMenu((m) => ({ ...m, giftSubLoading: true }));

    try {
      const r = await fetch(`${apiBase()}/streamers/${encodeURIComponent(String(slug))}/gift-sub`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ recipientUserId: Number(msg.userId) }),
      }).then((x) => x.json());

      if (!r?.ok) throw new Error(String(r?.error || "gift_sub_failed"));

      closeMenu();
      setError(`✅ Sub offert à ${msg.username}`);
    } catch (e: unknown) {
      setError(errMessage(e));
    } finally {
      setMenu((m) => ({ ...m, giftSubLoading: false }));
    }
  }

  async function doUnmute(msg: ChatMsg) {
    closeMenu();
    const ack = await emitSocket("chat:untimeout", { slug, userId: msg.userId });
    if (!ack?.ok) setError(String(ack?.error || "untimeout_failed"));
  }

  async function doDelete(msg: ChatMsg) {
    closeMenu();
    const ack = await emitSocket("chat:delete", { slug, messageId: msg.id });
    if (!ack?.ok) setError(String(ack?.error || "delete_failed"));
  }

  async function doTimeout(msg: ChatMsg, seconds: number) {
    closeMenu();
    const ack = await emitSocket("chat:timeout", { slug, userId: msg.userId, seconds });
    if (!ack?.ok) {
      if (ack?.error === "cannot_self") setError("Impossible de te mute toi-même.");
      else setError(String(ack?.error || "timeout_failed"));
    }
  }

  async function doBan(msg: ChatMsg) {
    closeMenu();
    const ok = window.confirm(`Bannir ${msg.username} ?`);
    if (!ok) return;
    const ack = await emitSocket("chat:ban", { slug, userId: msg.userId, messageId: msg.id });
    if (!ack?.ok) {
      if (ack?.error === "cannot_self") setError("Impossible de te ban toi-même.");
      else setError(String(ack?.error || "ban_failed"));
    } else if (ack.platformBan === "unsupported") {
      setError(`Masqué sur LunaLive. Ban ${ack.platform} à faire sur la plateforme.`);
    }
  }

  async function doSetMod(msg: ChatMsg, enabled: boolean) {
    closeMenu();
    const ack = await emitSocket("chat:mod_set", { slug, userId: msg.userId, enabled });
    if (!ack?.ok) setError(String(ack?.error || "mod_set_failed"));
  }

  /* =========================================================
     Input layout (✅ what you asked)
     - Row 1: Bot / Emoji / Gear (gear only mods+)
     - Row 2: textarea + Envoyer
     ========================================================= */
  const pickerBottomOffset = 62; // popovers sit above composer area (2 rows)

  const onClickBot = () => {
    if (!token) return onRequireLogin();
    setBotOpen(true);
  };

  const onClickEmoji = () => {
    // pas de focus() ici : sur mobile ça ouvrait le clavier avec le menu
    setEmoteOpen((v) => !v);
    fetchEmotes();
  };

  // clic emote : zone vide → ENVOI direct ; sinon insertion au curseur
  const onPickEmote = (e: EmoteItem) => {
    const token =
      e.kind === "emoji" && e.scope === "native" && e.char
        ? e.char
        : `:${e.kind === "gif" ? "g" : "e"}:${e.name}:`;
    if (!input.trim()) {
      void sendBody(token);
    } else {
      insertAtCaret(token);
    }
    setEmoteOpen(false);
  };

  const onClickGear = async () => {
    setError(null);
    setSettingsOpen(true);
    await fetchSettings();
  };

  // expose bot/options au parent (barre mobile au-dessus du panel compact)
  React.useEffect(() => {
    onCanManageSettings?.(canManageSettings);
    if (!actionsRef) return;
    actionsRef.current = {
      openBot: onClickBot,
      openSettings: canManageSettings ? () => void onClickGear() : undefined,
    };
    return () => {
      actionsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionsRef, canManageSettings, token]);

  React.useEffect(() => { onJoinRole?.(join?.role ?? null); }, [join?.role, onJoinRole]);

  const popupRef = React.useRef<Window | null>(null);

function openChatPopup() {
  const url = `${window.location.origin}/popout/chat/${encodeURIComponent(String(slug))}`;

  const w = 420;
  const h = 740;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) * 0.5));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) * 0.2));

  const features = [
    `width=${w}`,
    `height=${h}`,
    `left=${left}`,
    `top=${top}`,
    "resizable=yes",
    "scrollbars=yes",
  ].join(",");

  try {
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.focus();
      return;
    }
  } catch {}

  const win = window.open(url, `lunalive_chat_popup_${slug}`, features);
  if (!win) {
    setError("Popup bloquée par le navigateur. Autorise les popups pour ce site.");
    return;
  }
  popupRef.current = win;
  win.focus();
}

  /* =========================================================
     Render
     ========================================================= */
  return (
    <div
      className="llcRoot"
      style={{ height: "100%", display: "flex", flexDirection: "column" }}
      onClick={() => {
        if (!menuJustOpened.current) {
          closeMenu();
        }
      }}
    >
      {/* anim */}
      <style>
        {`@keyframes chatFadeLeft{from{opacity:0;transform:translateX(-10px)}to{opacity:1;transform:translateX(0)}}`}
      </style>
      <style>
        {`
        .ll-emote{
          background: transparent !important;
          border: none !important;
          box-shadow: none !important;
          filter: none !important;
          outline: none !important;
          text-shadow: none !important;
        }

        .chat-enter {
          will-change: transform, opacity;
          backface-visibility: hidden;
          transform-origin: left center;
        }
        @keyframes chatEnterSlide {
          0% { opacity: 0; transform: translateX(-12px); }
          60% { opacity: 1; transform: translateX(2px); }
          100% { opacity: 1; transform: translateX(0); }
        }
        .chat-enter.slide {
          animation: chatEnterSlide 220ms cubic-bezier(0.22, 0.61, 0.36, 1) both;
        }

        .llBotFab{
          position: fixed;
          right: 14px;
          bottom: calc(96px + env(safe-area-inset-bottom));
          z-index: 130;
          width: 52px;
          height: 52px;
          border-radius: 999px;
          border: 1px solid rgba(255,255,255,0.20);
          background: linear-gradient(135deg, #7c4dff, #38bdf8);
          box-shadow: 0 12px 34px rgba(0,0,0,0.5), 0 0 0 3px rgba(124,77,255,0.16);
          font-size: 24px;
          line-height: 1;
          color: white;
          cursor: pointer;
          animation: llBotFabBreath 3s ease-in-out infinite;
        }
        .llBotFab:active{ transform: scale(0.94); }
        @keyframes llBotFabBreath{
          0%, 100% { box-shadow: 0 12px 34px rgba(0,0,0,0.5), 0 0 0 3px rgba(124,77,255,0.16); }
          50% { box-shadow: 0 12px 34px rgba(0,0,0,0.5), 0 0 0 7px rgba(124,77,255,0.26); }
        }
        @media (prefers-reduced-motion: reduce){ .llBotFab{ animation: none; } }
      `}
      </style>

      <ChatHeader
        compact={!!compact}
        join={join}
        isBanned={isBanned}
        isTimedOut={isTimedOut}
        timeoutUntil={timeoutUntil}
        onClickGear={() => void onClickGear()}
        canManageSettings={canManageSettings}
        onOpenPopup={isPopup ? undefined : openChatPopup}
      />

      {/* bandeau reconnexion */}
      {!socketConnected && (
        <div style={{
          padding: "6px 12px", fontSize: 12, fontWeight: 700,
          background: "rgba(245,158,11,0.14)", borderBottom: "1px solid rgba(245,158,11,0.22)",
          color: "rgba(253,230,138,0.90)", display: "flex", alignItems: "center", gap: 6, flexShrink: 0,
        }}>
          <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "#f59e0b", animation: "sp-dot-pulse 1.4s ease-in-out infinite" }} />
          Reconnexion en cours…
        </div>
      )}

      {/* barre d'events actifs épinglée (rain / roue / prédiction / coffre / combo) */}
      <ActiveEventsBar
        events={activeEvents}
        onExpire={removeActiveEvent}
        onJoinRain={() => void joinRain("chat")}
        onSpin={() => {}}
        onVote={() => {}}
        onChestOpen={() => {}}
        onComboAdvance={handleCombo}
        viewerFollows={viewerFollows}
        viewerSubbed={viewerSubbed}
        recap={pushRecap}
      />
      <ActionablePinnedBar engine={actEngine} isStreamer={isStreamerRole} />
      {/* Sondage en cours dont la carte n'est pas dans le flux (arrivée après l'annonce) */}
      {Object.values(polls)
        .filter((p) => p.status === "open" && p.endsAtMs > Date.now() && !messages.some((m) => m.type === "poll" && Number(m.data?.pollId ?? m.data?.id) === p.id))
        .slice(-1)
        .map((p) => (
          <div key={`poll-pin-${p.id}`} style={{ padding: "8px 12px 0", flexShrink: 0 }}>
            <PollCard poll={p} onVote={(choice) => votePoll(p.id, choice)} />
          </div>
        ))}

      {rankupLevel != null && (
        <div style={{
          display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", flexShrink: 0,
          background: "linear-gradient(90deg, rgba(124,92,252,.16), rgba(91,142,248,.10))",
          borderBottom: "1px solid rgba(124,92,252,.22)", fontSize: 12.5, fontWeight: 700,
          color: "rgba(235,232,255,.95)",
        }}>
          <span>⭐ Niveau {rankupLevel} atteint ! Annoncer ton rank-up ?</span>
          <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            <button onClick={announceRankup} style={{ border: "1px solid rgba(124,92,252,.4)", background: "rgba(124,92,252,.25)", color: "#fff", fontWeight: 800, fontSize: 12, padding: "5px 12px", borderRadius: 8, cursor: "pointer" }}>Oui</button>
            <button onClick={dismissRankup} style={{ border: "1px solid rgba(255,255,255,.14)", background: "rgba(255,255,255,.05)", color: "rgba(235,232,255,.8)", fontWeight: 700, fontSize: 12, padding: "5px 12px", borderRadius: 8, cursor: "pointer" }}>Non</button>
          </div>
        </div>
      )}

      {/* zone scroll + jump */}
      <div className="llcScrollWrap" style={{ flex: 1, minHeight: 0, position: "relative" }}>
        <div
          ref={listRef}
          onScroll={onScrollList}
          className="chatScroll"
          style={{
            height: "100%",
            overflow: "auto",
            padding: isPopup ? 18 : 12,
            display: "flex",
            flexDirection: "column",
            gap: isPopup ? 14 : 10,
            alignItems: isPopup ? popupItems : "stretch",
            WebkitOverflowScrolling: "touch",
            ...({ ["--chat-name-color" as any]: nameColor, ["--chat-msg-color" as any]: msgColor } as any),
          }}
        >
          {initialLoading ? (
            <div style={{ opacity: 0.7, fontSize: 13 }}>Chargement…</div>
          ) : messages.length === 0 ? (
            <div style={{ opacity: 0.7, fontSize: 13 }}>Aucun message</div>
          ) : null}

          {(() => {
            return messages.map((m) => {
            // Ligne récap centrée (fin de rain, résultat prédiction, combo terminé…)
            if(m.type==='sys'||m.type==='recap')return <div key={m.id} className={animatedMsgIdsRef.current.has(m.id)?`chat-enter ${CHAT_ENTER_ANIM}`:undefined} onAnimationEnd={()=>animatedMsgIdsRef.current.delete(m.id)} style={{alignSelf:m.type==='recap'?(isPopup?popupItems:'center'):'stretch'}}><ChatEventLine kind={m.type} html={String(m.data?.html||'')}/></div>;

            // Carte actionnable (rain / roue / prédiction / coffre) — pilotée
            // par le moteur v2, synchronisée avec le chip épinglé.
            if ((m.type as any) === "act") {
              const ev = actEngine.events.find((x) => x.id === m.data?.actId) || null;
              return (
                <div
                  key={m.id}
                  className={animatedMsgIdsRef.current.has(m.id) ? `chat-enter ${CHAT_ENTER_ANIM}` : undefined}
                  onAnimationEnd={() => animatedMsgIdsRef.current.delete(m.id)}
                  style={{ width: "100%", maxWidth: isPopup ? 560 : undefined, margin: isPopup ? popupMargin : undefined }}
                >
                  <ActionableChatCard event={ev} engine={actEngine} isStreamer={isStreamerRole} />
                </div>
              );
            }

            if (m.type === "poll") {
              const pollId = Number(m.data?.pollId ?? m.data?.id);
              const state = polls[pollId] ?? pollFromPayload(m.data);
              return (
                <div
                  key={m.id}
                  className={animatedMsgIdsRef.current.has(m.id) ? `chat-enter ${CHAT_ENTER_ANIM}` : undefined}
                  onAnimationEnd={() => animatedMsgIdsRef.current.delete(m.id)}
                  style={{ width: "100%", maxWidth: isPopup ? 560 : undefined, margin: isPopup ? popupMargin : undefined }}
                >
                  <PollCard poll={state} onVote={(choice) => votePoll(pollId, choice)} />
                </div>
              );
            }

            // Carte "célébration" (raid / follow / combo / sub / don / boss / level)
            if (m.type && CELEBRATION_TYPES.has(m.type)) {
              return (
                <div
                  key={m.id}
                  className={animatedMsgIdsRef.current.has(m.id) ? `chat-enter ${CHAT_ENTER_ANIM}` : undefined}
                  onAnimationEnd={() => animatedMsgIdsRef.current.delete(m.id)}
                  style={{ width: "100%", maxWidth: isPopup ? 560 : undefined, margin: isPopup ? popupMargin : undefined }}
                >
                  <SpecialEventCard
                    type={m.type as SpecialEventType}
                    data={m.data || {}}
                    currentUsername={join?.me?.username ?? null}
                    viewerFollows={viewerFollows}
                    canFollow={join?.role!=="streamer"}
                    loadFollowing={loadFollowing}
                    viewerSubbed={viewerSubbed}
                    onGg={handleGg}
                    onCombo={handleCombo}
                    onFollowChannel={handleFollowChannel}
                    onSubscribe={handleSubscribe}
                    onBossPage={handleBossPage}
                  />
                </div>
              );
            }

            // Les messages externes Rumble sont persistés avec userId=0 pour
            // ne jamais leur accorder de droits LunaLive. Ils restent pourtant
            // des messages de viewers et doivent passer par ChatMessageBubble.
            const isSystem = m.userId === 0 && !m.rumble && !messagePresentation(m).platform;
            const isDeleted = !!m.deleted || m.body === "";
            if (m.userId !== 0 && isDeleted) return null;

            if (isSystem) {
              return (
                <SystemMessageCard
                  key={m.id}
                  msg={m}
                  joinRain={joinRain}
                  animated={animatedMsgIdsRef.current.has(m.id)}
                  margin={isPopup ? popupMargin : undefined}
                  origin={isPopup ? popupOrigin : undefined}
                />
              );
            }

            const baseCosmetics =
              DEBUG_FORCE_COSMETICS && m.username === DEBUG_USER
                ? (DEBUG_COSMETICS as ChatCosmetics)
                : (m.cosmetics ?? null);

            const effectiveCosmetics = applyViewerPolicy(baseCosmetics, viewerSkinsLevel);

            return (
              <div
                key={m.id}
                className={animatedMsgIdsRef.current.has(m.id) ? `chat-enter ${CHAT_ENTER_ANIM}` : undefined}
                onAnimationEnd={() => {
                  animatedMsgIdsRef.current.delete(m.id);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  openMenuAt(e.clientX, e.clientY, m);
                }}
                onContextMenu={(e) => openMenuMouse(e, m)}
                onTouchStart={(e) => onTouchStartMsg(e, m)}
                onTouchEnd={cancelLongPress}
                onTouchCancel={cancelLongPress}
                onTouchMove={cancelLongPress}
                style={{
                  cursor: "pointer",
                  width: "100%",
                  maxWidth: isPopup ? 560 : undefined,
                  margin: isPopup ? popupMargin : undefined,

                  // “plus gros” sans toucher ChatMessageBubble
                  transform: isPopup ? "scale(1.10)" : undefined,
                  transformOrigin: isPopup ? popupOrigin : "center top",

                  // “plus léger” (léger visuellement)
                  opacity: isPopup ? 0.96 : 1,
                  filter: isPopup ? "brightness(1.08) saturate(0.92)" : undefined,
                }}
              >
                <ChatMessageBubble
                  streamerAppearance={appearance}
                  currentUsername={join?.me?.username ?? null}
                  resolveEmote={resolveEmote}
                  msg={{ ...m, cosmetics: effectiveCosmetics }}
                />
              </div>
            );
          });
          })()}
        </div>

        <JumpToBottomButton
          show={showJump}
          onClick={() => {
            scrollToBottom("smooth");
            window.setTimeout(() => inputRef.current?.focus(), 0);
          }}
        />
      </div>

      {/* =========================================================
         INPUT (✅ new layout)
         ========================================================= */}
      <div
        className="llcComposer"
        style={{
          padding: 12,
          paddingBottom: 12 + (isCoarse ? kbInset : 0),
          borderTop: "1px solid rgba(255,255,255,0.06)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          // RÈGLE (Lucas) : la zone d'envoi reste TOUJOURS visible en bas
          // de l'écran, même quand la page scrolle autour du panneau chat
          position: "sticky",
          bottom: 0,
          zIndex: 8,
          background: "rgba(15,10,24,0.97)",
        }}
      >
        {error ? <div style={{ fontSize: 12, color: "rgba(255,120,150,0.95)" }}>{error}</div> : null}

        {/* popovers */}
        <EmotePicker
          open={emoteOpen}
          bottomOffsetPx={pickerBottomOffset}
          emoteTab={emoteTab}
          setEmoteTab={setEmoteTab}
          emotesChannel={emotesChannel}
          emotesGlobal={emotesGlobal}
          favs={favs}
          onPick={onPickEmote}
          toggleFav={toggleFav}
          onClose={() => setEmoteOpen(false)}
        />

        <MentionPopover
          open={!!mention && mentionList.length > 0}
          items={mentionList}
          mention={mention}
          input={input}
          setInput={setInput}
          setMention={setMention}
          inputRef={inputRef}
          bottomOffsetPx={pickerBottomOffset}
        />

        {isPopup && quickActions?.length ? (
          <QuickActionsBar actions={quickActions} disabled={!canSend || sending} onSend={(text) => void sendBody(text)} />
        ) : null}

        {/* row 2: composer */}
        <div className="llcComposerRow" style={{ display: "flex", gap: 10 }}>
          <textarea
            ref={inputRef}
            className="llcInput"
            disabled={!canSend || sending}
            value={input}
            rows={1}
            onChange={(e) => {
              const v = e.target.value;
              const caret = e.target.selectionStart ?? v.length;
              lastCaretRef.current = caret;
              setInput(v);

              const ctx = computeMentionCtx(v, caret);
              if (!ctx) return setMention(null);

              setMention((prev) => ({
                start: ctx.start,
                end: ctx.end,
                q: ctx.q,
                active: prev?.active != null ? prev.active : 0,
              }));
            }}
            onClick={(e) => {
              const el = e.currentTarget;
              const caret = el.selectionStart ?? input.length;
              lastCaretRef.current = caret;
              const ctx = computeMentionCtx(input, caret);
              setMention((prev) => {
                if (!ctx) return null;
                return { start: ctx.start, end: ctx.end, q: ctx.q, active: prev?.active ?? 0 };
              });
            }}
            onKeyUp={(e) => {
              const el = e.currentTarget;
              const caret = el.selectionStart ?? input.length;
              lastCaretRef.current = caret;
              const ctx = computeMentionCtx(input, caret);
              setMention((prev) => {
                if (!ctx) return null;
                return { start: ctx.start, end: ctx.end, q: ctx.q, active: prev?.active ?? 0 };
              });
            }}
            onFocus={() => {
              focusedRef.current = true;
            }}
            onBlur={() => {
              focusedRef.current = false;
            }}
            enterKeyHint="send"
            inputMode="text"
            onKeyDown={(e) => {
              // mention navigation
              if (mention && mentionList.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMention((m) => (m ? { ...m, active: Math.min((m.active ?? 0) + 1, mentionList.length - 1) } : m));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMention((m) => (m ? { ...m, active: Math.max((m.active ?? 0) - 1, 0) } : m));
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMention(null);
                  return;
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  const pick = mentionList[mention.active ?? 0] || mentionList[0];
                  if (pick) {
                    const before = input.slice(0, mention.start);
                    const after = input.slice(mention.end);
                    const inserted = `${before}@${pick.username} ${after}`;
                    setInput(inserted);
                    setMention(null);
                    window.setTimeout(() => {
                      const pos = (before + "@" + pick.username + " ").length;
                      inputRef.current?.focus();
                      inputRef.current?.setSelectionRange(pos, pos);
                    }, 0);
                  }
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const pick = mentionList[mention.active ?? 0] || mentionList[0];
                  if (pick) {
                    const before = input.slice(0, mention.start);
                    const after = input.slice(mention.end);
                    const inserted = `${before}@${pick.username} ${after}`;
                    setInput(inserted);
                    setMention(null);
                    window.setTimeout(() => {
                      const pos = (before + "@" + pick.username + " ").length;
                      inputRef.current?.focus();
                      inputRef.current?.setSelectionRange(pos, pos);
                    }, 0);
                  }
                  return;
                }
                if (e.key === "Enter" && e.shiftKey) return;
              }

              // send: Enter (no shift). Shift+Enter => newline
              if (e.key === "Enter") {
                if (e.shiftKey) return;
                e.preventDefault();
                send();
              }
            }}
            placeholder={
              !isAuthed
                ? "Connecte-toi pour écrire…"
                : isBanned
                ? "Tu es banni…"
                : isTimedOut
                ? `Timeout (${fmtRemaining(timeoutUntil)})…`
                : "Écrire un message…"
            }
            style={{
              opacity: !canSend ? 0.6 : 1,
              flex: 1,
              padding: "12px 12px",
              borderRadius: 14,
              outline: "none",
              border: "1px solid rgba(255,255,255,0.08)",
              background: "rgba(0,0,0,0.25)",
              color: "white",
              fontSize: 16, 
              resize: "none",
              minHeight: 44,
              maxHeight: 110,
              lineHeight: 1.25,
              overflow: "auto",
            }}
          />

          {/* emoji juste à côté d'Envoyer (économie de place, retour Lucas) */}
          <button
            type="button"
            className="llcEmojiBtn"
            onClick={(e) => {
              e.stopPropagation();
              onClickEmoji();
            }}
            style={{
              padding: "10px 12px",
              borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.10)",
              background: emoteOpen ? "rgba(124,77,255,0.22)" : "rgba(255,255,255,0.06)",
              color: "white",
              fontWeight: 950,
              cursor: "pointer",
              whiteSpace: "nowrap",
              fontSize: 17,
            }}
            title="Emojis & GIFs"
            aria-label="Emojis & GIFs"
          >
            😀
          </button>

          <button
            className="llcSendBtn"
            onClick={(e) => {
              e.stopPropagation();
              send();
            }}
            disabled={sending || !canSend}
            style={{
              padding: "12px 14px",
              borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(124,77,255,0.25)",
              color: "white",
              fontWeight: 800,
              cursor: sending || !canSend ? "not-allowed" : "pointer",
              opacity: sending || !canSend ? 0.6 : 1,
              whiteSpace: "nowrap",
            }}
          >
            Envoyer
          </button>
        </div>
      </div>

      {/* settings modal */}
      <ChatSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        token={token || null}
        onRequireLogin={onRequireLogin}
        settingsLoading={settingsLoading}
        setSettingsLoading={setSettingsLoading}
        chatSettings={chatSettings}
        setChatSettings={setChatSettings}
        emitSocket={emitSocket}
        slug={slug}
        setError={setError}
        onOpenPopup={openChatPopup}
      />

      {/* menu */}
      <UserMenu
        menu={menu}
        setMenu={setMenu}
        closeMenu={closeMenu}
        perms={perms}
        isAuthed={isAuthed}
        myId={myId}
        token={token || null}
        slug={slug}
        navigateToChannel={(s) => navigateToChannel(s)}
        emitSocket={emitSocket}
        doGiftSub={doGiftSub}
        doDelete={doDelete}
        doTimeout={doTimeout}
        doUnmute={doUnmute}
        doBan={doBan}
        doSetMod={doSetMod}
      />

      {/* Bot : rendu ICI uniquement quand le chat est autonome (popout).
          Sur la page streamer, le bot est un FloatingBot détaché au niveau
          page (accessible sur tous les onglets) → showBotFab=false. */}
      {showBotFab ? (
        <>
          <button
            type="button"
            className="llBotFab"
            onClick={(e) => {
              e.stopPropagation();
              if (botOpen) setBotOpen(false);
              else onClickBot();
            }}
            title="LunaBot"
            aria-label="Ouvrir le menu LunaBot"
          >
            🤖
          </button>

          <BotMenu
            open={botOpen}
            onClose={() => setBotOpen(false)}
            slug={slug}
            token={token || null}
            role={join?.role}
            canMod={!!join?.perms?.canMod}
            onRequireLogin={onRequireLogin}
            sendBang={(text) => {
              sockRef.current?.emit("chat:send", { slug, body: text, streamControl }, () => {});
            }}
            variant={botMenuVariant}
            dockWidth={isPopup ? (botMenuDockWidth ?? 420) : undefined}
          />
        </>
      ) : null}

      {/* Roue partagée plein écran + modale liste participants (streamer) */}
      <WheelOverlay overlay={actEngine.overlay} onClose={() => {}} />
      <ParticipantListModal engine={actEngine} />
    </div>
  );
}
