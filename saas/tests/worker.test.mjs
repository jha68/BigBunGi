import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  fixture,
  state,
  turn,
  timestamp,
  gemini,
  aiBody,
  tossProvider,
} from "./helpers.mjs";
import { encryptSettings } from "../../sync/worker.js";
let f;
before(async () => {
  f = await fixture();
});
after(async () => {
  await f?.close();
});

test("guest access is public; account records, cookies and stale tabs are isolated", async () => {
  assert.equal((await (await f.call("/session")).json()).user, null);
  assert.equal((await f.call("/state")).status, 401);
  const a = await f.user(),
    b = await f.user();
  assert.equal(
    (
      await f.call("/state", {
        method: "PUT",
        body: { revision: 0, state },
        user: a,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await f.call("/conversations/t1-01", {
        method: "PUT",
        body: { revision: 0, turns: [turn] },
        user: a,
      })
    ).status,
    200,
  );
  assert.equal(
    (await (await f.call("/state", { user: b })).json()).state,
    null,
  );
  assert.deepEqual(
    (await (await f.call("/conversations/t1-01", { user: b })).json()).turns,
    [],
  );
  assert.deepEqual(
    (await (await f.call("/conversations", { user: b })).json()).records,
    [],
  );
  assert.equal(
    (await f.call("/state", { user: a, cookie: b.cookie })).status,
    409,
  );
  assert.equal(
    (
      await f.call("/state", {
        method: "PUT",
        body: { revision: 0, state },
        user: a,
        cookie: b.cookie,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await f.call("/state", {
        method: "PUT",
        body: { revision: 1, state },
        user: a,
        headers: { Origin: "https://evil.example" },
      })
    ).status,
    403,
  );
  const logout = await f.call("/logout", { method: "POST", body: {}, user: a });
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await f.call("/state", { user: a })).status, 401);
});
test("concurrent state saves use revisions and never silently overwrite", async () => {
  const user = await f.user();
  const saves = await Promise.all(
    [1, 2].map(() =>
      f.call("/state", { user, method: "PUT", body: { revision: 0, state } }),
    ),
  );
  assert.deepEqual(saves.map((x) => x.status).sort(), [200, 409]);
});
test("signup grant is atomic and only successful completed AI requests debit once", async () => {
  const user = await f.user();
  assert.equal(
    (await (await f.call("/session", { user })).json()).entitlements.total,
    10,
  );
  const input = aiBody();
  gemini(f);
  assert.equal(
    (await f.call("/ai", { user, method: "POST", body: input })).status,
    200,
  );
  const replay = await f.call("/ai", { user, method: "POST", body: input });
  assert.equal((await replay.json()).replayed, true);
  assert.equal(
    (await (await f.call("/session", { user })).json()).entitlements.total,
    9,
  );
  assert.equal(
    (
      await f.call("/ai", {
        user,
        method: "POST",
        body: { ...input, question: "different question" },
      })
    ).status,
    409,
  );
});
test("AI provider errors, blocked/truncated output and empty answers never debit", async () => {
  const user = await f.user();
  for (const options of [
    { status: 429 },
    { status: 500 },
    { finish: "SAFETY" },
    { finish: "MAX_TOKENS" },
    { text: "" },
  ]) {
    gemini(f, options);
    const response = await f.call("/ai", {
      user,
      method: "POST",
      body: aiBody(),
    });
    assert.equal(response.status, 502);
    assert.equal((await response.text()).includes("server-only-gemini"), false);
  }
  assert.equal(
    (await (await f.call("/session", { user })).json()).entitlements.total,
    10,
  );
});
test("monthly credits precede durable signup/purchase credits; notes share the same balance", async () => {
  const user = await f.user();
  await f.db
    .prepare("INSERT INTO credit_grants VALUES(?,?,'monthly',1,1,?,NULL)")
    .bind("monthly-" + user.id, user.id, timestamp() + 3600)
    .run();
  gemini(f);
  assert.equal(
    (
      await f.call("/ai", {
        user,
        method: "POST",
        body: { ...aiBody(), task: "notes", history: [turn] },
      })
    ).status,
    200,
  );
  const rights = (await (await f.call("/session", { user })).json())
    .entitlements;
  assert.equal(rights.monthly, 0);
  assert.equal(rights.permanent, 10);
});
test("parallel requests cannot overspend the final credit and duplicate requests run once", async () => {
  const user = await f.user();
  await f.db
    .prepare("UPDATE credit_grants SET remaining=1 WHERE user_id=?")
    .bind(user.id)
    .run();
  gemini(f, { delay: 150 });
  const responses = await Promise.all(
    [1, 2, 3].map(() =>
      f.call("/ai", { user, method: "POST", body: aiBody() }),
    ),
  );
  assert.deepEqual(responses.map((x) => x.status).sort(), [200, 402, 402]);
  await f.db
    .prepare("UPDATE credit_grants SET remaining=1 WHERE user_id=?")
    .bind(user.id)
    .run();
  const input = aiBody();
  gemini(f, { delay: 150 });
  const duplicates = await Promise.all(
    [1, 2].map(() => f.call("/ai", { user, method: "POST", body: input })),
  );
  assert.deepEqual(duplicates.map((x) => x.status).sort(), [200, 409]);
  assert.equal(
    (await (await f.call("/session", { user })).json()).entitlements.total,
    0,
  );
});
test("cancel before reservation, cancel during generation and complete/cancel race are deterministic", async () => {
  const user = await f.user(),
    pre = aiBody();
  await f.call(`/ai/${pre.requestId}/cancel`, {
    user,
    method: "POST",
    body: {},
  });
  assert.equal(
    (await f.call("/ai", { user, method: "POST", body: pre })).status,
    409,
  );
  const input = aiBody();
  gemini(f, { delay: 250 });
  const pending = f.call("/ai", { user, method: "POST", body: input });
  await new Promise((resolve) => setTimeout(resolve, 80));
  await f.call(`/ai/${input.requestId}/cancel`, {
    user,
    method: "POST",
    body: {},
  });
  assert.equal((await pending).status, 409);
  assert.equal(
    (await (await f.call("/session", { user })).json()).entitlements.total,
    10,
  );
  const complete = aiBody();
  gemini(f);
  await f.call("/ai", { user, method: "POST", body: complete });
  const late = await (
    await f.call(`/ai/${complete.requestId}/cancel`, {
      user,
      method: "POST",
      body: {},
    })
  ).json();
  assert.equal(late.status, "succeeded");
  assert.ok(late.text);
  assert.equal(
    (await (await f.call("/session", { user })).json()).entitlements.total,
    9,
  );
});
test("expired AI reservations release capacity and can never complete later", async () => {
  const user = await f.user(),
    input = aiBody();
  await f.db
    .prepare("UPDATE credit_grants SET remaining=1 WHERE user_id=?")
    .bind(user.id)
    .run();
  await f.db
    .prepare("INSERT INTO ai_requests VALUES(?,?,?,'pending',?,NULL,?,?)")
    .bind(
      user.id,
      "expired-request",
      "x",
      "signup:" + user.id,
      timestamp() - 200,
      timestamp() - 1,
    )
    .run();
  gemini(f);
  assert.equal(
    (await f.call("/ai", { user, method: "POST", body: input })).status,
    200,
  );
  assert.equal(
    (
      await f.db
        .prepare(
          "UPDATE ai_requests SET status='succeeded' WHERE id='expired-request' AND expires_at>?",
        )
        .bind(timestamp())
        .run()
    ).meta.changes,
    0,
  );
});
test("legacy import requires pinned verified Google subject, backup and decrypt key; original stays intact", async () => {
  const owner = await f.user("verified-owner"),
    stranger = await f.user();
  await f.legacy
    .prepare("UPDATE practice SET data=? WHERE id='owner'")
    .bind(JSON.stringify(state))
    .run();
  const cipher = await encryptSettings(
    [turn],
    "c".repeat(64),
    "conversations/t1-01",
  );
  await f.legacy
    .prepare("INSERT INTO conversations(id,data) VALUES(?,?)")
    .bind("t1-01", cipher)
    .run();
  assert.equal(
    (
      await f.call("/migration/owner", {
        user: stranger,
        method: "POST",
        body: {},
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await f.call("/migration/owner", {
        user: owner,
        method: "POST",
        body: {},
      })
    ).status,
    200,
  );
  assert.deepEqual(
    (await (await f.call("/state", { user: owner })).json()).state,
    state,
  );
  assert.deepEqual(
    (await (await f.call("/conversations/t1-01", { user: owner })).json())
      .turns,
    [turn],
  );
  assert.equal(
    (
      await f.call("/migration/owner", {
        user: owner,
        method: "POST",
        body: {},
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await f.legacy
        .prepare("SELECT data FROM practice WHERE id='owner'")
        .first()
    ).data,
    JSON.stringify(state),
  );
});
