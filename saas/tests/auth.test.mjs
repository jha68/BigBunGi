import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { fixture, origin, hash, timestamp, aiBody } from "./helpers.mjs";
import { AI_TRANSFER_VERSION, POLICY_VERSION } from "../../shared/service-policy.mjs";
let f;
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: "google-test-key",
  alg: "RS256",
  use: "sig",
};
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
function token(claims) {
  const data = encode({ kid: jwk.kid, alg: "RS256" }) + "." + encode(claims);
  return (
    data +
    "." +
    sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")
  );
}
before(async () => {
  f = await fixture();
  f.mock
    .get("https://www.googleapis.com")
    .intercept({ path: "/oauth2/v3/certs" })
    .reply(200, { keys: [jwk] })
    .persist();
});
after(async () => {
  await f?.close();
});
async function start() {
  const response = await f.call("/auth/google", { method: "POST", body: {
    termsVersion: POLICY_VERSION, privacyVersion: POLICY_VERSION, ageConfirmed: true,
  }});
  assert.equal(response.status, 200);
  const url = new URL((await response.json()).url);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(
    url.searchParams.get("redirect_uri"),
    origin + "/api/auth/google/callback",
  );
  return {
    state: url.searchParams.get("state"),
    nonce: url.searchParams.get("nonce"),
    cookie: response.headers.get("set-cookie").split(";")[0],
  };
}
async function finish(started, override = {}) {
  const claims = {
    iss: "https://accounts.google.com",
    aud: f.bindings.GOOGLE_CLIENT_ID,
    sub: "google-account-A",
    email: "verified@example.com",
    email_verified: true,
    name: "Account A",
    exp: timestamp() + 3600,
    iat: timestamp(),
    nonce: started.nonce,
    ...override,
  };
  f.mock
    .get("https://oauth2.googleapis.com")
    .intercept({ path: "/token", method: "POST" })
    .reply(200, async (options) => {
      assert.ok(
        new URLSearchParams(await new Response(options.body).text()).get(
          "code_verifier",
        )?.length > 40,
      );
      return JSON.stringify({ id_token: token(claims) });
    });
  return f.call(
    "/auth/google/callback?state=" + started.state + "&code=google-auth-code",
    { cookie: started.cookie, redirect: "manual" },
  );
}
test("signed Google identity, PKCE and one-time state create secure sessions and exactly one signup grant", async () => {
  const started = await start(),
    response = await finish(started);
  assert.equal(response.status, 302, await response.clone().text());
  const cookies = response.headers.getSetCookie();
  const sessionCookie = cookies.find((x) =>
    x.startsWith("__Host-bigbungi-saas="),
  );
  for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"])
    assert.ok(sessionCookie.includes(part));
  const result = await (
    await f.call("/session", { cookie: sessionCookie.split(";")[0] })
  ).json();
  assert.equal(result.entitlements.total, 100);
  assert.equal(result.user.email, "verified@example.com");
  const stored = await f.db
    .prepare("SELECT token_hash FROM sessions WHERE user_id=?")
    .bind(result.user.id)
    .first();
  assert.equal(
    stored.token_hash,
    hash(sessionCookie.split(";")[0].split("=")[1]),
  );
  assert.equal(
    (
      await f.call(
        "/auth/google/callback?state=" + started.state + "&code=replay",
        { cookie: started.cookie, redirect: "manual" },
      )
    ).headers.get("location"),
    origin + "/auth/error?reason=expired",
  );
  assert.equal((await finish(await start())).status, 302);
  const agreement = await f.db.prepare("SELECT * FROM account_agreements WHERE user_id=?").bind(result.user.id).first();
  assert.equal(agreement.terms_version, POLICY_VERSION);
  assert.equal(agreement.privacy_version, POLICY_VERSION);
  assert.ok(agreement.accepted_at > 0);
  assert.equal(
    (
      await f.db
        .prepare("SELECT COUNT(*) n FROM credit_grants WHERE user_id=?")
        .bind(result.user.id)
        .first()
    ).n,
    1,
  );
});
test("wrong nonce, issuer, audience, unverified email and expired identity tokens are rejected", async () => {
  for (const override of [
    { nonce: "wrong" },
    { iss: "https://evil.example" },
    { aud: "other-client" },
    { email_verified: false },
    { exp: timestamp() - 1 },
  ])
    assert.equal((await finish(await start(), override)).headers.get("location"), origin + "/auth/error?reason=expired");
});
test("state without browser cookie and expired sessions do not authenticate", async () => {
  const started = await start();
  assert.equal(
    (
      await f.call(
        "/auth/google/callback?state=" + started.state + "&code=bad",
        { redirect: "manual" },
      )
    ).headers.get("location"),
    origin + "/auth/error?reason=expired",
  );
  const user = await f.user();
  await f.db
    .prepare("UPDATE sessions SET expires_at=0 WHERE user_id=?")
    .bind(user.id)
    .run();
  assert.equal((await (await f.call("/session", { user })).json()).user, null);
});
test("OAuth cannot start without current terms and age confirmation; GET only opens signup", async () => {
  const direct = await f.call("/auth/google", { redirect: "manual" });
  assert.equal(direct.headers.get("location"), origin + "/start");
  for (const body of [{}, { termsVersion: "old", privacyVersion: POLICY_VERSION, ageConfirmed: true },
    { termsVersion: POLICY_VERSION, privacyVersion: POLICY_VERSION, ageConfirmed: false }]) {
    const response = await f.call("/auth/google", { method: "POST", body });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("set-cookie"), null);
  }
});
test("the login limit rejects a repeated request before writing records and keeps IPs independent", async () => {
  const limited = await fixture({}, {
    ratelimits: { GOOGLE_LOGIN_LIMITER: { namespace_id: "1652078101", simple: { limit: 1, period: 10 } } },
  });
  try {
    const begin = (ip) => limited.call("/auth/google", {
      method: "POST",
      headers: { "CF-Connecting-IP": ip },
      body: { termsVersion: POLICY_VERSION, privacyVersion: POLICY_VERSION, ageConfirmed: true },
    });
    assert.equal((await begin("192.0.2.10")).status, 200);
    const blocked = await begin("192.0.2.10");
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("retry-after"), "10");
    assert.equal(blocked.headers.get("set-cookie"), null);
    for (const table of ["oauth_states", "oauth_agreements"])
      assert.equal((await limited.db.prepare(`SELECT COUNT(*) n FROM ${table}`).first()).n, 1);
    assert.equal((await begin("192.0.2.11")).status, 200);
    assert.equal((await limited.call("/session")).status, 200);
  } finally {
    await limited.close();
  }
});

test("OAuth expiry is enforced at callback and scheduled cleanup preserves fresh requests", async () => {
  const expired = await start();
  const expiredId = hash(expired.state);
  for (const table of ["oauth_states", "oauth_agreements"])
    await f.db.prepare(`UPDATE ${table} SET expires_at=? WHERE state_hash=?`).bind(timestamp() - 1, expiredId).run();

  const fresh = await start();
  assert.ok(await f.db.prepare("SELECT state_hash FROM oauth_states WHERE state_hash=?").bind(expiredId).first());
  const response = await f.call("/auth/google/callback?state=" + expired.state + "&code=expired", {
    cookie: expired.cookie, redirect: "manual",
  });
  assert.equal(response.headers.get("location"), origin + "/auth/error?reason=expired");

  const worker = await f.mf.getWorker();
  await worker.scheduled({ cron: "*/15 * * * *" });
  for (const table of ["oauth_states", "oauth_agreements"]) {
    const lookup = (id) => f.db.prepare(`SELECT state_hash FROM ${table} WHERE state_hash=?`).bind(id).first();
    assert.equal(await lookup(expiredId), null);
    assert.ok(await lookup(hash(fresh.state)));
  }
});

test("cancelled OAuth returns a recoverable page and consumes the state without creating an account", async () => {
  const usersBefore = (await f.db.prepare("SELECT COUNT(*) n FROM users").first()).n;
  const initial = await start();
  const response = await f.call("/auth/google/callback?state=" + initial.state + "&error=access_denied", { cookie: initial.cookie, redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), origin + "/auth/error?reason=cancelled");
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal(await f.db.prepare("SELECT state_hash FROM oauth_states WHERE state_hash=?").bind(hash(initial.state)).first(), null);
  assert.equal(await f.db.prepare("SELECT state_hash FROM oauth_agreements WHERE state_hash=?").bind(hash(initial.state)).first(), null);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM users").first()).n, usersBefore);
});

test("rejoining after deletion restores usage and cooldown only for the verified Google subject", async () => {
  const sub = "rejoining-user";
  const signIn = async () => {
    const callback = await finish(await start(), { sub });
    const cookie = callback.headers.getSetCookie().find(x => x.startsWith("__Host-bigbungi-saas=")).split(";")[0];
    const { user, entitlements } = await (await f.call("/session", { cookie })).json();
    return { ...user, cookie, entitlements };
  };
  const remove = async user => {
    const response = await f.call("/account", { method: "DELETE", user, body: { confirmation: user.email } });
    assert.equal(response.status, 200);
  };
  const user = await signIn();
  await f.db.prepare("UPDATE credit_grants SET remaining=12 WHERE user_id=?").bind(user.id).run();
  await f.db.prepare("INSERT INTO ai_requests VALUES(?,?,'mock','failed',NULL,NULL,unixepoch(),0)").bind(user.id, "last-request").run();
  await remove(user);
  const data = await f.db.prepare("SELECT * FROM ai_beta_deletions").first();
  assert.equal(data.used, 88);
  assert.ok(data.expires_at > timestamp() + 29 * 86400);
  for (const value of [user.email, user.id, sub]) assert.ok(!JSON.stringify(data).includes(value));
  const next = await signIn();
  assert.notEqual(next.id, user.id);
  assert.equal(next.entitlements.total, 12);
  assert.equal((await f.db.prepare("SELECT * FROM ai_beta_deletions").first()), null);
  assert.equal((await f.call("/ai-consent", {
    method: "POST", user: next, body: { provider: "gemini", version: AI_TRANSFER_VERSION, agreed: true },
  })).status, 200);
  assert.equal((await f.call("/ai", { method: "POST", user: next, body: aiBody() })).status, 429);
  await remove(next);
  assert.equal((await signIn()).entitlements.total, 12);
  assert.equal((await f.db.prepare("SELECT last_request FROM ai_rejoin_cooldowns").first()).last_request, data.last_request);
});
