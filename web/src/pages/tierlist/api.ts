// Client API du createur de tier lists (/api/tierlists).
import { loadToken } from "../../lib/storage";

export type TItem = { n: string; img?: string; sub?: string };
export type TTier = { id: string; label: string; color: string; items: string[] };
export type TData = { tiers: TTier[]; pool: string[]; items: Record<string, TItem> };
export type CatalogItem = TItem & { key: string };

export type ThemeInfo = {
  key: string; title: string; tagline: string; accent: string;
  kind: "slots" | "providers" | "free"; count: number; lists: number; covers: string[];
};
export type ListSummary = {
  slug: string; title: string; description: string; theme: string;
  cover: { img?: string; n: string; c: string }[]; itemCount: number; isPublic: boolean;
  likes: number; views: number; comments: number; author: string; createdAt: string; updatedAt: string;
};
export type ListFull = ListSummary & {
  data: TData; liked: boolean; isOwner: boolean; canModerate: boolean;
  forkedFrom: { slug: string; title: string } | null;
};
export type Comment = { id: number; body: string; createdAt: string; author: string; canDelete: boolean };
export type RankItem = CatalogItem & { score: number; votes: number; topTier: number };
export type Stats = { lists: number; likes: number; views: number; creators: number; slots: number; providers: number };

const base = () => String((import.meta as any).env?.VITE_API_BASE || "https://lunalive-api.onrender.com").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  constructor(status: number, code: string) { super(code); this.status = status; }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = loadToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init?.body) headers["Content-Type"] = "application/json";
  const r = await fetch(`${base()}/api/tierlists${path}`, { ...init, headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j?.ok === false) throw new ApiError(r.status, j?.error || `HTTP_${r.status}`);
  return j as T;
}

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const tlApi = {
  themes: () => call<{ themes: ThemeInfo[] }>("/themes").then((r) => r.themes),
  themeItems: (key: string) => call<{ theme: Pick<ThemeInfo, "key" | "title" | "accent" | "kind">; items: CatalogItem[] }>(`/themes/${encodeURIComponent(key)}/items`),
  catalog: (q: string, provider?: string) => call<{ items: CatalogItem[] }>(`/catalog${qs({ q, provider })}`).then((r) => r.items),
  providers: () => call<{ items: CatalogItem[] }>("/providers").then((r) => r.items),
  stats: () => call<{ stats: Stats }>("/stats").then((r) => r.stats),
  lists: (o: { sort?: string; theme?: string; q?: string; limit?: number; offset?: number }) =>
    call<{ items: ListSummary[] }>(`/lists${qs(o)}`).then((r) => r.items),
  mine: () => call<{ items: ListSummary[] }>("/me/lists").then((r) => r.items),
  get: (slug: string) => call<{ list: ListFull }>(`/lists/${encodeURIComponent(slug)}`).then((r) => r.list),
  create: (body: object) => call<{ slug: string }>("/lists", { method: "POST", body: JSON.stringify(body) }).then((r) => r.slug),
  update: (slug: string, body: object) => call<{ slug: string }>(`/lists/${encodeURIComponent(slug)}`, { method: "PUT", body: JSON.stringify(body) }),
  remove: (slug: string) => call(`/lists/${encodeURIComponent(slug)}`, { method: "DELETE" }),
  like: (slug: string) => call<{ liked: boolean; likes: number }>(`/lists/${encodeURIComponent(slug)}/like`, { method: "POST" }),
  view: (slug: string) => call(`/lists/${encodeURIComponent(slug)}/view`, { method: "POST" }).catch(() => null),
  comments: (slug: string) => call<{ items: Comment[] }>(`/lists/${encodeURIComponent(slug)}/comments`).then((r) => r.items),
  comment: (slug: string, body: string) =>
    call<{ comment: Comment }>(`/lists/${encodeURIComponent(slug)}/comments`, { method: "POST", body: JSON.stringify({ body }) }).then((r) => r.comment),
  deleteComment: (id: number) => call(`/comments/${id}`, { method: "DELETE" }),
  rankings: (scope: string) =>
    call<{ items: RankItem[]; byProvider: Record<string, RankItem[]> | null }>(`/rankings${qs({ scope })}`),
};

export const DEFAULT_TIERS: Omit<TTier, "items">[] = [
  { id: "s", label: "S", color: "#ff3d6e" },
  { id: "a", label: "A", color: "#ff8a3d" },
  { id: "b", label: "B", color: "#ffd23f" },
  { id: "c", label: "C", color: "#3ddc97" },
  { id: "d", label: "D", color: "#3da5ff" },
  { id: "f", label: "F", color: "#9b5cff" },
];

export const TIER_SWATCHES = [
  "#ff3d6e", "#ff8a3d", "#ffd23f", "#c6f432", "#3ddc97", "#2ee6d6",
  "#3da5ff", "#6b7bff", "#9b5cff", "#e056fd", "#ff6fb5", "#8a8fa3",
];

export const ERR_FR: Record<string, string> = {
  unauthorized: "Connecte-toi pour continuer.",
  title_required: "Donne un titre à ta tier list.",
  bad_data: "La tier list est invalide.",
  too_many: "Trop de créations d'un coup, réessaie dans un moment.",
  slow_down: "Doucement : attends quelques secondes entre deux commentaires.",
  not_found: "Cette tier list n'existe pas (ou plus).",
};
export const errText = (e: unknown) => ERR_FR[(e as Error)?.message] || "Une erreur est survenue, réessaie.";

// Les images Rainbet se redimensionnent via le segment /cdn/max-w-N/.
export const sized = (url: string | undefined, w: number) =>
  url ? url.replace(/\/cdn\/max-w-\d+\//, `/cdn/max-w-${w}/`) : url;
