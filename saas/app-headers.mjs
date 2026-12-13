import { createHash } from "node:crypto";

// The theme must run before first paint. Only this designated inline script
// gets a CSP hash, computed from the final HTML with the browser's line endings.
export function appHeaders(html, runnerOrigin, payments = false) {
  const theme = html.match(/<script id="theme-init">([\s\S]*?)<\/script>/)?.[1];
  if (!theme?.trim()) throw new Error("Missing theme initialization script in app HTML.");
  const hash = createHash("sha256").update(theme.replace(/\r\n?/g, "\n")).digest("base64");
  const runner = new URL(runnerOrigin);
  if (runner.origin !== runnerOrigin || !["http:", "https:"].includes(runner.protocol))
    throw new Error("Expected a Python runner origin.");
  const sdk = payments ? " https://js.tosspayments.com" : "";
  const toss = payments ? " https://*.tosspayments.com" : "";
  const policy = [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "worker-src 'none'", "frame-src " + runner.origin + toss,
    "connect-src 'self'" + toss, "form-action 'self'" + toss,
    "script-src 'self' 'sha256-" + hash + "'" + sdk, "script-src-attr 'none'",
    // CodeMirror injects styles and KaTeX uses inline layout and bundled fonts.
    "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", "img-src 'self' data:" + toss,
  ];
  return {
    // no-transform keeps Cloudflare Web Analytics from modifying the built page.
    "Cache-Control": "public, max-age=0, must-revalidate, no-transform",
    "Content-Security-Policy": policy.join("; "),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), display-capture=(), usb=()",
  };
}
