import type { Pool } from "pg";

// Compteur de visites du site (une ligne par page affichée, visiteur = id
// aléatoire stocké dans le navigateur, pas de cookie ni d'IP en clair).
export async function mig160_site_page_views(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_page_views (
      id BIGSERIAL PRIMARY KEY,
      path TEXT NOT NULL,
      section TEXT NOT NULL,
      visitor_id TEXT NOT NULL,
      first_visit BOOLEAN NOT NULL DEFAULT FALSE,
      user_id BIGINT,
      referrer_host TEXT,
      utm_source TEXT,
      is_mobile BOOLEAN NOT NULL DEFAULT FALSE,
      ip_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS site_page_views_created_idx ON site_page_views (created_at);
    CREATE INDEX IF NOT EXISTS site_page_views_section_created_idx ON site_page_views (section, created_at);
  `);
}
