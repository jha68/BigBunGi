import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, state, turn, hash, timestamp } from "./helpers.mjs";

test("account deletion requires its owner and exact email, erases all account data and sessions, and preserves another account", async () => {
  const f = await fixture();
  try {
    const a = await f.user(), b = await f.user();
    const email = a.id + "@example.com";
    await f.call("/state", { method: "PUT", user: a, body: { revision: 0, state } });
    await f.call("/state", { method: "PUT", user: b, body: { revision: 0, state } });
    await f.call("/conversations/t1-01", { method: "PUT", user: a, body: { revision: 0, turns: [turn] } });
    await f.db.prepare("INSERT INTO account_agreements VALUES(?,?,?,?)").bind(a.id,"version","version",timestamp()).run();
    await f.db.prepare("INSERT INTO sessions VALUES(?,?,?)").bind(hash("other-session"),a.id,timestamp()+3600).run();
    await f.db.prepare("INSERT INTO ai_requests(user_id,id,fingerprint,status,response,created_at,expires_at) VALUES(?,?,?,'succeeded',?,?,?)")
      .bind(a.id,"saved-ai-request","fingerprint",JSON.stringify({text:"private answer"}),timestamp(),timestamp()+120).run();
    await f.db.prepare("INSERT INTO ai_request_context VALUES(?,?,?,?,?,NULL)").bind(a.id,"saved-ai-request","t1-01",0,timestamp()+86400).run();
    await f.db.prepare("INSERT INTO conversation_epochs VALUES(?,?,?)").bind(a.id,"t1-01",0).run();
    await f.db.prepare("INSERT INTO guest_imports VALUES(?,?,?,?,?,?)").bind(a.id,"imported-guest","hash",1,1,timestamp()).run();
    assert.equal((await f.call("/account",{method:"DELETE",user:a,body:{confirmation:"wrong@example.com"}})).status,400);
    assert.equal((await f.call("/account",{method:"DELETE",user:a,cookie:b.cookie,body:{confirmation:email}})).status,409);
    const removed=await f.call("/account",{method:"DELETE",user:a,body:{confirmation:email}});
    assert.equal(removed.status,200,await removed.clone().text());
    assert.match(removed.headers.get("set-cookie"),/Max-Age=0/);
    assert.equal(await f.db.prepare("SELECT id FROM users WHERE id=?").bind(a.id).first(),null);
    for (const table of ["records","sessions","ai_requests","ai_request_context","conversation_epochs","guest_imports","ai_cancellations","credit_grants","account_agreements","ai_transfer_consents"])
      assert.equal((await f.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE user_id=?`).bind(a.id).first()).n,0,table);
    assert.ok(await f.db.prepare("SELECT user_id FROM deleted_accounts WHERE user_id=?").bind(a.id).first());
    assert.equal((await f.call("/state",{user:a})).status,401);
    assert.equal((await f.call("/session",{cookie:"__Host-bigbungi-saas=other-session"})).status,200);
    assert.equal((await(await f.call("/session",{cookie:"__Host-bigbungi-saas=other-session"})).json()).user,null);
    assert.equal((await(await f.call("/state",{user:b})).json()).state.notes["t1-01"],state.notes["t1-01"]);
    assert.equal((await f.call("/state",{method:"PUT",user:a,body:{revision:0,state}})).status,401);
  } finally { await f.close(); }
});

test("deletion does not erase checkout or subscription records", async () => {
  const f = await fixture();
  try {
    const user=await f.user();
    await f.db.prepare("INSERT INTO orders(id,user_id,product,amount,created_at) VALUES(?,?,'ad_free',4900,?)").bind("pending-order",user.id,timestamp()).run();
    const result=await f.call("/account",{method:"DELETE",user,body:{confirmation:user.id+"@example.com"}});
    assert.equal(result.status,409);
    assert.match((await result.json()).error,/문의하기/);
    assert.ok(await f.db.prepare("SELECT id FROM users WHERE id=?").bind(user.id).first());
    assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM deleted_accounts").first()).n,0);
    assert.ok(await f.db.prepare("SELECT id FROM orders WHERE id='pending-order'").first());
  } finally { await f.close(); }
});
