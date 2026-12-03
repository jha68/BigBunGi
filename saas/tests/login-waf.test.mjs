import { test } from "node:test";
import assert from "node:assert/strict";
import { ensureLoginWaf } from "../login-waf.mjs";

const vars = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "test-token" };
const zone = { id: "b".repeat(32), name: "bigbungi.com", account: { id: vars.CLOUDFLARE_ACCOUNT_ID }, status: "active" };
const ruleset = { id: "c".repeat(32), phase: "http_ratelimit", kind: "zone" };
const path = `/zones/${zone.id}/rulesets`;

function mockWaf(entry = null) {
  const writes = [];
  return {
    writes,
    fetcher: async (url, { method, body }) => {
      const target = new URL(url);
      const endpoint = target.pathname.replace("/client/v4", "");
      const ok = (result) => Response.json({ success: true, result });
      if (method === "GET" && endpoint === "/zones") {
        assert.equal(target.searchParams.get("name"), zone.name);
        assert.equal(target.searchParams.get("account.id"), zone.account.id);
        return ok([zone]);
      }
      if (method === "GET" && endpoint === `${path}/phases/http_ratelimit/entrypoint`)
        return entry ? ok(entry) : new Response(null, { status: 404 });

      assert.equal(method, "POST");
      const data = JSON.parse(body);
      writes.push({ endpoint, data });
      if (endpoint === path && entry === null) entry = { ...ruleset, rules: data.rules };
      else if (endpoint === `${path}/${ruleset.id}/rules` && entry) entry.rules.push(data);
      else assert.fail("Unexpected WAF mutation");
      return ok(entry);
    },
  };
}

test("the free-compatible login rule is created and verified only once", async () => {
  const mock = mockWaf();
  await ensureLoginWaf(vars, mock);
  await ensureLoginWaf(vars, mock);
  assert.equal(mock.writes.length, 1);
  const { endpoint, data } = mock.writes[0];
  assert.equal(endpoint, path);
  assert.equal(data.phase, "http_ratelimit");
  assert.equal(data.kind, "zone");
  assert.equal(data.rules.length, 1);
  const [rule] = data.rules;
  assert.equal(rule.expression, 'http.request.uri.path eq "/api/auth/google"');
  assert.equal(rule.action, "block");
  assert.equal(rule.enabled, true);
  assert.deepEqual(rule.ratelimit, {
    characteristics: ["cf.colo.id", "ip.src"], period: 10,
    requests_per_period: 30, mitigation_timeout: 10,
  });
});

test("existing zone rules and manually changed login settings are preserved", async () => {
  const existingRule = { ref: "other-service", expression: 'http.request.uri.path eq "/other"' };
  const entry = { ...ruleset, rules: [existingRule] };
  const mock = mockWaf(entry);
  await ensureLoginWaf(vars, mock);
  assert.equal(mock.writes[0].endpoint, `${path}/${ruleset.id}/rules`);
  assert.deepEqual(entry.rules[0], existingRule);

  entry.rules[1].enabled = false;
  await assert.rejects(ensureLoginWaf(vars, mock), /existing Google login WAF rule/);
  assert.equal(mock.writes.length, 1);
  assert.equal(entry.rules[1].enabled, false);
});

test("WAF permission failures stop before any write and omit provider data", async () => {
  const methods = [];
  const fetcher = async (url, { method }) => {
    methods.push(method);
    return new URL(url).pathname.endsWith("/zones")
      ? Response.json({ success: true, result: [zone] })
      : Response.json({ success: false, errors: [vars.CLOUDFLARE_API_TOKEN] }, { status: 403 });
  };
  await assert.rejects(ensureLoginWaf(vars, { fetcher }), (error) =>
    error.message.includes("HTTP 403") && error.message.includes("Zone WAF Write") &&
    !error.message.includes(vars.CLOUDFLARE_API_TOKEN));
  assert.deepEqual(methods, ["GET", "GET"]);
});
