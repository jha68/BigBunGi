import assert from "node:assert/strict";
import test from "node:test";
import { AI_BETA_POLICY, aiBalance, aiExhausted } from "../src/ai-quota.js";

test("the free beta displays both limits and reports the server balance", () => {
  assert.match(AI_BETA_POLICY, /질문과 노트 생성을 합쳐 계정당 총 100회/);
  assert.match(AI_BETA_POLICY, /10분에 최대 10회/);
  assert.match(aiBalance(), /계정당 총 100회/);
  assert.match(aiBalance(3), /100회 중 3회 남음/);
  assert.match(aiBalance(0), /100회 중 0회 남음/);
});

test("an in-flight reservation for the final use does not lock the account", () => {
  assert.equal(aiExhausted(null), false);
  assert.equal(aiExhausted({ used: 99, total: 0 }), false);
  assert.equal(aiExhausted({ used: 100, total: 0 }), true);
});
