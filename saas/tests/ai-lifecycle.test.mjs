import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, aiBody, gemini, turn, timestamp } from "./helpers.mjs";
import { expireResponses } from "../ai-responses.mjs";
import { recordRoute } from "../records.mjs";
import { readFile } from "node:fs/promises";
const read=(f,user,path)=>f.call(path,{user}).then(r=>r.json());
test("conversation deletion atomically erases recovery copies but keeps debit metadata and other conversations",async()=>{
  const f=await fixture();
  try{
    const user=await f.user(),other=await f.user(),input=aiBody();
    const savedTurn={...turn,aiRequestId:input.requestId};
    await f.call("/conversations/t1-01",{user,method:"PUT",body:{revision:0,epoch:0,turns:[savedTurn]}});
    gemini(f,{text:"ERASE_PRIVATE_ANSWER"});
    assert.equal((await f.call("/ai",{user,method:"POST",body:input})).status,200);
    const otherInput={...aiBody(),conversationId:"t1-02"}; gemini(f,{text:"KEEP_OTHER_PROBLEM"});
    otherInput.context.problem.id = otherInput.conversationId;
    await f.call("/ai",{user,method:"POST",body:otherInput});
    const deleteResult=await f.call("/conversations/t1-01",{user,method:"DELETE",body:{revision:1,epoch:0}});
    assert.equal(deleteResult.status,200,await deleteResult.clone().text());
    assert.deepEqual((await read(f,user,"/conversations/t1-01")).turns,[]);
    assert.equal((await read(f,user,"/ai/"+input.requestId)).status,"deleted");
    assert.equal((await read(f,other,"/ai/"+input.requestId)).status,"new");
    assert.equal((await read(f,user,"/ai/"+otherInput.requestId)).text,"KEEP_OTHER_PROBLEM");
    assert.equal((await f.call("/ai",{user,method:"POST",body:input})).status,410);
    assert.equal((await read(f,user,"/session")).entitlements.total,98);
    const ledger=await f.db.prepare("SELECT status,response,grant_id FROM ai_requests WHERE user_id=? AND id=?").bind(user.id,input.requestId).first();
    assert.equal(ledger.status,"succeeded"); assert.equal(ledger.response,null); assert.ok(ledger.grant_id);
    const stale=await f.call("/conversations/t1-01",{user,method:"PUT",body:{revision:2,epoch:0,turns:[savedTurn]}});
    assert.equal(stale.status,409);
    const fresh={...turn,id:"new-turn-after-clear"};
    await f.call("/conversations/t1-01",{user,method:"PUT",body:{revision:2,epoch:1,turns:[fresh]}});
    const repeated=await f.call("/conversations/t1-01",{user,method:"DELETE",body:{revision:1,epoch:0}});
    assert.equal((await repeated.json()).alreadyCleared,true);
    assert.equal((await read(f,user,"/conversations/t1-01")).turns[0].id,fresh.id);
  }finally{await f.close();}
});
test("clearing during generation prevents completion, persistence and debit; old epochs cannot start another request",async()=>{
  const f=await fixture();
  try{
    const user=await f.user(),input=aiBody(); gemini(f,{delay:300,text:"MUST_NOT_RETURN"});
    const pending=f.call("/ai",{user,method:"POST",body:input});
    for(let i=0;i<50;i++){
      if(await f.db.prepare("SELECT id FROM ai_requests WHERE user_id=? AND id=?").bind(user.id,input.requestId).first())break;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    assert.equal((await f.call("/conversations/t1-01",{user,method:"DELETE",body:{revision:0,epoch:0}})).status,200);
    assert.equal((await pending).status,409);
    assert.equal((await read(f,user,"/ai/"+input.requestId)).status,"deleted");
    assert.equal((await read(f,user,"/session")).entitlements.total,100);
    assert.equal((await f.call("/ai",{user,method:"POST",body:aiBody()})).status,409);
    assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM ai_requests WHERE user_id=?").bind(user.id).first()).n,1);
  }finally{await f.close();}
});
test("expired recovery bodies are inaccessible before cleanup; cleanup preserves transcripts and prevents repeat charges",async()=>{
  const f=await fixture();
  try{
    const user=await f.user(),input=aiBody(); gemini(f);
    await f.call("/ai",{user,method:"POST",body:input});
    await f.call("/conversations/t1-01",{user,method:"PUT",body:{revision:0,epoch:0,turns:[turn]}});
    await f.db.prepare("UPDATE ai_request_context SET body_expires_at=? WHERE user_id=?").bind(timestamp()-1,user.id).run();
    assert.equal((await read(f,user,"/ai/"+input.requestId)).status,"expired");
    assert.equal((await f.call("/ai",{user,method:"POST",body:input})).status,410);
    assert.equal((await(await f.call("/ai/"+input.requestId+"/cancel",{user,method:"POST",body:{}})).json()).status,"expired");
    await expireResponses({DB:f.db});
    assert.equal((await f.db.prepare("SELECT response FROM ai_requests WHERE user_id=?").bind(user.id).first()).response,null);
    assert.equal((await read(f,user,"/conversations/t1-01")).turns[0].answer,turn.answer);
    assert.equal((await read(f,user,"/session")).entitlements.total,99);
  }finally{await f.close();}
});
test("a completed write never adopts a later deletion epoch in its response",async()=>{
  const f=await fixture();
  try {
    const user=await f.user();
    await f.call("/conversations/t1-01",{user,method:"PUT",body:{revision:0,epoch:0,turns:[turn]}});
    const env={DB:{prepare(sql){return {bind(...values){
      const statement=f.db.prepare(sql).bind(...values);
      if (!sql.startsWith("UPDATE records SET data=")) return statement;
      return {async run(){
        const result=await statement.run();
        const cleared=await f.call("/conversations/t1-01",{user,method:"DELETE",body:{revision:2,epoch:0}});
        assert.equal(cleared.status,200);
        return result;
      }};
    }};}}};
    const request=new Request("https://staging.bigbungi.example/api/conversations/t1-01",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision:1,epoch:0,turns:[turn]})});
    const response=await(await recordRoute(request,env,user.id,"/conversations/t1-01")).json();
    assert.equal(response.epoch,0,"the stale client must detect the intervening clear when it retries");
    assert.equal((await read(f,user,"/conversations/t1-01")).epoch,1);
  }finally{await f.close();}
});
test("rollout migration removes unlinked recovery bodies without erasing transcripts or charging pending requests",async()=>{
  const f=await fixture();
  try {
    const user=await f.user();
    await f.call("/conversations/t1-01",{user,method:"PUT",body:{revision:0,epoch:0,turns:[turn]}});
    for (const sql of ["DROP TRIGGER erase_conversation_insert","DROP TRIGGER erase_conversation_update","DROP TABLE ai_request_context","DROP TABLE conversation_epochs"])
      await f.db.prepare(sql).run();
    const grant=(await f.db.prepare("SELECT id FROM credit_grants WHERE user_id=?").bind(user.id).first()).id;
    for (const id of ["legacy-success","legacy-pending"])
      await f.db.prepare("INSERT INTO ai_requests(user_id,id,fingerprint,status,grant_id,created_at,expires_at) VALUES(?,?,?,'pending',?,?,?)")
        .bind(user.id,id,"old-fingerprint",grant,timestamp(),timestamp()+120).run();
    await f.db.prepare("UPDATE ai_requests SET status='succeeded',response=? WHERE user_id=? AND id='legacy-success'").bind(JSON.stringify({text:"OLD_RECOVERY_COPY"}),user.id).run();
    const sql=(await readFile(new URL("../migrations/0005_ai_response_lifecycle.sql",import.meta.url),"utf8")).replace(/^\s*--.*$/gm,"");
    for(const statement of sql.match(/CREATE TRIGGER[\s\S]*?\nEND;|[^\s][^;]*;/g)) await f.db.prepare(statement).run();
    const rows=(await f.db.prepare("SELECT id,status,response FROM ai_requests WHERE user_id=?").bind(user.id).all()).results;
    assert.ok(rows.every(row=>row.response===null));
    assert.equal(rows.find(row=>row.id==="legacy-success").status,"succeeded");
    assert.equal(rows.find(row=>row.id==="legacy-pending").status,"cancelled");
    assert.equal((await read(f,user,"/session")).entitlements.total,99);
    assert.equal((await read(f,user,"/conversations/t1-01")).turns[0].answer,turn.answer);
    assert.equal((await read(f,user,"/ai/legacy-success")).status,"deleted");
  }finally{await f.close();}
});
