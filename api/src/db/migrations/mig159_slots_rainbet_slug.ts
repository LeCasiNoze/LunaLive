import type { Pool } from "pg";

// Slug de la page jeu Rainbet (https://rainbet.com/casino/slots/<slug>) :
// l'extension « slot suivante » y va directement, sans passer par la recherche.
export async function mig159_slots_rainbet_slug(pool: Pool) {
  await pool.query(`ALTER TABLE IF EXISTS slots_catalog ADD COLUMN IF NOT EXISTS rainbet_slug TEXT NULL;`);
}
