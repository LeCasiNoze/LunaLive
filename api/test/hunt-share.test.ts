import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { exportHunt, importHunt, normalizeHuntCode } from "../src/calls/hunt_share.js";

async function fixture(t: any) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE streamers(id BIGINT PRIMARY KEY, slug TEXT);
    INSERT INTO streamers VALUES (1,'lecasinoze'),(2,'belvaa');
    CREATE TABLE calls_queue(id BIGSERIAL PRIMARY KEY, streamer_id BIGINT, slot_name TEXT, slot_key TEXT, provider TEXT, user_id BIGINT,
      username TEXT, pos BIGINT, bet NUMERIC, pay NUMERIC, bounty NUMERIC, is_bonus BOOLEAN DEFAULT FALSE, hunt_generated BOOLEAN DEFAULT FALSE,
      UNIQUE(streamer_id,slot_key), UNIQUE(streamer_id,pos));
    CREATE TABLE calls_hunt_sessions(streamer_id BIGINT PRIMARY KEY, mode TEXT DEFAULT 'farm');
    CREATE TABLE hunt_exports(code TEXT PRIMARY KEY, streamer_id BIGINT, kind TEXT, payload JSONB, created_by BIGINT,
      created_at TIMESTAMPTZ DEFAULT NOW(), expires_at TIMESTAMPTZ);
    INSERT INTO calls_hunt_sessions VALUES (1,'farm'),(2,'farm');
    INSERT INTO calls_queue(streamer_id,slot_name,slot_key,provider,user_id,username,pos,bet,is_bonus) VALUES
      (1,'Le Bandit','le bandit','hacksaw',4,'LeCasiNoze',1,0.2,TRUE),
      (1,'The Dog House','the dog house','pragmatic play',0,'Nicocarasso',2,0.4,TRUE),
      (2,'Drop''em','drop''em','hacksaw',0,'Kilam59',1,NULL,FALSE),
      (2,'The Dog House','the dog house','pragmatic play',0,'Qaysan',2,NULL,FALSE);
  `);
  const client = { query: (sql: string, args?: any[]) => db.query(sql, args), release() {} };
  const pool = { query: client.query, connect: async () => client } as any;
  return { db, pool };
}

test("codes are normalized from loose input", () => {
  assert.equal(normalizeHuntCode(" hunt-ab2cd3 "), "HUNT-AB2CD3");
  assert.equal(normalizeHuntCode("ab2cd3"), "HUNT-AB2CD3");
  assert.equal(normalizeHuntCode("HUNT-12"), null);
});

test("a farmed hunt keeps its bets and lands on top, existing calls follow, duplicates are skipped", async (t) => {
  const { db, pool } = await fixture(t);
  const exp = await exportHunt(pool, 1, 4);
  assert.equal(exp.kind, "farmed");
  assert.equal(exp.bonuses, 2);
  const r = await importHunt(pool, 2, exp.code.toLowerCase());
  assert.deepEqual([r.kind, r.imported, r.skipped], ["farmed", 1, 1]);
  const rows = (await db.query<any>("SELECT pos, slot_name, username, bet::float AS bet, is_bonus FROM calls_queue WHERE streamer_id=2 ORDER BY pos")).rows;
  assert.deepEqual(rows.map((x) => [x.pos, x.slot_name, x.username, x.bet, x.is_bonus]), [
    [1, "Le Bandit", "LeCasiNoze", 0.2, true],
    [2, "Drop'em", "Kilam59", null, false],
    [3, "The Dog House", "Qaysan", null, false],
  ]);
  // la source est intacte
  assert.equal((await db.query<any>("SELECT count(*)::int n FROM calls_queue WHERE streamer_id=1")).rows[0].n, 2);
});

test("a list without bets is imported as calls to farm", async (t) => {
  const { pool } = await fixture(t);
  const exp = await exportHunt(pool, 2, 7);
  assert.equal(exp.kind, "list");
  const r = await importHunt(pool, 1, exp.code);
  assert.deepEqual([r.kind, r.imported, r.skipped], ["list", 1, 1]);
});

test("an open hunt, an unknown or expired code cannot import", async (t) => {
  const { db, pool } = await fixture(t);
  const exp = await exportHunt(pool, 1, 4);
  await db.exec("UPDATE calls_hunt_sessions SET mode='open' WHERE streamer_id=2");
  await assert.rejects(importHunt(pool, 2, exp.code), /hunt_not_farming/);
  await assert.rejects(importHunt(pool, 2, "HUNT-ZZZZZZ"), /unknown_code/);
  await db.exec("UPDATE calls_hunt_sessions SET mode='farm'; UPDATE hunt_exports SET expires_at=NOW()-INTERVAL '1 minute'");
  await assert.rejects(importHunt(pool, 2, exp.code), /expired_code/);
  assert.equal((await db.query<any>("SELECT count(*)::int n FROM calls_queue WHERE streamer_id=2")).rows[0].n, 2);
});
