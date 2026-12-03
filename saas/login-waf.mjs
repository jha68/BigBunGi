import { GOOGLE_LOGIN_PATH, GOOGLE_LOGIN_RATE } from "./login-rate-limit.mjs";

const zoneName = "bigbungi.com";
const phase = "http_ratelimit";
const expression = `http.request.uri.path eq "${GOOGLE_LOGIN_PATH}"`;
const loginRule = {
  ref: "bigbungi_google_login",
  description: "BigBunGi Google login rate limit",
  expression,
  action: "block",
  enabled: true,
  ratelimit: {
    characteristics: ["cf.colo.id", "ip.src"],
    period: GOOGLE_LOGIN_RATE.period,
    requests_per_period: GOOGLE_LOGIN_RATE.limit,
    mitigation_timeout: GOOGLE_LOGIN_RATE.period,
  },
};
const validId = (id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

function hasLoginRule(entry) {
  const rule = entry?.rules?.find((rule) =>
    rule.ref === loginRule.ref || rule.expression === expression ||
    rule.expression === `(${expression})`,
  );
  if (!rule) return false;
  const limit = rule.ratelimit;
  if (rule.enabled !== true || rule.action !== "block" ||
      ![expression, `(${expression})`].includes(rule.expression) ||
      limit?.period !== loginRule.ratelimit.period ||
      limit.requests_per_period !== loginRule.ratelimit.requests_per_period ||
      limit.mitigation_timeout !== loginRule.ratelimit.mitigation_timeout ||
      limit.characteristics?.length !== loginRule.ratelimit.characteristics.length ||
      !loginRule.ratelimit.characteristics.every((key) => limit.characteristics.includes(key))) {
    throw new Error("An existing Google login WAF rule has different settings. Review it in Cloudflare.");
  }
  return true;
}

export async function ensureLoginWaf(vars, { fetcher = fetch } = {}) {
  async function api(path, operation, { data, allowMissing = false } = {}) {
    let response;
    try {
      response = await fetcher("https://api.cloudflare.com/client/v4" + path, {
        method: data === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${vars.CLOUDFLARE_API_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error(`Cloudflare could not ${operation}.`);
    }
    if (allowMissing && response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success !== true) {
      const detail = [401, 403].includes(response.status)
        ? " Check Zone Read and Zone WAF Write permissions for bigbungi.com."
        : " Check the zone's existing rate limiting rules and plan limit.";
      throw new Error(`Cloudflare could not ${operation} (HTTP ${response.status}).${detail}`);
    }
    return payload.result;
  }

  const query = new URLSearchParams({
    name: zoneName,
    "account.id": vars.CLOUDFLARE_ACCOUNT_ID,
    status: "active",
  });
  const zones = await api("/zones?" + query, "find the production zone");
  if (!Array.isArray(zones) || zones.length !== 1 ||
      zones[0].name !== zoneName || zones[0].account?.id !== vars.CLOUDFLARE_ACCOUNT_ID ||
      zones[0].status !== "active" || !validId(zones[0].id))
    throw new Error("Cloudflare did not return the active bigbungi.com zone in the deployment account.");

  const rulesets = `/zones/${zones[0].id}/rulesets`;
  const entrypoint = `${rulesets}/phases/${phase}/entrypoint`;
  const entry = await api(entrypoint, "read the login WAF ruleset", { allowMissing: true });
  if (hasLoginRule(entry)) return;

  if (entry !== null) {
    if (entry?.kind !== "zone" || entry.phase !== phase || !validId(entry.id))
      throw new Error("Cloudflare returned an unexpected rate limiting ruleset.");
    await api(`${rulesets}/${entry.id}/rules`, "add the login WAF rule", { data: loginRule });
  } else {
    await api(rulesets, "create the login WAF ruleset", {
      data: { kind: "zone", phase, name: "BigBunGi rate limiting", rules: [loginRule] },
    });
  }
  if (!hasLoginRule(await api(entrypoint, "verify the login WAF ruleset")))
    throw new Error("Cloudflare did not return the enabled Google login WAF rule after setup.");
}
