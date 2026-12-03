import {viewerCallPosition} from './generated-order.js';
// api/src/calls/queue.ts
import {accountBenefits} from '../automod-shop/account-benefits.js';
import type { Pool } from "pg";
import { keyText, normText } from "./normalize.js";
import { normalizeProvider } from "./provider_aliases.js";
import { callProviderAdmission } from "./automod_provider_policy.js";
import { huntSlotReserved } from './automod_hunt_reservations.js';
import { excludedSlotName } from './excluded-slot.js';
import {challengeSchema,challengeCallAllowedInTransaction} from '../automod-shop/provider-challenge.js';

export type CallItem = {
  id: string;
  slotName: string;
  provider: string | null;
  userId: number;
  username: string;
  pos: number;
  createdAt: string;

  // Hunt fields (shared source of truth)
  bet: number | null;
  pay: number | null;
  bounty: boolean | null;
};

export type CallsSettings = {
  enabled: boolean;
  showCmdInChat: boolean;
  showAcceptPublic: boolean;
  allowListec: boolean;
  listecMax: number;
  perUserLimit: number;

  // 🔥 NEW: sync calls_queue -> hunt (only when hunt has start)
  syncHunt: boolean;
};

const TZ = "Europe/Paris";

// règle “0 infini / >10 infini”
export function effectiveLimit(n: number): number {
  const x = Number(n);
  if (!Number.isFinite(x)) return 2;
  if (x <= 0) return 0;
  if (x > 10) return 0;
  return Math.floor(x);
}

async function ensureCallsSchema(pool: Pool) {
  // ✅ calls_settings.sync_hunt
  await pool.query(`
    DO $$
    BEGIN
      IF to_regclass('public.calls_settings') IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema='public' AND table_name='calls_settings' AND column_name='sync_hunt'
        ) THEN
          ALTER TABLE calls_settings ADD COLUMN sync_hunt BOOLEAN NOT NULL DEFAULT FALSE;
        END IF;
      END IF;
    END $$;
  `);

  // ✅ calls_queue bet/pay/bounty/is_bonus
  await pool.query(`
    DO $$
    BEGIN
      IF to_regclass('public.calls_queue') IS NOT NULL THEN

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='calls_queue' AND column_name='is_bonus'
        ) THEN
          ALTER TABLE calls_queue ADD COLUMN is_bonus BOOLEAN NOT NULL DEFAULT FALSE;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='calls_queue' AND column_name='bet'
        ) THEN
          ALTER TABLE calls_queue ADD COLUMN bet NUMERIC NULL;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='calls_queue' AND column_name='pay'
        ) THEN
          ALTER TABLE calls_queue ADD COLUMN pay NUMERIC NULL;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='calls_queue' AND column_name='bounty'
        ) THEN
          ALTER TABLE calls_queue ADD COLUMN bounty BOOLEAN NULL;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='calls_queue' AND column_name='rumble_user_id'
        ) THEN
          ALTER TABLE calls_queue ADD COLUMN rumble_user_id TEXT NULL;
        END IF;
      END IF;
    END $$;
  `);

  await pool.query('ALTER TABLE calls_queue ADD COLUMN IF NOT EXISTS external_actor_key TEXT NULL');

  // ✅ NEW: calls_actions pour quêtes welcome (idempotent)
  // - on garde ce schéma très simple et compatible
  await pool.query(`
    CREATE TABLE IF NOT EXISTS calls_actions (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL,
      streamer_id BIGINT NULL,
      action TEXT NOT NULL DEFAULT 'call_add',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS calls_actions_user_id_idx ON calls_actions(user_id);
    CREATE INDEX IF NOT EXISTS calls_actions_streamer_id_idx ON calls_actions(streamer_id);
    CREATE INDEX IF NOT EXISTS calls_actions_created_at_idx ON calls_actions(created_at);
  `);
}

export async function getCallsSettings(pool: Pool, streamerId: number): Promise<CallsSettings> {
  await ensureCallsSchema(pool);

  const r = await pool.query(
    `SELECT enabled, show_cmd_in_chat, show_accept_public, allow_listec, listec_max, per_user_limit, sync_hunt
     FROM calls_settings
     WHERE streamer_id=$1
     LIMIT 1`,
    [streamerId]
  );

  const row = r.rows?.[0];
  if (!row) {
    // auto-create default row (idempotent)
    await pool.query(
      `INSERT INTO calls_settings (streamer_id) VALUES ($1)
       ON CONFLICT (streamer_id) DO NOTHING`,
      [streamerId]
    );

    return {
      enabled: true,
      showCmdInChat: false,
      showAcceptPublic: true,
      allowListec: true,
      listecMax: 10,
      perUserLimit: 2,
      syncHunt: false,
    };
  }

  return {
    enabled: !!row.enabled,
    showCmdInChat: !!row.show_cmd_in_chat,
    showAcceptPublic: !!row.show_accept_public,
    allowListec: !!row.allow_listec,
    listecMax: Math.max(1, Math.min(50, Number(row.listec_max ?? 10))),
    perUserLimit: effectiveLimit(Number(row.per_user_limit ?? 2)),
    syncHunt: !!row.sync_hunt,
  };
}

/**
 * Nouveau système bans:
 *  - table calls_bans(streamer_id, kind, ban_key)
 *  - kind in ('user','slot','provider')
 *
 * IMPORTANT:
 * - ban user = ban_key = lower(username) (fallback: userId string)
 * - ban provider = ban_key = provider_norm (lower)
 * - ban slot = ban_key = slotKey (name_key)
 */
export async function isUserBannedFromCalls(
  pool: Pool,
  streamerId: number,
  userId: number,
  username?: string | null
): Promise<boolean> {
  const u = String(username || "").trim().toLowerCase();
  const idKey = String(userId || "").trim();

  if (u) {
    const r = await pool.query(
      `SELECT 1
       FROM calls_bans
       WHERE streamer_id=$1 AND kind='user' AND (ban_key=$2 OR ban_key=$3)
       LIMIT 1`,
      [streamerId, u, idKey]
    );
    return !!r.rows?.[0];
  }

  const r = await pool.query(
    `SELECT 1
     FROM calls_bans
     WHERE streamer_id=$1 AND kind='user' AND ban_key=$2
     LIMIT 1`,
    [streamerId, idKey]
  );
  return !!r.rows?.[0];
}

export async function isSlotBanned(pool: Pool, streamerId: number, slotKey: string): Promise<boolean> {
  const k = String(slotKey || "").trim();
  if (!k) return false;
  if (excludedSlotName(k)) {
    const owner = await pool.query("SELECT 1 FROM streamers WHERE id=$1 AND lower(slug)='lecasinoze'", [streamerId]);
    if (owner.rows.length) return true;
  }

  const r = await pool.query(
    `SELECT 1
     FROM calls_bans
     WHERE streamer_id=$1 AND kind='slot' AND ban_key=$2
     LIMIT 1`,
    [streamerId, k]
  );
  return !!r.rows?.[0];
}

export async function isProviderBanned(pool: Pool, streamerId: number, provider: string): Promise<boolean> {
  const raw = String(provider || "").trim();
  if (!raw) return false;

  const prov = normalizeProvider(raw);
  const k = String(prov || raw).trim().toLowerCase();
  if (!k) return false;

  const r = await pool.query(
    `SELECT 1
     FROM calls_bans
     WHERE streamer_id=$1 AND kind='provider' AND ban_key=$2
     LIMIT 1`,
    [streamerId, k]
  );
  return !!r.rows?.[0];
}

export async function countUserCalls(pool: Pool, streamerId: number, userId: number): Promise<number> {
  await ensureCallsSchema(pool);

  const r = await pool.query(
    `
    SELECT COUNT(*)::int AS n
    FROM calls_queue
    WHERE streamer_id=$1
      AND user_id=$2
      AND COALESCE(is_bonus,FALSE)=FALSE
      AND (bet IS NULL OR bet <= 0)
    `,
    [streamerId, userId]
  );

  return Number(r.rows?.[0]?.n ?? 0);
}

export async function countUserCallsByExternalKey(pool: Pool, streamerId: number, actorKey: string): Promise<number> {
  const result = await pool.query(`SELECT COUNT(*) AS n FROM calls_queue
    WHERE streamer_id=$1 AND user_id=0
      AND (external_actor_key=$2 OR (external_actor_key IS NULL AND username=$2))
      AND COALESCE(is_bonus,FALSE)=FALSE AND (bet IS NULL OR bet<=0)`, [streamerId, actorKey]);
  return Number(result.rows[0]?.n || 0);
}

export async function countUserCallsByUsername(pool: Pool, streamerId: number, username: string): Promise<number> {
  await ensureCallsSchema(pool);

  const r = await pool.query(
    `
    SELECT COUNT(*)::int AS n
    FROM calls_queue
    WHERE streamer_id=$1
      AND LOWER(username)=LOWER($2)
      AND COALESCE(is_bonus,FALSE)=FALSE
      AND (bet IS NULL OR bet <= 0)
    `,
    [streamerId, username]
  );

  return Number(r.rows?.[0]?.n ?? 0);
}

async function ensureProviderPolicyRow(pool: Pool, streamerId: number) {
  await pool.query(
    `
    INSERT INTO calls_provider_policy (streamer_id, mode)
    VALUES ($1, 'allow_all')
    ON CONFLICT (streamer_id) DO NOTHING
    `,
    [streamerId]
  );
}

export async function isProviderAllowedByPolicy(pool: Pool, streamerId: number, providerNormLower: string | null): Promise<boolean> {
  // si pas de provider => on laisse passer (tu peux rendre strict si tu veux)
  if (!providerNormLower) return true;

  await ensureProviderPolicyRow(pool, streamerId);

  const pr = await pool.query(`SELECT mode FROM calls_provider_policy WHERE streamer_id=$1 LIMIT 1`, [streamerId]);
  const mode = String(pr.rows?.[0]?.mode || "allow_all");

  if (mode !== "allow_only") return true;

  const ar = await pool.query(
    `SELECT 1
     FROM calls_allowed_providers
     WHERE streamer_id=$1 AND provider_norm=$2
     LIMIT 1`,
    [streamerId, providerNormLower]
  );
  return !!ar.rows?.[0];
}

export async function addCall(
  pool: Pool,
  streamerId: number,
  userId: number,
  username: string,
  slotNameRaw: string,
  provider: string | null,
  opts?: { bypassLimit?: boolean; perUserLimit?: number; insertAfterCurrent?: boolean; automodRequestId?: string; rumbleUserId?: string | null; externalActorKey?: string }
): Promise<{ ok: true; item: CallItem; position: number } | { ok: false; error: string }> {
  await ensureCallsSchema(pool);
  await challengeSchema(pool);

  if (opts?.externalActorKey && (userId !== 0 || !/^(kick|twitch):[0-9]{1,20}$/.test(opts.externalActorKey))) return {ok:false,error:'invalid_external_call_identity'};

  if (opts?.automodRequestId) {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(opts.automodRequestId) || userId !== 0 || username !== "Automod") return { ok: false, error: "invalid_automod_request" };
  }

  const slotName = normText(slotNameRaw);
  if (!slotName) return { ok: false, error: "bad_slot" };

  const slotKey = keyText(slotName);

  // provider -> provider_norm (stocké en lower)
  const providerRaw = provider ? normText(provider) : null;
  const providerNorm = providerRaw ? normalizeProvider(providerRaw) : null;
  const providerLower = providerNorm
    ? String(providerNorm).trim().toLowerCase()
    : providerRaw
      ? providerRaw.toLowerCase()
      : null;

  const settings = await getCallsSettings(pool, streamerId);
  if (!settings.enabled) return { ok: false, error: "calls_disabled" };
  const providerAdmission = await callProviderAdmission(pool, streamerId, providerRaw, Boolean(opts?.automodRequestId));
  if (!providerAdmission.allowed) return { ok: false, error: "automod_provider_not_allowed" };

  // bans / policy / limits
  if (await isUserBannedFromCalls(pool, streamerId, userId, username) || (opts?.externalActorKey && await isUserBannedFromCalls(pool, streamerId, 0, opts.externalActorKey))) return { ok: false, error: "user_banned" };
  if (await isSlotBanned(pool, streamerId, slotKey)) return { ok: false, error: "slot_banned" };
  if (providerLower && (await isProviderBanned(pool, streamerId, providerLower))) return { ok: false, error: "provider_banned" };
  // Session admission is exclusive: the personal policy must not veto an
  // Automod family already accepted by the dashboard (including generated calls).
  // Explicit slot/provider bans above remain common to both modes.
  if (!providerAdmission.automod && !(await isProviderAllowedByPolicy(pool, streamerId, providerLower))) return { ok: false, error: "provider_not_allowed" };

  if (!opts?.bypassLimit) {
    const lim = typeof opts?.perUserLimit === "number" ? effectiveLimit(opts!.perUserLimit) : settings.perUserLimit;
    if (lim > 0) {
      const n = await countUserCalls(pool, streamerId, userId);
      if (n >= lim) return { ok: false, error: "limit_reached" };
    }
  }

  // IMPORTANT: multi-queries cohérentes => on prend un client + transaction
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // lock par streamer pour pos + dédup
    await client.query(`SELECT pg_advisory_xact_lock($1)`, [Number(streamerId)]);

    const family=providerLower?.includes('hacksaw')?'hacksaw':providerLower?.includes('pragmatic')?'pragmatic':providerLower;
    if(!opts?.automodRequestId){
      const denied=await challengeCallAllowedInTransaction(client,streamerId,opts?.rumbleUserId??null,family);
      if(denied){await client.query('COMMIT');return {ok:false,error:denied};}
    }

    if(await huntSlotReserved(client,streamerId,slotName)){
      await client.query('COMMIT');
      return {ok:false,error:'automod_bonus_pending'};
    }

    if (opts?.automodRequestId) {
      const previous = await client.query(`SELECT r.item, q.id AS pending_id
        FROM calls_automod_requests r LEFT JOIN calls_queue q ON q.id=r.call_id AND q.streamer_id=r.streamer_id
        WHERE r.streamer_id=$1 AND r.request_id=$2`, [streamerId, opts.automodRequestId]);
      if (previous.rows.length) {
        await client.query("COMMIT");
        const row = previous.rows[0];
        if (!row.pending_id) return { ok: false, error: "automod_call_finished" };
        return { ok: true, item: row.item as CallItem, position: Number(row.item.pos) };
      }
      // Same lock as viewer addCall: a viewer who got here first keeps priority.
      // Match the worker's playable queue. Banked/scored bonus rows stay intact,
      // but cannot block replenishment of an otherwise empty Automod queue.
      const challenge=(await client.query(`SELECT 1 FROM automod_provider_challenges e JOIN automod_control a ON a.streamer_id=e.streamer_id
        WHERE e.streamer_id=$1 AND e.status IN ('preparing','playing') AND a.desired_enabled=TRUE AND
        (a.dashboard_settings->>'mode'='provider-challenge' OR a.runtime_status->>'mode'='provider-challenge')`,[streamerId])).rowCount;
      const existing = await client.query(`SELECT id FROM calls_queue WHERE streamer_id=$1
        AND COALESCE(is_bonus,FALSE)=FALSE AND (bet IS NULL OR bet<=0) AND ($2::boolean=FALSE OR
        CASE WHEN provider LIKE '%hacksaw%' THEN 'hacksaw' WHEN provider LIKE '%pragmatic%' THEN 'pragmatic' ELSE provider END=$3) LIMIT 1`, [streamerId,Boolean(challenge),family]);
      if (existing.rows.length) {
        await client.query("COMMIT");
        return { ok: false, error: "queue_not_empty" };
      }
      const banked = await client.query(`SELECT id FROM calls_queue WHERE streamer_id=$1 AND slot_key=$2
        AND COALESCE(is_bonus,FALSE)=TRUE LIMIT 1`,[streamerId,slotKey]);
      if(banked.rows.length){await client.query('COMMIT');return {ok:false,error:'automod_bonus_pending'};}
    }

    if(opts?.rumbleUserId&&!opts.automodRequestId){
      const isChannel=(await client.query("SELECT 1 FROM streamers WHERE id=$1 AND lower(slug)='lecasinoze'",[streamerId])).rowCount;
      if(isChannel){
       const limit=(await accountBenefits(client,streamerId,opts.rumbleUserId)).maxPendingCalls;
       const count=Number((await client.query('SELECT COUNT(*) AS n FROM calls_queue WHERE streamer_id=$1 AND rumble_user_id=$2 AND COALESCE(is_bonus,FALSE)=FALSE AND (bet IS NULL OR bet<=0)',[streamerId,opts.rumbleUserId])).rows[0].n);
       if(count>=limit){await client.query('COMMIT');return {ok:false,error:'limit_reached'};}
      }
    }
    // position par défaut = append
    let nextPos = 0;

    const maxPosRes = await client.query(
      `SELECT COALESCE(MAX(pos),0)::bigint AS m FROM calls_queue WHERE streamer_id=$1`,
      [streamerId]
    );
    const maxPos = Number(maxPosRes.rows?.[0]?.m ?? 0);

    if (opts?.insertAfterCurrent) {
      // ✅ pcall = toujours après le 1er item affiché (ORDER BY pos ASC)
      const firstRes = await client.query(
        `SELECT pos::bigint AS p
         FROM calls_queue
         WHERE streamer_id=$1
         ORDER BY pos ASC
         LIMIT 1`,
        [streamerId]
      );

      if (!firstRes.rows?.length) {
        // queue vide => on met en 1
        nextPos = 1;
      } else {
        const firstPos = Number(firstRes.rows[0].p || 1);

        // ✅ insert juste après le premier
        nextPos = firstPos + 1;

        // décale tous les éléments à partir de nextPos
        await client.query(
          `UPDATE calls_queue
           SET pos = pos + 1
           WHERE streamer_id=$1 AND pos >= $2`,
          [streamerId, nextPos]
        );
      }
    } else {
      nextPos = opts?.automodRequestId ? maxPos + 1 : await viewerCallPosition(client,streamerId);
    }

    const ins = await client.query(
      `
      INSERT INTO calls_queue (streamer_id, slot_name, slot_key, provider, user_id, username, pos, bet, pay, bounty, is_bonus, rumble_user_id, external_actor_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,NULL,NULL,FALSE,$8,$9)
      RETURNING id, created_at AS "createdAt"
      `,
      [streamerId, slotName, slotKey, providerLower, userId, username, nextPos, opts?.rumbleUserId || null, opts?.externalActorKey || null]
    );

    // ✅ NEW: log pour les quêtes welcome (compte un call ajouté, peu importe la source)
    if (!opts?.automodRequestId) await client.query(
      `INSERT INTO calls_actions(user_id, streamer_id, action)
       VALUES ($1,$2,'call_add')`,
      [userId, streamerId]
    );

    const row = ins.rows?.[0];
    const id = String(row.id);
    const item: CallItem = {
        id,
        slotName,
        provider: providerLower ?? null,
        userId,
        username,
        pos: nextPos,
        createdAt: new Date(row.createdAt).toISOString(),
        bet: null,
        pay: null,
        bounty: null,
    };
    if (opts?.automodRequestId) await client.query(`INSERT INTO calls_automod_requests(streamer_id,request_id,call_id,item)
      VALUES($1,$2,$3,$4::jsonb)`, [streamerId, opts.automodRequestId, id, JSON.stringify(item)]);
    await client.query("COMMIT");
    return { ok: true, position: nextPos, item };
  } catch (e: any) {
    try {
      await client.query("ROLLBACK");
    } catch {}

    const msg = String(e?.message || "");
    if (msg.includes("calls_queue_unique_slot")) return { ok: false, error: "already_in_queue" };

    return { ok: false, error: "insert_failed" };
  } finally {
    client.release();
  }
}

export async function listCalls(pool: Pool, streamerId: number, limit: number, offset: number): Promise<CallItem[]> {
  await ensureCallsSchema(pool);

  const lim = Math.max(1, Math.min(200, Math.floor(Number(limit || 50))));
  const off = Math.max(0, Math.floor(Number(offset || 0)));

  const r = await pool.query(
    `
    SELECT
      id::text AS id,
      slot_name AS "slotName",
      provider AS "provider",
      user_id::int AS "userId",
      username AS "username",
      pos::int AS "pos",
      created_at AS "createdAt",
      bet AS "bet",
      pay AS "pay",
      bounty AS "bounty"
    FROM calls_queue
    WHERE streamer_id=$1
    ORDER BY pos ASC
    LIMIT $2 OFFSET $3
    `,
    [streamerId, lim, off]
  );

  return (r.rows || []).map((x: any) => ({
    id: String(x.id),
    slotName: String(x.slotName),
    provider: x.provider ? String(x.provider) : null,
    userId: Number(x.userId),
    username: String(x.username),
    pos: Number(x.pos),
    createdAt: new Date(x.createdAt).toISOString(),
    bet: x.bet == null ? null : Number(x.bet),
    pay: x.pay == null ? null : Number(x.pay),
    bounty: typeof x.bounty === "boolean" ? x.bounty : (x.bounty ?? null),
  }));
}

export async function resetCalls(pool: Pool, streamerId: number): Promise<void> {
  await pool.query(`DELETE FROM calls_queue WHERE streamer_id=$1`, [streamerId]);
}

export async function deleteCallById(pool: Pool, streamerId: number, id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM calls_queue WHERE streamer_id=$1 AND id=$2 RETURNING id`, [streamerId, id]);
  return !!r.rows?.[0];
}

export async function removeLatestRumbleCall(
  pool: Pool,
  streamerId: number,
  rumbleUserId: string,
  rumbleUsername: string,
): Promise<{ slotName: string; pos: number } | null> {
  const userId = String(rumbleUserId || "").trim();
  const username = String(rumbleUsername || "").trim().slice(0, 80);
  if (!userId || !username) return null;
  await ensureCallsSchema(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock($1)`, [Number(streamerId)]);
    const latest = await client.query(
      `SELECT id, slot_name AS "slotName", pos::int AS pos
         FROM calls_queue
        WHERE streamer_id=$1
          AND (rumble_user_id=$2 OR (rumble_user_id IS NULL AND user_id=0 AND lower(username)=lower($3)))
          AND (bet IS NULL OR bet<=0) AND pay IS NULL AND COALESCE(is_bonus,FALSE)=FALSE
        ORDER BY created_at DESC, id DESC
        LIMIT 1 FOR UPDATE`,
      [streamerId, userId, username],
    );
    const row = latest.rows?.[0];
    if (!row) {
      await client.query("COMMIT");
      return null;
    }
    const removed = await client.query(
      `DELETE FROM calls_queue
        WHERE id=$1 AND streamer_id=$2
          AND (rumble_user_id=$3 OR (rumble_user_id IS NULL AND user_id=0 AND lower(username)=lower($4)))
          AND bet IS NULL AND pay IS NULL AND COALESCE(is_bonus,FALSE)=FALSE
        RETURNING id`,
      [row.id, streamerId, userId, username],
    );
    await client.query("COMMIT");
    return removed.rows?.[0] ? { slotName: String(row.slotName), pos: Number(row.pos) } : null;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function setCallBet(pool: Pool, streamerId: number, id: string, bet: number): Promise<boolean> {
  await ensureCallsSchema(pool);
  const b = Number(bet);
  if (!(b >= 0)) return false;
  const r = await pool.query(`UPDATE calls_queue SET bet=$3 WHERE streamer_id=$1 AND id=$2 RETURNING id`, [
    streamerId,
    id,
    b,
  ]);
  return !!r.rows?.[0];
}

export async function setCallPay(pool: Pool, streamerId: number, id: string, pay: number): Promise<boolean> {
  await ensureCallsSchema(pool);
  const p = Number(pay);
  if (!(p >= 0)) return false;
  const r = await pool.query(`UPDATE calls_queue SET pay=$3 WHERE streamer_id=$1 AND id=$2 RETURNING id`, [
    streamerId,
    id,
    p,
  ]);
  return !!r.rows?.[0];
}

export async function setCallBounty(pool: Pool, streamerId: number, id: string, bounty: boolean): Promise<boolean> {
  await ensureCallsSchema(pool);
  const r = await pool.query(`UPDATE calls_queue SET bounty=$3 WHERE streamer_id=$1 AND id=$2 RETURNING id`, [
    streamerId,
    id,
    !!bounty,
  ]);
  return !!r.rows?.[0];
}

export async function reorderCalls(pool: Pool, streamerId: number, ids: string[]): Promise<void> {
  const clean = Array.isArray(ids) ? ids.map((x) => String(x)).filter(Boolean) : [];
  if (!clean.length) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock($1)`, [Number(streamerId)]);
    for (let i = 0; i < clean.length; i++) {
      await client.query(`UPDATE calls_queue SET pos=$3 WHERE streamer_id=$1 AND id=$2`, [streamerId, clean[i], i + 1]);
    }
    await client.query("COMMIT");
  } catch {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw new Error("reorder_failed");
  } finally {
    client.release();
  }
}

export async function findCurrentForBet(pool: Pool, streamerId: number): Promise<CallItem | null> {
  await ensureCallsSchema(pool);
  const r = await pool.query(
    `
    SELECT
      id::text AS id,
      slot_name AS "slotName",
      provider AS "provider",
      user_id::int AS "userId",
      username AS "username",
      pos::int AS "pos",
      created_at AS "createdAt",
      bet AS "bet",
      pay AS "pay",
      bounty AS "bounty"
    FROM calls_queue
    WHERE streamer_id=$1
      AND (bet IS NULL OR bet <= 0)
    ORDER BY pos ASC
    LIMIT 1
    `,
    [streamerId]
  );
  const x = r.rows?.[0];
  if (!x) return null;
  return {
    id: String(x.id),
    slotName: String(x.slotName),
    provider: x.provider ? String(x.provider) : null,
    userId: Number(x.userId),
    username: String(x.username),
    pos: Number(x.pos),
    createdAt: new Date(x.createdAt).toISOString(),
    bet: x.bet == null ? null : Number(x.bet),
    pay: x.pay == null ? null : Number(x.pay),
    bounty: typeof x.bounty === "boolean" ? x.bounty : (x.bounty ?? null),
  };
}

export async function findCurrentForPay(pool: Pool, streamerId: number): Promise<CallItem | null> {
  await ensureCallsSchema(pool);
  const r = await pool.query(
    `
    SELECT
      id::text AS id,
      slot_name AS "slotName",
      provider AS "provider",
      user_id::int AS "userId",
      username AS "username",
      pos::int AS "pos",
      created_at AS "createdAt",
      bet AS "bet",
      pay AS "pay",
      bounty AS "bounty"
    FROM calls_queue
    WHERE streamer_id=$1
      AND (pay IS NULL)
    ORDER BY pos ASC
    LIMIT 1
    `,
    [streamerId]
  );
  const x = r.rows?.[0];
  if (!x) return null;
  return {
    id: String(x.id),
    slotName: String(x.slotName),
    provider: x.provider ? String(x.provider) : null,
    userId: Number(x.userId),
    username: String(x.username),
    pos: Number(x.pos),
    createdAt: new Date(x.createdAt).toISOString(),
    bet: x.bet == null ? null : Number(x.bet),
    pay: x.pay == null ? null : Number(x.pay),
    bounty: typeof x.bounty === "boolean" ? x.bounty : (x.bounty ?? null),
  };
}
