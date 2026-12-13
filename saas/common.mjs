export const now = () => Math.floor(Date.now() / 1000);
export const uuid = () => crypto.randomUUID();
export const sha256 = async (value) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  ]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
export const stmt = (env, sql, ...values) =>
  env.DB.prepare(sql).bind(...values);
export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
export function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
export async function body(request, limit = 1024 * 1024) {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json")
    fail(415, "JSON 요청이 필요합니다.");
  if (+request.headers.get("content-length") > limit)
    fail(413, "요청이 너무 큽니다.");
  const reader = request.body?.getReader();
  if (!reader) fail(400, "요청 본문이 필요합니다.");
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        fail(413, "요청이 너무 큽니다.");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value))
      fail(400, "JSON 객체가 필요합니다.");
    return value;
  } catch (error) {
    if (error.status) throw error;
    fail(400, "올바른 JSON이 아닙니다.");
  }
}
export const cookieValue = (request, name) =>
  request.headers
    .get("cookie")
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + "="))
    ?.slice(name.length + 1);
export const cookie = (name, value, age) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
export const redirect = (url, cookies = []) => {
  const headers = new Headers({
    Location: url,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 302, headers });
};
export function requireAccount(request, user) {
  if (!user) fail(401, "Google 로그인이 필요합니다.");
  if (request.headers.get("X-BigBunGi-Account") !== user.id)
    fail(409, "로그인 계정이 바뀌었습니다. 새로고침해 주세요.");
}
