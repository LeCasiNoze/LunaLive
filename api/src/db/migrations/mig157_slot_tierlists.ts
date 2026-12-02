import type { Pool } from "pg";

// Createur de tier lists de slots (/tier-list) : listes, likes, commentaires.
export async function mig157_slot_tierlists(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS slot_tierlists (
      id BIGSERIAL PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      theme TEXT NOT NULL DEFAULT 'free',
      data JSONB NOT NULL,
      cover JSONB NOT NULL DEFAULT '[]'::jsonb,
      item_count INT NOT NULL DEFAULT 0,
      is_public BOOLEAN NOT NULL DEFAULT TRUE,
      likes INT NOT NULL DEFAULT 0,
      views INT NOT NULL DEFAULT 0,
      comments INT NOT NULL DEFAULT 0,
      forked_from BIGINT REFERENCES slot_tierlists(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS slot_tierlists_public_likes ON slot_tierlists(likes DESC, created_at DESC) WHERE is_public;
    CREATE INDEX IF NOT EXISTS slot_tierlists_user ON slot_tierlists(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS slot_tierlists_theme ON slot_tierlists(theme) WHERE is_public;

    CREATE TABLE IF NOT EXISTS slot_tierlist_likes (
      tierlist_id BIGINT NOT NULL REFERENCES slot_tierlists(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tierlist_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS slot_tierlist_comments (
      id BIGSERIAL PRIMARY KEY,
      tierlist_id BIGINT NOT NULL REFERENCES slot_tierlists(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS slot_tierlist_comments_list ON slot_tierlist_comments(tierlist_id, created_at DESC);
  `);
}
