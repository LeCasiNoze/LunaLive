import type { Pool } from "pg";

// Codes d'export de hunt (ex. LeCasiNoze → Belva pour le hunt du mercredi).
export async function mig158_hunt_exports(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS hunt_exports (
      code TEXT PRIMARY KEY,
      streamer_id BIGINT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('farmed', 'list')),
      payload JSONB NOT NULL,
      created_by BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    );
  `);
}
