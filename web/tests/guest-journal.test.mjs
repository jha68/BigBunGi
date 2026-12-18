import { test } from "node:test";
import assert from "node:assert/strict";
import { learningDiff, applyLearningPatch, box, pathKey } from "../../shared/learning-patch.mjs";
import { initializeJournal, recordGuestChanges, guestCandidates, acknowledgeGuest, forgetDeletedAccount } from "../src/guest-journal.js";

test("viewing and starter restoration are not edits; field changes preserve untouched server notes and answers", () => {
  const empty = { drafts:{}, notes:{}, answers:{}, progress:{} };
  assert.deepEqual(learningDiff(empty, {...empty,selected:"t1-03"}),[]);
  const journal=initializeJournal(empty);
  recordGuestChanges(journal,learningDiff(empty,{...empty,drafts:{"t1-01":"edited"}},{"t1-01":"starter"}));
  assert.equal(guestCandidates(journal).length,1);
  recordGuestChanges(journal,learningDiff({...empty,drafts:{"t1-01":"edited"}},{...empty,drafts:{"t1-01":"starter"}}));
  assert.equal(guestCandidates(journal).length,0);
  const server={...empty,drafts:{"t1-01":"SERVER_CODE"},notes:{"t1-01":"KEEP_NOTE","t1-02":"ERASE_NOTE"},answers:{"t3-01":{a:"old",b:"KEEP_ANSWER"}}};
  const merged=applyLearningPatch(server,[
    {path:["drafts","t1-01"],after:box("GUEST_CODE")},
    {path:["notes","t1-02"],after:box("")},
    {path:["answers","t3-01","a"],after:box("changed")},
  ]);
  assert.equal(merged.notes["t1-01"],"KEEP_NOTE");
  assert.equal(merged.notes["t1-02"],"");
  assert.equal(merged.answers["t3-01"].b,"KEEP_ANSWER");
  assert.equal(merged.drafts["t1-01"],"GUEST_CODE");
  assert.equal(server.drafts["t1-01"],"SERVER_CODE");
});
test("legacy records require selection and acknowledgements preserve edits, undo and another field during upload", () => {
  const journal=initializeJournal({notes:{"t1-01":"legacy"}});
  assert.equal(guestCandidates(journal)[0].legacy,true);
  const path=["notes","t1-01"];
  recordGuestChanges(journal,[{path,before:box("legacy"),after:box("upload")}]);
  const batch={id:"batch-one",entries:structuredClone(guestCandidates(journal))};
  journal.pending=batch;
  recordGuestChanges(journal,[{path,before:box("upload"),after:box("legacy")},
    {path:["notes","t1-02"],before:box(""),after:box("new during upload")}]);
  acknowledgeGuest(journal,batch);
  assert.equal(guestCandidates(journal).length,2);
  const entry=journal.entries[pathKey(path)];
  assert.equal(entry.before.value,"upload");
  assert.equal(entry.after.value,"legacy");
  const next={id:"batch-two",entries:structuredClone(guestCandidates(journal))};
  journal.pending=next; acknowledgeGuest(journal,next);
  acknowledgeGuest(journal,batch);
  assert.equal(guestCandidates(journal).length,0,"old acknowledgement cannot resurrect already imported edits");
});
test("account deletion releases only its own pending import and preserves all guest edits", () => {
  const journal=initializeJournal({notes:{"t1-01":"before upload"}});
  const batch={id:"batch",userId:"A",entries:structuredClone(guestCandidates(journal))};
  journal.pending=batch;
  recordGuestChanges(journal,[{path:["notes","t1-01"],before:box("before upload"),after:box("during upload")}]);
  const entries=structuredClone(journal.entries);
  forgetDeletedAccount(journal,"B");
  assert.equal(journal.pending,batch);
  forgetDeletedAccount(journal,"A");
  assert.equal(journal.pending,null);
  acknowledgeGuest(journal,batch);
  assert.deepEqual(journal.entries,entries);
});
test("explicit removals and mock retry flags preserve other rounds and reject unsafe paths", () => {
  const state={notes:{"t1-01":"remove"},mockExam:{completed:{},retryMarks:{"2":["r02-01","r02-02"]},retryMarkTimes:{}}};
  const next=applyLearningPatch(state,[{path:["notes","t1-01"],after:box(undefined)},
    {path:["mockExam","retryMarks","2","r02-01"],after:box(undefined)}],100);
  assert.equal(next.notes["t1-01"],undefined);
  assert.deepEqual(next.mockExam.retryMarks["2"],["r02-02"]);
  for(const path of [["settings","apiKey"],["answers","t1-01","__proto__"],["selected"]])
    assert.throws(()=>applyLearningPatch(state,[{path,after:box("bad")}]),/항목/);
});
test("mock retries patch individual fields of the same attempt and require explicit selection of a different attempt", () => {
  const attempt={id:"attempt-one",round:2,startedAt:1,deadline:200,submittedAt:100,answers:{},code:{},files:{},
    retries:{"r02-01":{code:"old",answers:{a:"keep"}},"r02-02":{code:"keep other problem"}}};
  const before={mockExam:{completed:{2:attempt},retryMarks:{},retryMarkTimes:{}}};
  const journal=initializeJournal(before);
  const after=structuredClone(before);
  after.mockExam.completed[2].retries["r02-01"].code="edited";
  after.mockExam.completed[2].updatedAt=999;
  const changes=learningDiff(before,after);
  assert.equal(changes.length,1);
  recordGuestChanges(journal,changes);
  const merged=applyLearningPatch(before,changes);
  assert.equal(merged.mockExam.completed[2].retries["r02-01"].code,"edited");
  assert.equal(merged.mockExam.completed[2].retries["r02-01"].answers.a,"keep");
  assert.equal(merged.mockExam.completed[2].retries["r02-02"].code,"keep other problem");
  assert.throws(()=>applyLearningPatch({},changes),/응시 기록/);
  const base=journal.entries[pathKey(["mockExam","completed","2"])];
  const imported=applyLearningPatch({},[...changes,base]);
  assert.equal(imported.mockExam.completed[2].retries["r02-01"].code,"edited");
  assert.equal(imported.mockExam.completed[2].retries["r02-02"],undefined,"unselected legacy retry is not bundled with the attempt");
  for (const entry of Object.values(journal.entries)) { entry.before=entry.after; entry.legacy=false; }
  recordGuestChanges(journal,[{...changes[0],after:box("edited again")}]);
  assert.equal(guestCandidates(journal).length,2,"another account can explicitly select the already imported base attempt");
  const next=structuredClone(after);
  next.mockExam.completed[2]={...attempt,id:"attempt-two",retries:{}};
  recordGuestChanges(journal,learningDiff(after,next));
  assert.equal(guestCandidates(journal).length,1,"new attempt retires old retry candidates");
});
