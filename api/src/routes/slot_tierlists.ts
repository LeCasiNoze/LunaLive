// api/src/routes/slot_tierlists.ts — createur de tier lists de slots (/tier-list).
import { randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { pool } from "../db.js";
import { requireAuth, tryGetAuthUser } from "../auth.js";
import { TIER_THEMES, themeByKey, type TierTheme } from "../tierlists/themes.js";
import { TIER_PROVIDERS } from "../tierlists/providers.js";

export const slotTierlistsRouter = Router();

type Item = { n: string; img?: string; sub?: string };
type Tier = { id: string; label: string; color: string; items: string[] };
type ListData = { tiers: Tier[]; pool: string[]; items: Record<string, Item> };

const MAX_TIERS = 12;
const MAX_ITEMS = 300;
const HEX = /^#[0-9a-f]{6}$/i;
const KEY = /^[a-z]:[A-Za-z0-9_.' &()+-]{1,80}$/;

const fail = (res: Response, code: number, error: string) => res.status(code).json({ ok: false, error });
// Express 4 ne rattrape pas les promesses rejetees : sans ce filet, une erreur SQL deviendrait une unhandledRejection.
const safe = (fn: (req: any, res: Response) => Promise<unknown>) => (req: Request, res: Response) =>
  fn(req, res).catch((e) => {
    console.error("[tierlists]", req.method, req.path, e?.message);
    if (!res.headersSent) fail(res, 500, "server_error");
  });
const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function httpsUrl(v: unknown): string | undefined {
  const s = String(v ?? "").trim();
  // Listes publiques : seulement les CDN du catalogue, pas d'image arbitraire.
  return /^https:\/\/(static\.raincdn\.com|usercontent\.cc|shuffle-com\.imgix\.net)\/[^\s"'<>]{1,400}$/.test(s) ? s : undefined;
}

function parseData(raw: any): ListData | null {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tiers)) return null;
  const items: Record<string, Item> = {};
  for (const [k, v] of Object.entries(raw.items || {})) {
    if (!KEY.test(k) || !v || typeof v !== "object") continue;
    const n = clean((v as any).n, 80);
    if (!n) continue;
    items[k] = { n, img: httpsUrl((v as any).img), sub: clean((v as any).sub, 60) || undefined };
  }
  if (Object.keys(items).length > MAX_ITEMS) return null;
  const used = new Set<string>();
  const take = (arr: unknown) =>
    (Array.isArray(arr) ? arr : []).map(String).filter((k) => items[k] && !used.has(k) && used.add(k));
  const tiers = raw.tiers.slice(0, MAX_TIERS).map((t: any, i: number) => ({
    id: clean(t?.id, 24) || `t${i}`,
    label: clean(t?.label, 24) || "?",
    color: HEX.test(String(t?.color)) ? String(t.color) : "#888888",
    items: take(t?.items),
  }));
  if (!tiers.length) return null;
  const poolKeys = take(raw.pool);
  for (const k of Object.keys(items)) if (!used.has(k)) poolKeys.push(k);
  return { tiers, pool: poolKeys, items };
}

function coverOf(d: ListData) {
  const out: { img?: string; n: string; c: string }[] = [];
  for (const t of d.tiers) for (const k of t.items) if (out.length < 8) out.push({ img: d.items[k].img, n: d.items[k].n, c: t.color });
  return out;
}
const rankedCount = (d: ListData) => d.tiers.reduce((a, t) => a + t.items.length, 0);

// ---------------------------------------------------------------- catalogue
const cache = new Map<string, { at: number; v: any }>();
async function cached<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v as T;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  return v;
}

const slotItem = (r: any) => ({ key: `s:${r.id}`, n: r.name, img: r.image_url || undefined, sub: r.provider || undefined });

async function themeSlots(t: TierTheme) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (lower(name)) id, name, provider, image_url
       FROM slots_catalog
      WHERE rainbet_seen_at IS NOT NULL
        AND name ILIKE ANY($1::text[])
        AND NOT (name ILIKE ANY($2::text[]))
        AND ($3::text[] IS NULL OR provider = ANY($3::text[]))
      ORDER BY lower(name), image_url IS NULL, id`,
    [t.patterns || [], t.exclude || [], t.providers || null],
  );
  return rows.map(slotItem).sort((a, b) => a.n.localeCompare(b.n, "fr"));
}

async function providerItems() {
  return cached("providers", 30 * 60_000, async () => {
    const { rows } = await pool.query(
      `SELECT provider, COUNT(DISTINCT lower(name))::int AS n FROM slots_catalog WHERE rainbet_seen_at IS NOT NULL GROUP BY provider`,
    );
    const counts = new Map(rows.map((r: any) => [r.provider, r.n]));
    return TIER_PROVIDERS.map(([name, logo]) => ({
      key: `p:${name.replace(/[^A-Za-z0-9_.' &()+-]/g, "").slice(0, 80)}`,
      n: name,
      img: logo,
      sub: counts.get(name) ? `${counts.get(name)} slots` : undefined,
    }));
  });
}

async function itemsForTheme(t: TierTheme) {
  if (t.kind === "providers") return providerItems();
  if (t.kind === "free") return [];
  return cached(`theme:${t.key}`, 15 * 60_000, () => themeSlots(t));
}

slotTierlistsRouter.get("/themes", safe(async (_req, res) => {
  try {
    const themes = await cached("themes", 15 * 60_000, async () => {
      const counts = await pool.query(`SELECT theme, COUNT(*)::int AS n FROM slot_tierlists WHERE is_public GROUP BY theme`);
      const lists = new Map(counts.rows.map((r: any) => [r.theme, r.n]));
      return Promise.all(
        TIER_THEMES.map(async (t) => {
          const items = await itemsForTheme(t);
          return {
            key: t.key, title: t.title, tagline: t.tagline, accent: t.accent, kind: t.kind,
            count: items.length, lists: lists.get(t.key) || 0,
            covers: items.filter((i) => i.img).slice(0, 8).map((i) => i.img),
          };
        }),
      );
    });
    res.json({ ok: true, themes });
  } catch (e: any) {
    console.error("[tierlists] themes", e?.message);
    fail(res, 500, "themes_failed");
  }
}));

slotTierlistsRouter.get("/themes/:key/items", safe(async (req, res) => {
  const t = themeByKey(String(req.params.key));
  if (!t) return fail(res, 404, "theme_not_found");
  try {
    res.json({ ok: true, theme: { key: t.key, title: t.title, accent: t.accent, kind: t.kind }, items: await itemsForTheme(t) });
  } catch (e: any) {
    console.error("[tierlists] theme items", e?.message);
    fail(res, 500, "items_failed");
  }
}));

slotTierlistsRouter.get("/catalog", safe(async (req, res) => {
  const q = clean(req.query.q, 60);
  const provider = clean(req.query.provider, 60) || null;
  const limit = Math.max(1, Math.min(60, Number(req.query.limit) || 36));
  if (q.length < 2 && !provider) return res.json({ ok: true, items: [] });
  try {
    const words = q.split(" ").filter(Boolean).map((w) => `%${w.replace(/[%_\\]/g, "")}%`);
    const { rows } = await pool.query(
      `SELECT * FROM (
         SELECT DISTINCT ON (lower(name)) id, name, provider, image_url
           FROM slots_catalog
          WHERE rainbet_seen_at IS NOT NULL
            AND name ILIKE ALL($1::text[])
            AND ($2::text IS NULL OR provider = $2)
          ORDER BY lower(name), image_url IS NULL, id) x
        ORDER BY (lower(name) LIKE lower($3) || '%') DESC, length(name), name
        LIMIT $4`,
      [words.length ? words : ["%"], provider, q, limit],
    );
    res.json({ ok: true, items: rows.map(slotItem) });
  } catch (e: any) {
    console.error("[tierlists] catalog", e?.message);
    fail(res, 500, "search_failed");
  }
}));

slotTierlistsRouter.get("/providers", safe(async (_req, res) => {
  try {
    res.json({ ok: true, items: await providerItems() });
  } catch (e: any) {
    fail(res, 500, "providers_failed");
  }
}));

// ---------------------------------------------------------------- listes
const LIST_COLS = `t.id, t.slug, t.title, t.description, t.theme, t.cover, t.item_count, t.is_public, t.likes, t.views,
  t.comments, t.created_at, t.updated_at, u.username AS author, t.user_id`;

const summary = (r: any) => ({
  slug: r.slug, title: r.title, description: r.description, theme: r.theme, cover: r.cover, itemCount: r.item_count,
  isPublic: r.is_public, likes: r.likes, views: r.views, comments: r.comments, author: r.author,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

slotTierlistsRouter.get("/lists", safe(async (req, res) => {
  const sort = String(req.query.sort || "likes");
  const order =
    sort === "recent" ? "t.created_at DESC"
    : sort === "views" ? "t.views DESC, t.created_at DESC"
    : sort === "trending" ? "(t.likes * 3 + t.views * 0.2 + t.comments * 2) / POWER(EXTRACT(EPOCH FROM NOW() - t.created_at) / 3600 + 2, 1.3) DESC"
    : "t.likes DESC, t.views DESC, t.created_at DESC";
  const theme = clean(req.query.theme, 40) || null;
  const q = clean(req.query.q, 60);
  const limit = Math.max(1, Math.min(48, Number(req.query.limit) || 24));
  const offset = Math.max(0, Math.min(5000, Number(req.query.offset) || 0));
  try {
    const { rows } = await pool.query(
      `SELECT ${LIST_COLS} FROM slot_tierlists t JOIN users u ON u.id = t.user_id
        WHERE t.is_public AND t.item_count > 0 AND ($1::text IS NULL OR t.theme = $1)
          AND ($2::text = '' OR t.title ILIKE '%' || $2 || '%' OR u.username ILIKE '%' || $2 || '%')
        ORDER BY ${order} LIMIT $3 OFFSET $4`,
      [theme, q.replace(/[%_\\]/g, ""), limit, offset],
    );
    res.json({ ok: true, items: rows.map(summary) });
  } catch (e: any) {
    console.error("[tierlists] lists", e?.message);
    fail(res, 500, "lists_failed");
  }
}));

slotTierlistsRouter.get("/stats", safe(async (_req, res) => {
  try {
    const s = await cached("stats", 60_000, async () => {
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS lists, COALESCE(SUM(likes),0)::int AS likes, COALESCE(SUM(views),0)::int AS views,
                COUNT(DISTINCT user_id)::int AS creators FROM slot_tierlists WHERE is_public AND item_count > 0`,
      );
      const slots = await pool.query(`SELECT COUNT(DISTINCT lower(name))::int AS n FROM slots_catalog WHERE rainbet_seen_at IS NOT NULL`);
      return { ...rows[0], slots: slots.rows[0].n, providers: TIER_PROVIDERS.length };
    });
    res.json({ ok: true, stats: s });
  } catch {
    fail(res, 500, "stats_failed");
  }
}));

slotTierlistsRouter.get("/me/lists", requireAuth, safe(async (req: any, res) => {
  const { rows } = await pool.query(
    `SELECT ${LIST_COLS} FROM slot_tierlists t JOIN users u ON u.id = t.user_id WHERE t.user_id = $1 ORDER BY t.updated_at DESC LIMIT 100`,
    [req.user.id],
  );
  res.json({ ok: true, items: rows.map(summary) });
}));

async function loadList(slug: string) {
  const { rows } = await pool.query(
    `SELECT ${LIST_COLS}, t.data, f.slug AS forked_slug, f.title AS forked_title
       FROM slot_tierlists t JOIN users u ON u.id = t.user_id
       LEFT JOIN slot_tierlists f ON f.id = t.forked_from
      WHERE t.slug = $1`,
    [slug],
  );
  return rows[0] || null;
}

slotTierlistsRouter.get("/lists/:slug", safe(async (req, res) => {
  try {
    const r = await loadList(String(req.params.slug));
    const me = tryGetAuthUser(req);
    if (!r || (!r.is_public && Number(r.user_id) !== me?.id && me?.role !== "admin")) return fail(res, 404, "not_found");
    const liked = me
      ? (await pool.query(`SELECT 1 FROM slot_tierlist_likes WHERE tierlist_id=$1 AND user_id=$2`, [r.id, me.id])).rowCount! > 0
      : false;
    res.json({
      ok: true,
      list: {
        ...summary(r), data: r.data, liked,
        isOwner: Number(r.user_id) === me?.id,
        canModerate: Number(r.user_id) === me?.id || me?.role === "admin",
        forkedFrom: r.forked_slug ? { slug: r.forked_slug, title: r.forked_title } : null,
      },
    });
  } catch (e: any) {
    console.error("[tierlists] get", e?.message);
    fail(res, 500, "get_failed");
  }
}));

function readBody(req: Request) {
  const data = parseData(req.body?.data);
  const title = clean(req.body?.title, 80);
  if (!data) return { error: "bad_data" } as const;
  if (!title) return { error: "title_required" } as const;
  const theme = themeByKey(clean(req.body?.theme, 40))?.key || "free";
  return {
    data, title, theme,
    description: clean(req.body?.description, 280),
    isPublic: req.body?.isPublic !== false,
  } as const;
}

const createHits = new Map<number, number[]>();
slotTierlistsRouter.post("/lists", requireAuth, safe(async (req: any, res) => {
  const b = readBody(req);
  if ("error" in b) return fail(res, 400, b.error!);
  const now = Date.now();
  const hits = (createHits.get(req.user.id) || []).filter((t) => now - t < 3600_000);
  if (hits.length >= 30) return fail(res, 429, "too_many");
  createHits.set(req.user.id, [...hits, now]);
  let forkedFrom: number | null = null;
  if (req.body?.forkedFrom) {
    const f = await pool.query(`SELECT id FROM slot_tierlists WHERE slug=$1 AND is_public`, [clean(req.body.forkedFrom, 20)]);
    forkedFrom = f.rows[0]?.id ?? null;
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const slug = randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8);
    try {
      await pool.query(
        `INSERT INTO slot_tierlists(slug, user_id, title, description, theme, data, cover, item_count, is_public, forked_from)
         VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10)`,
        [slug, req.user.id, b.title, b.description, b.theme, JSON.stringify(b.data), JSON.stringify(coverOf(b.data)), rankedCount(b.data), b.isPublic, forkedFrom],
      );
      cache.delete("themes");
      return res.json({ ok: true, slug });
    } catch (e: any) {
      if (e?.code !== "23505") {
        console.error("[tierlists] create", e?.message);
        return fail(res, 500, "create_failed");
      }
    }
  }
  fail(res, 500, "slug_collision");
}));

slotTierlistsRouter.put("/lists/:slug", requireAuth, safe(async (req: any, res) => {
  const b = readBody(req);
  if ("error" in b) return fail(res, 400, b.error!);
  const r = await pool.query(
    `UPDATE slot_tierlists SET title=$3, description=$4, theme=$5, data=$6::jsonb, cover=$7::jsonb, item_count=$8, is_public=$9, updated_at=NOW()
      WHERE slug=$1 AND user_id=$2 RETURNING slug`,
    [String(req.params.slug), req.user.id, b.title, b.description, b.theme, JSON.stringify(b.data), JSON.stringify(coverOf(b.data)), rankedCount(b.data), b.isPublic],
  );
  if (!r.rowCount) return fail(res, 404, "not_found");
  res.json({ ok: true, slug: r.rows[0].slug });
}));

slotTierlistsRouter.delete("/lists/:slug", requireAuth, safe(async (req: any, res) => {
  const r = await pool.query(`DELETE FROM slot_tierlists WHERE slug=$1 AND (user_id=$2 OR $3) RETURNING id`, [
    String(req.params.slug), req.user.id, req.user.role === "admin",
  ]);
  if (!r.rowCount) return fail(res, 404, "not_found");
  cache.delete("themes");
  res.json({ ok: true });
}));

slotTierlistsRouter.post("/lists/:slug/like", requireAuth, safe(async (req: any, res) => {
  const t = await pool.query(`SELECT id FROM slot_tierlists WHERE slug=$1 AND is_public`, [String(req.params.slug)]);
  const id = t.rows[0]?.id;
  if (!id) return fail(res, 404, "not_found");
  const del = await pool.query(`DELETE FROM slot_tierlist_likes WHERE tierlist_id=$1 AND user_id=$2`, [id, req.user.id]);
  if (!del.rowCount) await pool.query(`INSERT INTO slot_tierlist_likes(tierlist_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [id, req.user.id]);
  const u = await pool.query(
    `UPDATE slot_tierlists SET likes=(SELECT COUNT(*) FROM slot_tierlist_likes WHERE tierlist_id=$1) WHERE id=$1 RETURNING likes`,
    [id],
  );
  res.json({ ok: true, liked: !del.rowCount, likes: u.rows[0].likes });
}));

// Une vue par IP et par liste toutes les 6 h (memoire du process, suffisant pour un compteur).
const seen = new Map<string, number>();
slotTierlistsRouter.post("/lists/:slug/view", safe(async (req, res) => {
  const key = `${req.ip}|${req.params.slug}`;
  const now = Date.now();
  if ((seen.get(key) || 0) > now - 6 * 3600_000) return res.json({ ok: true, counted: false });
  seen.set(key, now);
  if (seen.size > 50_000) for (const [k, t] of seen) if (t < now - 6 * 3600_000) seen.delete(k);
  await pool.query(`UPDATE slot_tierlists SET views=views+1 WHERE slug=$1 AND is_public`, [String(req.params.slug)]);
  res.json({ ok: true, counted: true });
}));

slotTierlistsRouter.get("/lists/:slug/comments", safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id, c.body, c.created_at, c.user_id, u.username FROM slot_tierlist_comments c
       JOIN slot_tierlists t ON t.id = c.tierlist_id JOIN users u ON u.id = c.user_id
      WHERE t.slug = $1 AND t.is_public ORDER BY c.created_at DESC LIMIT 100`,
    [String(req.params.slug)],
  );
  const me = tryGetAuthUser(req);
  res.json({
    ok: true,
    items: rows.map((r: any) => ({
      id: Number(r.id), body: r.body, createdAt: r.created_at, author: r.username,
      canDelete: Number(r.user_id) === me?.id || me?.role === "admin",
    })),
  });
}));

const lastComment = new Map<number, number>();
slotTierlistsRouter.post("/lists/:slug/comments", requireAuth, safe(async (req: any, res) => {
  const body = String(req.body?.body ?? "").trim().slice(0, 500);
  if (body.length < 2) return fail(res, 400, "empty");
  if ((lastComment.get(req.user.id) || 0) > Date.now() - 8000) return fail(res, 429, "slow_down");
  const t = await pool.query(`SELECT id FROM slot_tierlists WHERE slug=$1 AND is_public`, [String(req.params.slug)]);
  const id = t.rows[0]?.id;
  if (!id) return fail(res, 404, "not_found");
  lastComment.set(req.user.id, Date.now());
  const ins = await pool.query(
    `INSERT INTO slot_tierlist_comments(tierlist_id, user_id, body) VALUES($1,$2,$3) RETURNING id, created_at`,
    [id, req.user.id, body],
  );
  await pool.query(`UPDATE slot_tierlists SET comments=comments+1 WHERE id=$1`, [id]);
  res.json({
    ok: true,
    comment: { id: Number(ins.rows[0].id), body, createdAt: ins.rows[0].created_at, author: req.user.username, canDelete: true },
  });
}));

slotTierlistsRouter.delete("/comments/:id", requireAuth, safe(async (req: any, res) => {
  const r = await pool.query(
    `DELETE FROM slot_tierlist_comments c USING slot_tierlists t
      WHERE c.id=$1 AND t.id=c.tierlist_id AND (c.user_id=$2 OR t.user_id=$2 OR $3) RETURNING c.tierlist_id`,
    [Number(req.params.id) || 0, req.user.id, req.user.role === "admin"],
  );
  if (!r.rowCount) return fail(res, 404, "not_found");
  await pool.query(`UPDATE slot_tierlists SET comments=GREATEST(comments-1,0) WHERE id=$1`, [r.rows[0].tierlist_id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- verdict de la commu
// Score d'un item dans une liste : 100 = premier du tier du haut, ~0 = dernier du tier du bas.
// La position gauche/droite departage a l'interieur d'un meme tier.
type Agg = { key: string; n: string; img?: string; sub?: string; total: number; votes: number; top: number };

async function aggregate(where: string, params: unknown[]) {
  const { rows } = await pool.query(`SELECT data FROM slot_tierlists t WHERE t.is_public AND t.item_count > 0 AND ${where}`, params);
  const map = new Map<string, Agg>();
  for (const r of rows) {
    const d = r.data as ListData;
    const T = d.tiers.length;
    d.tiers.forEach((tier, ti) => {
      tier.items.forEach((k, j) => {
        const it = d.items[k];
        if (!it) return;
        const score = (100 * (T - ti - j / Math.max(tier.items.length, 1))) / T;
        const a = map.get(k) || { key: k, n: it.n, img: it.img, sub: it.sub, total: 0, votes: 0, top: 0 };
        a.total += score;
        a.votes += 1;
        if (ti === 0) a.top += 1;
        map.set(k, a);
      });
    });
  }
  return [...map.values()]
    .map((a) => ({
      key: a.key, n: a.n, img: a.img, sub: a.sub, score: Math.round((a.total / a.votes) * 10) / 10, votes: a.votes, topTier: a.top,
      // Tri par moyenne bayesienne (2 votes fictifs a 50) : un seul vote a 100 ne passe pas devant un consensus.
      weight: (a.total + 2 * 50) / (a.votes + 2),
    }))
    .sort((x, y) => y.weight - x.weight || y.votes - x.votes)
    .map(({ weight: _w, ...r }) => r);
}

slotTierlistsRouter.get("/rankings", safe(async (req, res) => {
  const scope = clean(req.query.scope, 60) || "slots";
  try {
    const out = await cached(`rank:${scope}`, 2 * 60_000, async () => {
      if (scope === "providers") return { items: await aggregate(`t.theme = 'providers'`, []), byProvider: null };
      if (scope.startsWith("theme:")) return { items: await aggregate(`t.theme = $1`, [scope.slice(6)]), byProvider: null };
      const items = (await aggregate(`t.theme <> 'providers'`, [])).filter((i) => i.key.startsWith("s:"));
      const byProvider: Record<string, typeof items> = {};
      for (const i of items) if (i.sub && (byProvider[i.sub] ||= []).length < 5) byProvider[i.sub].push(i);
      return { items: items.slice(0, 100), byProvider };
    });
    res.json({ ok: true, scope, ...out });
  } catch (e: any) {
    console.error("[tierlists] rankings", e?.message);
    fail(res, 500, "rankings_failed");
  }
}));
