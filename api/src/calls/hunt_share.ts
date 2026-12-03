// Export / import d'un hunt par code. Un hunt dont des bonus portent une mise
// est "farmé" (les mises sont reprises) ; sinon c'est une liste de calls à farmer.
import type { Pool } from "pg";
import { randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const TTL_DAYS = 7;

export type HuntExportItem = {
  name: string;
  key: string;
  provider: string | null;
  caller: string | null;
  bet: number | null;
  bounty: number | null;
  bonus: boolean;
};

export class HuntShareError extends Error {}

const newCode = () => `HUNT-${Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;

export function normalizeHuntCode(raw: unknown) {
  const s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = s.startsWith("HUNT") ? s.slice(4) : s;
  return /^[A-Z0-9]{6}$/.test(body) ? `HUNT-${body}` : null;
}

export async function exportHunt(pool: Pool, streamerId: number, userId: number) {
  const rows = (await pool.query(
    `SELECT slot_name, slot_key, provider, username, bet, bounty, is_bonus FROM calls_queue WHERE streamer_id=$1 ORDER BY pos`,
    [streamerId])).rows;
  if (!rows.length) throw new HuntShareError("empty_hunt");
  const items: HuntExportItem[] = rows.map((r) => {
    const bet = r.bet === null ? null : Number(r.bet);
    return {
      name: String(r.slot_name),
      key: String(r.slot_key),
      provider: r.provider ? String(r.provider) : null,
      caller: r.username ? String(r.username) : null,
      bet: bet && bet > 0 ? bet : null,
      bounty: r.bounty === null ? null : Number(r.bounty),
      bonus: !!r.is_bonus || (bet ?? 0) > 0,
    };
  });
  const kind = items.some((i) => i.bonus && i.bet) ? "farmed" : "list";
  for (let attempt = 0; ; attempt++) {
    const code = newCode();
    try {
      await pool.query(
        `INSERT INTO hunt_exports(code, streamer_id, kind, payload, created_by, expires_at)
         VALUES($1,$2,$3,$4::jsonb,$5, NOW() + ($6 || ' days')::interval)`,
        [code, streamerId, kind, JSON.stringify(items), userId, TTL_DAYS]);
      return { code, kind, count: items.length, bonuses: items.filter((i) => i.bonus).length };
    } catch (e: any) {
      if (e?.code !== "23505" || attempt >= 4) throw e;
    }
  }
}

/** Place le hunt exporté en tête de la file cible ; les calls déjà présents passent après. */
export async function importHunt(pool: Pool, targetStreamerId: number, rawCode: unknown) {
  const code = normalizeHuntCode(rawCode);
  if (!code) throw new HuntShareError("bad_code");
  const exp = (await pool.query(`SELECT kind, payload, expires_at FROM hunt_exports WHERE code=$1`, [code])).rows[0];
  if (!exp) throw new HuntShareError("unknown_code");
  if (new Date(exp.expires_at).getTime() < Date.now()) throw new HuntShareError("expired_code");
  const items = exp.payload as HuntExportItem[];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [targetStreamerId]);
    const session = (await client.query(`SELECT mode FROM calls_hunt_sessions WHERE streamer_id=$1`, [targetStreamerId])).rows[0];
    if (session && session.mode !== "farm") throw new HuntShareError("hunt_not_farming");
    const existing = new Set((await client.query(`SELECT slot_key FROM calls_queue WHERE streamer_id=$1`, [targetStreamerId])).rows.map((r) => String(r.slot_key)));
    const fresh = items.filter((i) => !existing.has(i.key));
    const n = fresh.length;
    if (n) {
      // décalage en deux temps : jamais deux lignes sur la même position
      await client.query(`UPDATE calls_queue SET pos=-pos-100000 WHERE streamer_id=$1`, [targetStreamerId]);
      await client.query(`UPDATE calls_queue SET pos=(-pos-100000)+$2 WHERE streamer_id=$1`, [targetStreamerId, n]);
      let pos = 0;
      for (const i of fresh) {
        await client.query(
          `INSERT INTO calls_queue(streamer_id,slot_name,slot_key,provider,user_id,username,pos,bet,bounty,is_bonus,hunt_generated)
           VALUES($1,$2,$3,$4,0,$5,$6,$7,$8,$9,FALSE)`,
          [targetStreamerId, i.name, i.key, i.provider, (i.caller ?? "Import").slice(0, 40), ++pos, i.bonus ? i.bet : null, i.bounty, i.bonus]);
      }
    }
    await client.query("COMMIT");
    return { code, kind: exp.kind as "farmed" | "list", imported: n, skipped: items.length - n };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
