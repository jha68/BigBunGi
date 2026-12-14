import { fail, parseJsonObject, readJsonBytes } from "./common.mjs";

const encoder = new TextEncoder();
const validityMs = 5 * 60 * 1000;
export const validWebhookKey = key => typeof key === "string" && /^[0-9a-f]{64}$/i.test(key);

function rejectWebhook() {
  fail(401, "결제 알림을 확인할 수 없습니다.");
}

// https://docs.tosspayments.com/reference/using-api/webhook-events
// The transmission time (including its original offset) is part of the signed
// message. Parsing and re-serializing the JSON would change the signed bytes.
export async function verifiedWebhook(request, env) {
  const time = request.headers.get("tosspayments-webhook-transmission-time");
  const timestamp = Date.parse(time);
  if (!time || !/(?:Z|[+-]\d{2}:\d{2})$/.test(time) || !Number.isFinite(timestamp) ||
      Math.abs(Date.now() - timestamp) > validityMs) rejectWebhook();
  const signatures = (request.headers.get("tosspayments-webhook-signature") || "")
    .split(",").map(item => item.trim()).filter(item => /^v1:[A-Za-z0-9+/]{43}=$/.test(item));
  if (!signatures.length || signatures.length > 32) rejectWebhook();

  const raw = await readJsonBytes(request, 32768);
  const suffix = encoder.encode(":" + time);
  const message = new Uint8Array(raw.length + suffix.length);
  message.set(raw);
  message.set(suffix, raw.length);
  const tags = signatures.map(value => Uint8Array.from(atob(value.slice(3)), ch => ch.charCodeAt(0)));
  async function matches(secret) {
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    for (const tag of tags)
      if (await crypto.subtle.verify("HMAC", key, tag, message)) return true;
    return false;
  }

  const [payment, billing] = await Promise.all([
    matches(env.TOSS_PAYMENT_WEBHOOK_KEY), matches(env.TOSS_BILLING_WEBHOOK_KEY),
  ]);
  if (!payment && !billing) rejectWebhook();
  const event = parseJsonObject(raw);
  return {
    event,
    requireMerchant(product) {
      if (!(product === "ad_free" ? payment : billing)) rejectWebhook();
    },
  };
}
