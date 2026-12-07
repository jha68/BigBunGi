// Both the frame document and the worker script need their own HTTP CSP.
// A dedicated Worker does not inherit the embedding document's policy.
const commonHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "public, max-age=0, must-revalidate, no-transform",
};
function policy(frame, app) {
  return [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'",
    frame ? "frame-ancestors " + app : "frame-ancestors 'none'",
    frame ? "worker-src 'self'" : "worker-src 'none'",
    frame ? "script-src 'self'" : "script-src 'self' 'wasm-unsafe-eval'",
    frame ? "connect-src 'none'" : "connect-src 'self'",
  ].join("; ");
}
export function frameHTML(app) {
  return `<!doctype html><html lang="ko" data-app-origin="${new URL(app).origin}"><meta charset="utf-8"><title>Python 실행 환경</title><script src="/frame.js" defer></script></html>`;
}
export function staticHeaders(app) {
  const common = Object.entries(commonHeaders).map(([name, value]) => `  ${name}: ${value}`).join("\n");
  return ["/*\n" + common, ...["/frame", "/frame.html", "/frame.js", "/python-worker.js", "/pyodide/*"].map(path =>
    path + "\n  Content-Security-Policy: " + policy(["/frame", "/frame.html"].includes(path), new URL(app).origin),
  )].join("\n") + "\n";
}
export async function serveRunner(request, env, largeAssets) {
  const path = new URL(request.url).pathname;
  const frame = path === "/frame";
  const app = new URL(env.APP_ORIGIN).origin;
  const headers = {
    ...commonHeaders, "Content-Security-Policy": policy(frame, app),
  };
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  if (frame) {
    return new Response(request.method === "HEAD" ? null : frameHTML(app), {
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  }
  if (path !== "/frame.js" && path !== "/python-worker.js" && !/^\/pyodide\/0\.27\.7\/[\w.+-]+$/.test(path))
    return new Response(null, { status: 404, headers });
  const asset = largeAssets[path];
  if (asset) {
    const head = request.method === "HEAD";
    const object = head ? await env.PYODIDE_R2.head(asset.key) : await env.PYODIDE_R2.get(asset.key);
    if (!object || object.size !== asset.size) return new Response(null, { status: 503, headers });
    return new Response(head ? null : object.body, { headers: {
      ...headers, "Content-Type": "application/octet-stream", "Content-Length": String(asset.size),
      ETag: '"' + asset.sha256 + '"', "Cache-Control": "public, max-age=31536000, immutable, no-transform",
    } });
  }
  const assetResponse = await env.ASSETS.fetch(request);
  const response = new Response(assetResponse.body, assetResponse);
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}
