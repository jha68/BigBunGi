import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareProduction } from "../prepare-production.mjs";

const id = "12345678-1234-1234-1234-123456789abc";
const name = "bigbungi-saas-production";
const vars = {
  CLOUDFLARE_ACCOUNT_ID: "account", CLOUDFLARE_API_TOKEN: "secret-token",
  GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret-google",
  SAAS_RELEASE_APPROVED: "true", SAAS_APP_ORIGIN: "https://bigbungi.com",
  SAAS_AI_ENABLED: "false", SAAS_PAYMENTS_ENABLED: "false",
};
function fakeApi(handler) {
  const calls = [];
  return {
    calls,
    fetcher: async (url, options) => {
      const path = new URL(url).pathname.replace("/client/v4/accounts/account", "");
      const call = { path, method: options.method, data: options.body && JSON.parse(options.body) };
      calls.push(call);
      const result = handler(call);
      return result instanceof Response ? result : Response.json({ success: true, result });
    },
  };
}

test("free beta checks approval, origin, provider flags and credentials before touching Cloudflare", async () => {
  for (const override of [
    { SAAS_RELEASE_APPROVED: "false" }, { SAAS_APP_ORIGIN: "https://other.example" },
    { CLOUDFLARE_API_TOKEN: "" }, { GOOGLE_CLIENT_SECRET: "" },
    { SAAS_AI_ENABLED: "true", GEMINI_API_KEY: "gemini" },
    { SAAS_PAYMENTS_ENABLED: "true" },
  ]) {
    const api = fakeApi(() => assert.fail("Cloudflare must not be contacted"));
    await assert.rejects(prepareProduction({ ...vars, ...override }, api));
    assert.equal(api.calls.length, 0);
  }
});

test("releases reuse production resources without choosing staging or personal databases", async () => {
  const api = fakeApi(({ path }) => path === "/d1/database"
    ? [{ name: "bigbungi-saas-staging", uuid: "wrong" }, { name, uuid: id }, { name: "bigbungi-sync", uuid: "wrong" }]
    : { name: name + "-runtime" });
  assert.equal(await prepareProduction(vars, api), id);
  assert.equal(api.calls.length, 2);
  assert.ok(api.calls.every((call) => call.method === "GET"));
});

test("free beta can enable the Workers AI binding using the existing production resources", async () => {
  const api = fakeApi(({ path }) => path === "/d1/database" ? [{ name, uuid: id }] : { name: name + "-runtime" });
  assert.equal(await prepareProduction({ ...vars, SAAS_AI_ENABLED: "true", SAAS_AI_PROVIDER: "workers-ai" }, api), id);
  assert.ok(api.calls.every(({ method }) => method === "GET"));
});

test("first release creates only the dedicated production database and missing runtime bucket", async () => {
  const api = fakeApi(({ path, method }) => {
    if (path === "/d1/database") return method === "GET" ? [] : { name, uuid: id };
    if (method === "GET") return new Response("missing", { status: 404 });
    return { name: name + "-runtime" };
  });
  assert.equal(await prepareProduction(vars, api), id);
  assert.deepEqual(api.calls.filter((call) => call.method === "POST"), [
    { path: "/d1/database", method: "POST", data: { name } },
    { path: "/r2/buckets", method: "POST", data: { name: name + "-runtime" } },
  ]);
});

test("permission failures never create a replacement bucket or disclose provider responses", async () => {
  const api = fakeApi(({ path }) => path === "/d1/database" ? [{ name, uuid: id }]
    : Response.json({ success: false, errors: [vars.CLOUDFLARE_API_TOKEN] }, { status: 403 }));
  await assert.rejects(prepareProduction(vars, api), (error) =>
    error.message.includes("HTTP 403") && !error.message.includes(vars.CLOUDFLARE_API_TOKEN));
  assert.ok(api.calls.every((call) => call.method === "GET"));
});

test("unexpected or ambiguous production databases stop the release", async () => {
  for (const result of [
    [{ name, uuid: "not-a-uuid" }], [{ name, uuid: id }, { name, uuid: id }],
  ]) {
    const api = fakeApi(() => result);
    await assert.rejects(prepareProduction(vars, api));
    assert.equal(api.calls.length, 1);
  }
});
