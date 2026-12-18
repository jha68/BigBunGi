import { restoreUsage } from "./beta-quota.mjs";
import {
  now,
  uuid,
  sha256,
  stmt,
  fail,
  cookie,
  cookieValue,
  redirect,
  json,
} from "./common.mjs";
import { POLICY_VERSION } from "../shared/service-policy.mjs";
const SESSION = "__Host-bigbungi-saas";
const STATE = "__Host-bigbungi-oauth";
export const sessionCookie = (value, age) => cookie(SESSION, value, age);
export const clearOAuthCookie = () => cookie(STATE, "", 0);
const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
const decode = (value) =>
  Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (x) =>
    x.charCodeAt(0),
  );
export async function session(request, env) {
  const token = cookieValue(request, SESSION);
  if (!token) return null;
  return stmt(
    env,
    "SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?",
    await sha256(token),
    now(),
  ).first();
}
export async function login(env, agreement) {
  if (agreement?.termsVersion !== POLICY_VERSION || agreement?.privacyVersion !== POLICY_VERSION || agreement?.ageConfirmed !== true)
    fail(400, "가입 안내에서 최신 이용약관과 개인정보 안내를 확인해 주세요.");
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
    fail(
      503,
      "Google 로그인 설정을 준비 중입니다. 무료 학습은 계속 이용할 수 있습니다.",
    );
  const state = uuid(),
    verifier = uuid() + uuid(),
    nonce = uuid();
  const stateHash = await sha256(state), acceptedAt = now();
  await env.DB.batch([
    stmt(env, "INSERT INTO oauth_states(state_hash,verifier,nonce,expires_at) VALUES (?,?,?,?)",
      stateHash, verifier, nonce, acceptedAt + 600),
    stmt(env, "INSERT INTO oauth_agreements VALUES (?,?,?,?,?)",
      stateHash, POLICY_VERSION, POLICY_VERSION, acceptedAt, acceptedAt + 600),
  ]);
  const challenge = b64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.APP_ORIGIN + "/api/auth/google/callback",
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return json({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + params }, 200, {
    "Set-Cookie": cookie(STATE, state, 600),
  });
}
export async function verifyIdToken(token, env, nonce) {
  try {
    const [header64, payload64, signature, extra] = token.split(".");
    if (extra) throw new Error();
    const header = JSON.parse(new TextDecoder().decode(decode(header64)));
    const claims = JSON.parse(new TextDecoder().decode(decode(payload64)));
    if (header.alg !== "RS256" || !header.kid) throw new Error();
    const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error();
    const jwk = (await response.json()).keys.find(
      (x) =>
        x.kid === header.kid &&
        x.kty === "RSA" &&
        (!x.alg || x.alg === "RS256"),
    );
    if (!jwk) throw new Error();
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (
      !(await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        key,
        decode(signature),
        new TextEncoder().encode(header64 + "." + payload64),
      ))
    )
      throw new Error();
    if (
      !["https://accounts.google.com", "accounts.google.com"].includes(
        claims.iss,
      ) ||
      claims.aud !== env.GOOGLE_CLIENT_ID ||
      (claims.azp && claims.azp !== env.GOOGLE_CLIENT_ID) ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= now() ||
      !Number.isFinite(claims.iat) ||
      claims.iat > now() + 60 ||
      claims.nonce !== nonce ||
      typeof claims.sub !== "string" ||
      !claims.sub ||
      claims.email_verified !== true ||
      typeof claims.email !== "string"
    )
      throw new Error();
    return claims;
  } catch {
    fail(401, "Google 계정을 확인하지 못했습니다. 다시 로그인해 주세요.");
  }
}
export async function callback(request, env) {
  const url = new URL(request.url),
    state = url.searchParams.get("state");
  if (!state || state !== cookieValue(request, STATE))
    fail(401, "로그인 요청이 만료됐습니다.");
  const record = await stmt(
    env,
    "DELETE FROM oauth_states WHERE state_hash=? AND expires_at>? RETURNING *",
    await sha256(state),
    now(),
  ).first();
  const agreement = record && await stmt(env,
    "DELETE FROM oauth_agreements WHERE state_hash=? AND expires_at>? RETURNING *",
    await sha256(state), now()).first();
  if (!record || !agreement || agreement.terms_version !== POLICY_VERSION || agreement.privacy_version !== POLICY_VERSION || !agreement.accepted_at || !url.searchParams.get("code"))
    fail(401, "로그인 요청을 다시 시작해 주세요.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      code: url.searchParams.get("code"),
      code_verifier: record.verifier,
      grant_type: "authorization_code",
      redirect_uri: env.APP_ORIGIN + "/api/auth/google/callback",
    }),
  });
  if (!response.ok) fail(401, "Google 로그인을 완료하지 못했습니다.");
  const claims = await verifyIdToken(
    (await response.json()).id_token,
    env,
    record.nonce,
  );
  const token = uuid() + uuid();
  const previous = cookieValue(request, SESSION);
  await env.DB.batch([
    stmt(env,
      "INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,name=excluded.name",
      uuid(), claims.sub, claims.email, String(claims.name || "").slice(0, 120), now()),
    ...await restoreUsage(env, claims.sub),
    stmt(env,
      "INSERT OR IGNORE INTO account_agreements(user_id,terms_version,privacy_version,accepted_at) SELECT id,?,?,? FROM users WHERE google_sub=?",
      agreement.terms_version, agreement.privacy_version, agreement.accepted_at, claims.sub),
    stmt(
      env,
      "DELETE FROM sessions WHERE expires_at<=? OR token_hash=?",
      now(),
      await sha256(previous || ""),
    ),
    stmt(
      env,
      "INSERT INTO sessions SELECT ?,id,? FROM users WHERE google_sub=?",
      await sha256(token),
      now() + 30 * 86400,
      claims.sub,
    ),
  ]);
  return redirect(env.APP_ORIGIN + "/", [
    cookie(SESSION, token, 30 * 86400),
    cookie(STATE, "", 0),
  ]);
}
export async function logout(request, env) {
  await stmt(
    env,
    "DELETE FROM sessions WHERE token_hash=?",
    await sha256(cookieValue(request, SESSION) || ""),
  ).run();
  return cookie(SESSION, "", 0);
}
