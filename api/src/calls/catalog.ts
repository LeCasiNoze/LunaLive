// api/src/calls/catalog.ts
import type { Pool } from "pg";
import { normText, keyText } from "./normalize.js";
import { normalizeProvider } from "./provider_aliases.js";

export type SlotRow = {
  name: string;
  provider: string | null;
  imageUrl?: string | null;
  rainbetSlug?: string | null;
};

export type InsertedSlotRow = {
  name: string;
  provider: string | null; // provider_norm canonique si dispo
  slotKey: string; // name_key
  imageUrl: string | null;
};

// Rainbet = source de vérité : dès que le catalogue Rainbet est peuplé, les
// recherches ne proposent que les jeux vus chez Rainbet. Avant le 1er crawl,
// tout le catalogue reste utilisable (sinon les !call échoueraient au déploiement).
const RAINBET_READY_MIN = 1000;
let rainbetReady: { value: boolean; at: number } | null = null;

async function rainbetOnly(pool: Pool): Promise<boolean> {
  if (rainbetReady && Date.now() - rainbetReady.at < 10 * 60_000) return rainbetReady.value;
  try {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM slots_catalog WHERE rainbet_seen_at IS NOT NULL LIMIT $1) x`,
      [RAINBET_READY_MIN]
    );
    rainbetReady = { value: Number(r.rows?.[0]?.n || 0) >= RAINBET_READY_MIN, at: Date.now() };
  } catch {
    rainbetReady = { value: false, at: Date.now() };
  }
  return rainbetReady.value;
}

export function invalidateRainbetReady() {
  rainbetReady = null;
}

export async function upsertSlots(
  pool: Pool,
  items: SlotRow[],
  opts: { rainbet?: boolean } = {}
): Promise<InsertedSlotRow[]> {
  if (!items.length) return [];

  // ✅ dédup par name_key pour éviter:
  // "ON CONFLICT DO UPDATE command cannot affect row a second time"
  const dedup = new Map<
    string,
    { name: string; providerRaw: string | null; providerNorm: string | null; imageUrl: string | null; rainbetSlug: string | null }
  >();

  for (const it of items) {
    const name = normText(it.name);
    if (!name) continue;

    const nameKey = keyText(name);
    if (!nameKey) continue;

    const providerRaw = it.provider ? normText(it.provider) : null;
    const providerNorm = providerRaw ? normalizeProvider(providerRaw) : null;

    const imageUrl = it.imageUrl ? String(it.imageUrl).trim() : null;

    // la dernière valeur gagne (ça permet de “mettre à jour” une image plus tard)
    dedup.set(nameKey, { name, providerRaw, providerNorm, imageUrl, rainbetSlug: it.rainbetSlug ?? null });
  }

  if (!dedup.size) return [];

  const values: any[] = [];
  const chunks: string[] = [];
  const seen = opts.rainbet ? "NOW()" : "NULL::timestamptz";
  let i = 1;

  for (const [nameKey, v] of dedup.entries()) {
    values.push(v.name, nameKey, v.providerRaw, v.providerNorm, v.imageUrl, v.rainbetSlug);
    chunks.push(`($${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, ${seen})`);
  }

  const { rows } = await pool.query(
    `
    WITH upserted AS (
      INSERT INTO slots_catalog (name, name_key, provider, provider_norm, image_url, rainbet_slug, rainbet_seen_at)
      VALUES ${chunks.join(",")}
      ON CONFLICT (name_key) DO UPDATE
        SET name = EXCLUDED.name,
            provider = EXCLUDED.provider,
            provider_norm = EXCLUDED.provider_norm,
            -- ✅ si EXCLUDED.image_url est non-null, on met à jour même si la row existait déjà
            image_url = COALESCE(EXCLUDED.image_url, slots_catalog.image_url),
            rainbet_slug = COALESCE(EXCLUDED.rainbet_slug, slots_catalog.rainbet_slug),
            rainbet_seen_at = COALESCE(EXCLUDED.rainbet_seen_at, slots_catalog.rainbet_seen_at),
            updated_at = NOW()
      RETURNING
        name,
        name_key AS "slotKey",
        provider_norm AS "providerNorm",
        image_url AS "imageUrl",
        (xmax = 0) AS "wasInserted"
    )
    SELECT name, "slotKey", "providerNorm", "imageUrl"
    FROM upserted
    WHERE "wasInserted" = TRUE
    `,
    values
  );

  return (rows || []).map((r: any) => ({
    name: String(r.name),
    slotKey: String(r.slotKey),
    provider: r.providerNorm ? String(r.providerNorm) : null,
    imageUrl: r.imageUrl ? String(r.imageUrl) : null,
  }));
}

function tokenize(s: string) {
  return keyText(s)
    .split(/[^a-z0-9']+/g)
    .map((x) => x.trim())
    .filter(Boolean);
}

function scoreCandidate(qKey: string, qToks: string[], nameKey: string) {
  if (!nameKey) return 0;

  if (nameKey === qKey) return 1000;
  if (nameKey.startsWith(qKey)) return 700;
  if (nameKey.includes(qKey)) return 520;

  const toks = tokenize(nameKey);
  let hit = 0;
  for (const t of qToks) {
    if (!t) continue;
    if (toks.includes(t)) hit += 2;
    else if (toks.some((x) => x.startsWith(t))) hit += 1;
  }

  const lenPenalty = Math.max(0, Math.min(20, Math.floor(Math.abs(nameKey.length - qKey.length) / 3)));
  return hit * 60 - lenPenalty;
}

export async function searchSlots(pool: Pool, qRaw: string, limit: number, opts: { excludeStreamerId?: number | null } = {}) {
  // machines déjà dans la file/le hunt de la chaîne : jamais proposées au call
  const exclude = opts.excludeStreamerId ?? null;
  const q = normText(qRaw);
  const qKey = keyText(q);
  if (!qKey) return [];

  const like = `%${qKey}%`;
  const onlyRainbet = await rainbetOnly(pool);
  const r = await pool.query(
    `
    SELECT
      name,
      name_key AS "nameKey",
      provider_norm AS "provider",
      image_url AS "imageUrl"
    FROM slots_catalog
    WHERE name_key ILIKE $1
      AND ($2::boolean = FALSE OR rainbet_seen_at IS NOT NULL)
      AND ($3::bigint IS NULL OR NOT EXISTS (SELECT 1 FROM calls_queue q WHERE q.streamer_id=$3 AND q.slot_key=slots_catalog.name_key))
    ORDER BY updated_at DESC
    LIMIT 80
    `,
    [like, onlyRainbet, exclude]
  );

  const qToks = tokenize(qKey);

  let scored = r.rows
    .map((row: any) => ({
      name: String(row.name),
      nameKey: String(row.nameKey),
      provider: row.provider ? String(row.provider) : null,
      imageUrl: row.imageUrl ? String(row.imageUrl) : null,
      s: scoreCandidate(qKey, qToks, String(row.nameKey)),
    }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit);

  // Fuzzy fallback via pg_trgm si rien trouvé ou score faible
  if (!scored.length || scored[0].s < 100) {
    try {
      const tr = await pool.query(
        `
        SELECT
          name,
          name_key AS "nameKey",
          provider_norm AS "provider",
          image_url AS "imageUrl",
          word_similarity($1, name_key) AS sim
        FROM slots_catalog
        WHERE word_similarity($1, name_key) > 0.15
          AND ($3::boolean = FALSE OR rainbet_seen_at IS NOT NULL)
          AND ($4::bigint IS NULL OR NOT EXISTS (SELECT 1 FROM calls_queue q WHERE q.streamer_id=$4 AND q.slot_key=slots_catalog.name_key))
        ORDER BY sim DESC
        LIMIT $2
        `,
        [qKey, limit, onlyRainbet, exclude]
      );
      if (tr.rows.length) {
        scored = tr.rows.map((row: any) => ({
          name: String(row.name),
          nameKey: String(row.nameKey),
          provider: row.provider ? String(row.provider) : null,
          imageUrl: row.imageUrl ? String(row.imageUrl) : null,
          s: Math.round(Number(row.sim) * 1000),
        }));
      }
    } catch {
      // pg_trgm not available, skip
    }
  }

  return scored.map((x) => ({ name: x.name, provider: x.provider, imageUrl: x.imageUrl }));
}

export async function resolveSlot(
  pool: Pool,
  input: string
): Promise<{ name: string; provider: string | null; imageUrl: string | null } | null> {
  const q = normText(input);
  const qKey = keyText(q);
  if (!qKey) return null;

  const exact = await pool.query(
    `SELECT name, provider_norm AS provider, image_url AS "imageUrl" FROM slots_catalog
     WHERE name_key=$1 AND ($2::boolean = FALSE OR rainbet_seen_at IS NOT NULL) LIMIT 1`,
    [qKey, await rainbetOnly(pool)]
  );
  if (exact.rows?.[0]) {
    return {
      name: String(exact.rows[0].name),
      provider: exact.rows[0].provider ? String(exact.rows[0].provider) : null,
      imageUrl: exact.rows[0].imageUrl ? String(exact.rows[0].imageUrl) : null,
    };
  }

  let cand = await searchSlots(pool, q, 10);

  // fallback: si rien trouvé, réessayer avec le token le plus long (gère les fautes/abréviations)
  if (!cand.length) {
    const toks = tokenize(qKey).filter(t => t.length > 2).sort((a, b) => b.length - a.length);
    if (toks[0]) cand = await searchSlots(pool, toks[0], 10);
  }

  if (!cand.length) return null;
  if (qKey.length < 3) return null;

  return { name: cand[0].name, provider: cand[0].provider, imageUrl: cand[0].imageUrl ?? null };
}
