import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { recordRoute } from "../records.mjs";
import { fixture, origin, state, turn } from "./helpers.mjs";

test("conversation index and excerpts stay bounded between D1 and the Worker", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  const turns = Array.from({ length: 15 }, (_, index) => ({
    ...turn, id: `turn-${index}`, question: "가".repeat(999) + "😀",
    answer: "📝".repeat(750) + "a".repeat(750) + "HIDDEN" + "a".repeat(49250),
  }));
  turns[12].status = "error";
  turns[13].answer = "";
  turns[14].status = "pending";
  const saved = await f.call("/conversations/t1-01", {
    method: "PUT", user, body: { revision: 0, turns },
  });
  assert.equal(saved.status, 200);
  let transfer;
  const DB = { prepare(sql) {
    return { bind(...values) {
      return { async all() {
        const result = await f.db.prepare(sql).bind(...values).all();
        transfer = JSON.stringify(result.results);
        return result;
      } };
    } };
  } };
  async function read(query) {
    const response = await recordRoute(new Request(origin + "/api/conversations" + query),
      { DB }, user.id, "/conversations");
    const { records, unavailable } = await response.json();
    assert.deepEqual(unavailable, []);
    assert.equal(records.length, 1);
    assert.equal(records[0].id, "t1-01");
    assert.deepEqual(records[0].turnIds, turns.map(entry => entry.id));
    assert.ok(records[0].updatedAt > 0);
    assert.ok(!transfer.includes("HIDDEN"));
    return records[0].questions;
  }
  assert.equal(await read("?view=index"), undefined);
  assert.ok(Buffer.byteLength(transfer) < 1000);
  const qa = await read("?view=qa");
  assert.ok(Buffer.byteLength(transfer) < 35000);
  assert.deepEqual(qa.map(entry => entry.id), turns.slice(7, 12).map(entry => entry.id));
  assert.ok(qa.every(entry => entry.question === "가".repeat(999) && entry.answer === "📝".repeat(750)));
  const recent = await read("");
  assert.deepEqual(recent.map(entry => entry.id), turns.slice(-5).map(entry => entry.id));
  assert.equal(recent.at(-1).status, "pending");
});

test("an unreadable record does not hide other conversations or count as an empty history", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  const persisted = ["[]", "invalid", "{}", "[null]", JSON.stringify([turn]), '["bad entry"]'];
  for (const [index, data] of persisted.entries())
    await f.db.prepare("INSERT INTO records(user_id,kind,data,updated_at) VALUES(?,?,?,1)")
      .bind(user.id, `conversation:t1-0${index + 1}`, data).run();
  for (const query of ["?view=index", "?view=qa", ""]) {
    const response = await f.call("/conversations" + query, { user });
    assert.equal(response.status, 200);
    const { records, unavailable } = await response.json();
    assert.deepEqual(unavailable.sort(), ["t1-02", "t1-03", "t1-04", "t1-06"]);
    assert.equal(records.length, 2);
    assert.deepEqual(records.find(row => row.id === "t1-01").turnIds, []);
    assert.deepEqual(records.find(row => row.id === "t1-05").turnIds, [turn.id]);
  }
});

const room = 96 * 1024;
async function seedNearLimit(f, user) {
  // Fill eight valid conversations and leave 96 KiB for one more.
  const seed = Array.from({ length: 18 }, (_, i) => ({ ...turn, id: "seed-" + i, answer: "x".repeat(57000) }));
  seed.push({ ...turn, id: "last", answer: "" });
  seed.at(-1).answer = "x".repeat((8 * 1024 * 1024 - room) / 8 - Buffer.byteLength(JSON.stringify(seed)));
  await f.db.prepare(`INSERT INTO records(user_id,kind,data,updated_at)
    SELECT ?, 'conversation:t1-0' || value, ?, unixepoch() FROM json_each('[1,2,3,4,5,6,7,8]')`)
    .bind(user.id, JSON.stringify(seed)).run();
}

test("the 8 MiB conversation budget is atomic, byte-based and isolated from state and other users", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user(), other = await f.user();
  await seedNearLimit(f, user);
  const turns = [{ ...turn, answer: "가".repeat(30000) }];
  turns[0].answer += "x".repeat(room - Buffer.byteLength(JSON.stringify(turns)));
  const save = (user, id, revision = 0, entries = turns) => f.call("/conversations/" + id, {
    method: "PUT", user, body: { revision, turns: entries },
  });
  const ids = ["t1-09", "home"];
  const results = await Promise.all(ids.map(id => save(user, id)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 413]);
  const full = results.findIndex(r => r.status === 413);
  assert.match((await results[full].json()).error, /8 MiB.*백업.*지우/);
  const saved = ids[1 - full];
  assert.equal((await save(user, saved, 1, [{ ...turns[0], answer: turns[0].answer + "x" }])).status, 413);
  assert.equal((await save(other, saved)).status, 200);
  assert.equal((await f.call("/state", { method: "PUT", user, body: { revision: 0, state } })).status, 200);
  assert.equal((await save(user, saved, 1, [turn])).status, 200);
  const cleared = await f.call("/conversations/" + saved, { method: "DELETE", user, body: { revision: 2 } });
  assert.equal(cleared.status, 200);
  assert.equal((await save(user, ids[full])).status, 200);
});

test("0008 preserves an existing over-limit account and allows incremental shrinking and deletion", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  for (const sql of ["DROP TRIGGER conversation_limit_insert", "DROP TRIGGER conversation_limit_update",
    "DROP INDEX conversation_body_bytes"]) await f.db.prepare(sql).run();
  await seedNearLimit(f, user);
  const turns = [{ ...turn, answer: "글".repeat(50000) }];
  await f.db.prepare("INSERT INTO records(user_id,kind,data,updated_at) VALUES(?,'conversation:home',?,unixepoch())")
    .bind(user.id, JSON.stringify(turns)).run();
  const migration = await readFile(new URL("../migrations/0008_conversation_storage.sql", import.meta.url), "utf8");
  for (const sql of migration.replace(/^\s*--.*$/gm, "").match(/CREATE TRIGGER[\s\S]*?\nEND;|[^\s][^;]*;/g))
    await f.db.prepare(sql).run();
  const path = "/conversations/home";
  assert.deepEqual((await (await f.call(path, { user })).json()).turns, turns);
  const save = length => f.call(path, { method: "PUT", user, body: {
    revision: 1, turns: [{ ...turn, answer: "글".repeat(length) }],
  } });
  assert.equal((await save(50001)).status, 413);
  assert.equal((await save(49999)).status, 200);
  assert.equal((await f.call(path, { method: "DELETE", user, body: { revision: 2 } })).status, 200);
});
