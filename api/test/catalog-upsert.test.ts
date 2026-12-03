import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { upsertSlots, searchSlots } from "../src/calls/catalog.js";

test("Rainbet upsert stores the slug, keeps it on later runs, and search hides queued machines", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE slots_catalog(id BIGSERIAL PRIMARY KEY, name TEXT, name_key TEXT UNIQUE, provider TEXT, provider_norm TEXT,
      image_url TEXT, rainbet_slug TEXT, rainbet_seen_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE calls_queue(streamer_id BIGINT, slot_key TEXT);
  `);
  const pool = { query: (sql: string, args?: any[]) => db.query(sql, args) } as any;
  const inserted = await upsertSlots(pool, [
    { name: "Le Bandit", provider: "Hacksaw", imageUrl: "https://x/le-bandit.webp", rainbetSlug: "hacksaw-le-bandit" },
    { name: "Le Viking", provider: "Hacksaw", imageUrl: null, rainbetSlug: "hacksaw-le-viking" },
  ], { rainbet: true });
  assert.equal(inserted.length, 2);
  await upsertSlots(pool, [{ name: "Le Bandit", provider: "Hacksaw", imageUrl: null }], { rainbet: true });
  const row = (await db.query<any>("SELECT provider_norm, image_url, rainbet_slug, rainbet_seen_at IS NOT NULL AS seen FROM slots_catalog WHERE name_key='le bandit'")).rows[0];
  assert.deepEqual(row, { provider_norm: "Hacksaw Gaming", image_url: "https://x/le-bandit.webp", rainbet_slug: "hacksaw-le-bandit", seen: true });

  await db.exec("INSERT INTO calls_queue VALUES (7,'le bandit')");
  const names = async (exclude: number | null) => (await searchSlots(pool, "le", 10, { excludeStreamerId: exclude })).map((s) => s.name).sort();
  assert.deepEqual(await names(null), ["Le Bandit", "Le Viking"]);
  assert.deepEqual(await names(7), ["Le Viking"]);
});
