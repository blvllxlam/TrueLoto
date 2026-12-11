import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "./src/index.js";
import { deliverNotifications } from "./src/telegram.js";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  let failBatch = false;
  const DB = {
    prepare(query) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async first() { return sql.prepare(query).get(...args) ?? null; },
        async all() { return { results: sql.prepare(query).all(...args) }; },
        async run() { return statement.execute(); },
        execute() {
          const result = sql.prepare(query).run(...args);
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = statements.map((statement, index) => {
          if (failBatch && index === 1) {
            failBatch = false;
            throw new Error("Injected transaction failure");
          }
          return statement.execute();
        });
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = { DB, BOT_API_SECRET: "test-secret" };
  async function call(path, body = {}, method = "POST") {
    const response = await worker.fetch(new Request("https://test.invalid" + path, {
      method, headers: { "X-Bot-Api-Key": env.BOT_API_SECRET, "Content-Type": "application/json" },
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    }), env);
    return { status: response.status, data: await response.json() };
  }
  return { sql, call, env, failNextBatch: () => { failBatch = true; } };
}

test("registration prerequisites, atomic draw, retry and next round", async () => {
  const { sql, call, env, failNextBatch } = fixture();
  const post = (path, body) => call("/internal/" + path, body);
  for (const id of ["100", "200", "300"]) {
    assert.equal((await post("users/upsert", { telegram_id: id, first_name: id })).status, 200);
  }
  assert.equal((await post("draw/settings", { field: "participant_limit", value: 2 })).status, 200);
  assert.equal((await post("participation", { telegram_id: "100", action: "join" })).status, 409);
  assert.equal((await post("draw/start")).status, 409);
  assert.equal((await post("draw/settings", { field: "draw_datetime", value: "invalid" })).status, 400);
  assert.equal((await post("draw/settings", { field: "draw_datetime", value: "2026-12-31T12:00:00Z" })).status, 200);
  assert.equal((await post("participation", { telegram_id: "100", action: "join" })).status, 200);
  assert.equal((await post("participation", { telegram_id: "100", action: "join" })).status, 409);
  assert.equal((await post("draw/start")).status, 409);
  assert.equal((await post("participation", { telegram_id: "200", action: "join" })).status, 200);
  assert.equal((await post("participation", { telegram_id: "300", action: "join" })).status, 409);
  assert.equal((await post("participation", { telegram_id: "300", action: "decline" })).status, 200);
  assert.equal((await post("draw/start")).status, 200);
  assert.equal((await post("participation", { telegram_id: "300", action: "join" })).status, 409);
  failNextBatch();
  assert.equal((await post("draw/run")).status, 503);
  assert.equal(sql.prepare("SELECT status FROM draw_settings").get().status, "started");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_rounds").get().n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_notifications").get().n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM users WHERE participation_status = 'waiting_draw'").get().n, 2);
  const attempts = await Promise.all([post("draw/run"), post("draw/run")]);
  const completed = attempts.find(result => result.status === 200);
  assert.ok(completed);
  assert.equal(completed.data.total_weight, 2);
  const replay = await post("draw/run");
  assert.equal(replay.status, 200);
  assert.equal(replay.data.replayed, true);
  assert.equal(replay.data.winner_telegram_id, completed.data.winner_telegram_id);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_rounds").get().n, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_participants").get().n, 2);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_notifications").get().n, 3);
  const originalFetch = globalThis.fetch;
  let sent = 0;
  try {
    globalThis.fetch = async () => { sent++; return Response.json({ok:false,error_code:429},{status:429}); };
    await deliverNotifications(env);
    assert.equal(sent,3);
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_notifications WHERE delivered_at IS NOT NULL").get().n,0);
    sql.exec("UPDATE draw_notifications SET lease_until=0");
    globalThis.fetch = async () => { sent++; return Response.json({ok:true}); };
    await deliverNotifications(env);
    await deliverNotifications(env);
    assert.equal(sent,6);
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_notifications WHERE delivered_at IS NOT NULL").get().n,3);
  } finally { globalThis.fetch = originalFetch; }
  assert.equal(sql.prepare("SELECT SUM(wins_count) AS n FROM users").get().n, 1);
  assert.equal(sql.prepare("SELECT SUM(losses_count) AS n FROM users").get().n, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM users WHERE participation_status = 'not_participating'").get().n, 3);
  assert.equal(sql.prepare("SELECT SUM(balance_minor) AS n FROM wallets").get().n, 0);
  assert.equal((await post("draw/settings", { field: "draw_datetime", value: "2027-01-01T12:00:00Z" })).status, 200);
  for (const id of ["100", "200"]) {
    assert.equal((await post("participation", { telegram_id: id, action: "join" })).status, 200);
  }
  assert.equal((await post("draw/start")).status, 200);
  const second = await post("draw/run");
  assert.equal(second.status, 200);
  assert.equal(second.data.total_weight, 3);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM draw_rounds").get().n, 2);
  assert.equal(sql.prepare("SELECT SUM(wins_count) AS n FROM users").get().n, 2);
});
