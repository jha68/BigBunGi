import { now, stmt, fail, json, body, redirect, requireAccount } from "./common.mjs";
import { session, login, callback, logout, clearOAuthCookie } from "./auth.mjs";
import { deleteAccount } from "./account.mjs";
import { entitlements, generate, cancelAI } from "./credits.mjs";
import { recordRoute, importOwner } from "./records.mjs";
import { billingRoute, webhook, renewSubscriptions } from "./billing.mjs";
import { features, paymentsEnabled } from "./features.mjs";
import { GOOGLE_LOGIN_PATH, GOOGLE_LOGIN_RATE } from "./login-rate-limit.mjs";
import largeAssets from "./generated/r2-manifest.json";

export default {
  async fetch(request, env) {
    const url = new URL(request.url),
      path = url.pathname;
    try {
      if (path === "/api" || path.startsWith("/api/")) {
        if (url.origin !== env.APP_ORIGIN)
          fail(403, "등록된 서비스 주소를 이용해 주세요.");
        if (
          !["GET", "HEAD"].includes(request.method) &&
          path !== "/api/billing/webhook" &&
          request.headers.get("Origin") !== env.APP_ORIGIN
        )
          fail(403, "다른 사이트에서 요청할 수 없습니다.");
        if (path === "/api/health" && request.method === "GET")
          return json({
            ok: true,
            environment: env.ENVIRONMENT,
            payments: paymentsEnabled(env) ? env.PAYMENTS_MODE : "disabled",
            features: features(env),
          });
        if (path === GOOGLE_LOGIN_PATH && request.method === "GET")
          return redirect(env.APP_ORIGIN + "/start");
        if (path === GOOGLE_LOGIN_PATH && request.method === "POST") {
          const ip = request.headers.get("CF-Connecting-IP") || "unknown";
          const { success } = await env.GOOGLE_LOGIN_LIMITER.limit({
            key: `bigbungi:google-login:${ip}`,
          });
          if (!success)
            return json(
              { error: "로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요." },
              429,
              { "Retry-After": String(GOOGLE_LOGIN_RATE.period) },
            );
          return await login(env, await body(request, 4096));
        }
        if (path === "/api/auth/google/callback" && request.method === "GET")
          return await callback(request, env);
        if (path === "/api/billing/webhook" && request.method === "POST")
          return await webhook(request, env);
        const user = await session(request, env);
        if (path === "/api/session" && request.method === "GET")
          return json({
            user: user
              ? { id: user.id, name: user.name, email: user.email }
              : null,
            entitlements: user ? await entitlements(env, user.id) : null,
            testMode: env.PAYMENTS_MODE !== "live",
            features: features(env),
          });
        requireAccount(request, user);
        if (path === "/api/account" && request.method === "DELETE")
          return await deleteAccount(request, env, user);
        if (path === "/api/logout" && request.method === "POST")
          return json({ ok: true }, 200, {
            "Set-Cookie": await logout(request, env),
          });
        if (path === "/api/ai" && request.method === "POST")
          return await generate(request, env, user.id);
        const aiResult = /^\/api\/ai\/([a-zA-Z0-9_-]{8,120})$/.exec(path);
        if (aiResult && request.method === "GET") {
          const saved = await stmt(
            env,
            "SELECT status,response,expires_at FROM ai_requests WHERE user_id=? AND id=?",
            user.id,
            aiResult[1],
          ).first();
          const cancelled =
            !saved &&
            (await stmt(
              env,
              "SELECT id FROM ai_cancellations WHERE user_id=? AND id=?",
              user.id,
              aiResult[1],
            ).first());
          return json({
            status:
              saved?.status === "pending" && saved.expires_at <= now()
                ? "failed"
                : saved?.status || (cancelled ? "cancelled" : "new"),
            ...(saved?.status === "succeeded"
              ? JSON.parse(saved.response)
              : {}),
          });
        }
        const cancel = /^\/api\/ai\/([a-zA-Z0-9_-]+)\/cancel$/.exec(path);
        if (cancel && request.method === "POST")
          return await cancelAI(env, user.id, cancel[1]);
        if (path === "/api/migration/owner" && request.method === "POST")
          return await importOwner(env, user);
        const response =
          (await recordRoute(request, env, user.id, path.slice(4))) ||
          (await billingRoute(request, env, user, path.slice(4)));
        return response || json({ error: "API를 찾을 수 없습니다." }, 404);
      }
      const asset = largeAssets[path];
      if (asset) {
        if (!["GET", "HEAD"].includes(request.method))
          return new Response(null, { status: 405 });
        const object = await env.PYODIDE_R2.get(asset.key);
        if (!object || object.size !== asset.size)
          return new Response("Runtime asset unavailable", { status: 503 });
        return new Response(request.method === "HEAD" ? null : object.body, {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(asset.size),
            ETag: '"' + asset.sha256 + '"',
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      return await env.ASSETS.fetch(request);
    } catch (error) {
      if (path === "/api/auth/google/callback") {
        const reason = url.searchParams.get("error") === "access_denied"
          ? "cancelled" : error.status === 401 ? "expired" : "failed";
        return redirect(env.APP_ORIGIN + "/auth/error?reason=" + reason, [clearOAuthCookie()]);
      }
      // Never return provider payloads, credentials, tokens, or SQL diagnostics.
      return json(
        {
          error: error.status
            ? error.message
            : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
        },
        error.status || 500,
      );
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        await env.DB.batch([
          stmt(env, "DELETE FROM sessions WHERE expires_at<=?", now()),
          stmt(env, "DELETE FROM oauth_states WHERE expires_at<=?", now()),
          stmt(env, "DELETE FROM oauth_agreements WHERE expires_at<=?", now()),
          stmt(env, "DELETE FROM deleted_accounts WHERE deleted_at<?", now() - 30 * 86400),
          stmt(
            env,
            "UPDATE ai_requests SET status='failed' WHERE status='pending' AND expires_at<=?",
            now(),
          ),
        ]);
        const results = await renewSubscriptions(env);
        if (results.some((x) => x.status === "needs_reconciliation"))
          console.error(
            "Subscription reconciliation required; inspect pending orders.",
          );
      })(),
    );
  },
};
