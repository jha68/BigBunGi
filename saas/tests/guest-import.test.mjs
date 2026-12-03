import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, state } from "./helpers.mjs";
import { box } from "../../shared/learning-patch.mjs";
const change=(id,value)=>({path:["notes",id],after:box(value)});
test("guest import patches only selected fields; replay after a lost response never re-applies older content", async()=>{
  const f=await fixture();
  try {
    const user=await f.user(),other=await f.user();
    await f.call("/state",{user,method:"PUT",body:{revision:0,state:{...state,notes:{"t1-01":"KEEP","t1-02":"erase"}}}});
    const request={importId:"import-request-one",revision:1,changes:[{path:["drafts","t1-01"],after:box("GUEST")},change("t1-02","")]};
    assert.equal((await f.call("/state/import",{user,cookie:other.cookie,method:"POST",body:request})).status,409);
    const responses=await Promise.all([1,2].map(()=>f.call("/state/import",{user,method:"POST",body:request})));
    for(const response of responses) assert.equal(response.status,200,await response.clone().text());
    let saved=await(await f.call("/state",{user})).json();
    assert.equal(saved.state.notes["t1-01"],"KEEP"); assert.equal(saved.state.notes["t1-02"],"");
    assert.equal(saved.state.drafts["t1-01"],"GUEST");
    saved.state.drafts["t1-01"]="LATER_SERVER_EDIT";
    await f.call("/state",{user,method:"PUT",body:saved});
    assert.equal((await(await f.call("/state/import",{user,method:"POST",body:request})).json()).replayed,true);
    assert.equal((await(await f.call("/state",{user})).json()).state.drafts["t1-01"],"LATER_SERVER_EDIT");
    assert.equal((await f.call("/state/import",{user,method:"POST",body:{...request,changes:[change("t1-01","different")]}})).status,409);
    const receipt=await f.db.prepare("SELECT * FROM guest_imports WHERE user_id=?").bind(user.id).first();
    assert.equal(receipt.applied,1); assert.ok(!JSON.stringify(receipt).includes("GUEST"));
  }finally{await f.close();}
});
test("concurrent imports and state saves enforce a single revision; invalid patches leave no receipt",async()=>{
  const f=await fixture();
  try{
    const user=await f.user();
    const results=await Promise.all(["one","two"].map(id=>f.call("/state/import",{user,method:"POST",body:{importId:"concurrent-"+id,revision:0,changes:[change("t1-01",id)]}})));
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM guest_imports").first()).n,1);
    const bad=await f.call("/state/import",{user,method:"POST",body:{importId:"malicious-fields",revision:1,changes:[{path:["users","email"],after:box("no")} ]}});
    assert.equal(bad.status,400);
    assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM guest_imports").first()).n,1);
    assert.equal((await f.call("/state",{user,method:"PUT",body:{revision:0,state}})).status,409);
  }finally{await f.close();}
});
test("mock retry import preserves the account's other questions and rejects a different submitted attempt",async()=>{
  const f=await fixture();
  try {
    const user=await f.user();
    const attempt={id:"shared-attempt",round:2,startedAt:1,deadline:20,submittedAt:10,answers:{},code:{},files:{},
      retries:{"r02-01":{code:"old",answers:{a:"KEEP"}},"r02-02":{code:"KEEP_OTHER"}}};
    await f.call("/state",{user,method:"PUT",body:{revision:0,state:{...state,mockExam:{completed:{2:attempt},retryMarks:{},retryMarkTimes:{}}}}});
    const input={importId:"retry-field-import",revision:1,changes:[{path:["mockExam","retries","2",attempt.id,"r02-01","code"],after:box("edited")}]};
    assert.equal((await f.call("/state/import",{user,method:"POST",body:input})).status,200);
    const saved=(await(await f.call("/state",{user})).json()).state.mockExam.completed[2];
    assert.equal(saved.retries["r02-01"].code,"edited");
    assert.equal(saved.retries["r02-01"].answers.a,"KEEP");
    assert.equal(saved.retries["r02-02"].code,"KEEP_OTHER");
    input.importId="different-attempt";input.revision=2;input.changes[0].path[3]="another-attempt";
    assert.equal((await f.call("/state/import",{user,method:"POST",body:input})).status,400);
  } finally { await f.close(); }
});
