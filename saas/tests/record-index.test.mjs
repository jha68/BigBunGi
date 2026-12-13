import assert from "node:assert/strict";
import { test } from "node:test";
import { recordRoute } from "../records.mjs";
import { fixture, origin, turn } from "./helpers.mjs";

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
