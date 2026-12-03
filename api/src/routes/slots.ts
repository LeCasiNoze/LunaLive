// api/src/routes/slots.ts
import express from "express";
import { pool } from "../db.js";
import { searchSlots } from "../calls/catalog.js";
import { requireAuth } from "../auth.js";
import { runSlotsUpdate } from "../calls/updater.js";

export const slotsRouter = express.Router();

// public search (suggestions)
slotsRouter.get("/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    const limit = Math.max(1, Math.min(20, Number(req.query.limit || 10)));
    if (!q) return res.json({ ok: true, items: [] });

    const slug = String(req.query.slug || "").trim();
    const streamer = slug
      ? (await pool.query(`SELECT id FROM streamers WHERE lower(slug)=lower($1) LIMIT 1`, [slug])).rows[0]
      : null;
    const items = await searchSlots(pool, q, limit, { excludeStreamerId: streamer ? Number(streamer.id) : null });
    res.json({ ok: true, items });
  } catch (e: any) {
    res.json({ ok: false, error: String(e?.message || "search_failed") });
  }
});

// Catalogue public pour caller (vue plein écran) : filtres provider, tri, pagination.
// Seuls les jeux vus chez Rainbet (source de vérité) ; sans les machines déjà dans la file de la chaîne.
slotsRouter.get("/catalog", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 80);
    const provider = String(req.query.provider || "").trim().slice(0, 80);
    const sort = ["az", "random", "provider"].includes(String(req.query.sort)) ? String(req.query.sort) : "new";
    const limit = Math.max(1, Math.min(60, Number(req.query.limit) || 36));
    const offset = Math.max(0, Math.min(20000, Number(req.query.offset) || 0));
    const seed = String(req.query.seed || "0").slice(0, 16);
    const slug = String(req.query.slug || "").trim();
    const streamer = slug
      ? (await pool.query(`SELECT id FROM streamers WHERE lower(slug)=lower($1) LIMIT 1`, [slug])).rows[0]
      : null;
    const order = sort === "az" ? "name_key ASC"
      : sort === "random" ? "md5(name_key || $6) ASC"
      : sort === "provider" ? "lower(provider_norm) ASC, name_key ASC"
      : "id DESC";
    const r = await pool.query(
      `SELECT name, provider_norm AS provider, image_url AS "imageUrl"
         FROM slots_catalog
        WHERE rainbet_seen_at IS NOT NULL
          AND ($1 = '' OR name_key LIKE '%' || $1 || '%')
          AND ($2 = '' OR lower(provider_norm) = lower($2))
          AND ($3::bigint IS NULL OR NOT EXISTS (SELECT 1 FROM calls_queue cq WHERE cq.streamer_id=$3 AND cq.slot_key=slots_catalog.name_key))
        ORDER BY ${order}
        LIMIT $4 OFFSET $5`,
      [q, provider, streamer ? Number(streamer.id) : null, limit + 1, offset, ...(sort === "random" ? [seed] : [])]
    );
    res.setHeader("Cache-Control", "public, max-age=30");
    res.json({ ok: true, items: r.rows.slice(0, limit), hasMore: r.rows.length > limit });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: String(e?.message || "catalog_failed") });
  }
});

slotsRouter.get("/providers", async (_req, res) => {
  try {
    const r = await pool.query(
      `SELECT provider_norm AS provider, COUNT(*)::int AS count FROM slots_catalog
        WHERE rainbet_seen_at IS NOT NULL AND provider_norm IS NOT NULL
        GROUP BY provider_norm ORDER BY COUNT(*) DESC, provider_norm`);
    res.setHeader("Cache-Control", "public, max-age=600");
    res.json({ ok: true, providers: r.rows });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: String(e?.message || "providers_failed") });
  }
});

// manual update (auth required + admin)
slotsRouter.post("/update", requireAuth, async (req: any, res) => {
  try {
    const u = req.user;
    if (!u) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (u.role !== "admin") return res.status(403).json({ ok: false, error: "forbidden" });

    console.log("[slots-updater] 🔄 Manual update triggered by admin:", u.username || u.id);
    const r = await runSlotsUpdate(pool);
    
    // Log résultat pour monitoring
    if (r.ok) {
      console.log(`[slots-updater] 📊 Manual update result: ${r.successProviders}/${r.totalProviders} providers successful, ${r.totalFetched} games fetched, ${r.totalInserted} new games inserted`);
      if (r.failedProviders > 0) {
        console.warn(`[slots-updater] ⚠️  Failed providers in manual update: ${r.providers.filter(p => !p.success).map(p => p.provider).join(', ')}`);
      }
    } else {
      console.error(`[slots-updater] ❌ Manual update failed: ${r.error}`);
    }
    
    res.json(r);
  } catch (e: any) {
    console.error("[slots-updater] 💥 Manual update crashed:", e?.message || e);
    console.error("[slots-updater] 💥 Stack:", e?.stack || 'no stack');
    res.json({ ok: false, error: String(e?.message || "update_failed") });
  }
});
