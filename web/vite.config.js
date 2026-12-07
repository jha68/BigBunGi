import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { startLocalRunner } from "../saas/runner/local.mjs";

const workerVersion = createHash("sha256")
  .update(readFileSync(new URL("./public/python-worker.js", import.meta.url)))
  .update(readFileSync(new URL("./pyodide-manifest.json", import.meta.url)))
  .digest("hex")
  .slice(0, 12);

// Vite dev and preview keep the same isolation even without a deployed backend.
function localPython(server) {
  const runners = new Map();
  server.httpServer.once("close", () => {
    for (const pending of runners.values()) pending.then(runner => runner.close(), () => {});
  });
  server.middlewares.use(async (req, res, next) => {
    const path = req.url.split("?")[0];
    if (path === "/python-worker.js" || path.startsWith("/pyodide/")) return res.writeHead(410).end();
    if (path !== "/python-runner.json") return next();
    try {
      const app = new URL("http://" + req.headers.host);
      if (!["localhost", "127.0.0.1"].includes(app.hostname) || Number(app.port) !== server.httpServer.address().port)
        return res.writeHead(403).end();
      if (!runners.has(app.origin))
        runners.set(app.origin, startLocalRunner(app.origin, 0, new URL("./public/", import.meta.url)));
      const runner = await runners.get(app.origin);
      const host = app.hostname === "localhost" ? "127.0.0.1" : "localhost";
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify({ origin: "http://" + host + ":" + runner.address().port }));
    } catch (error) {
      next(error);
    }
  });
}

export default defineConfig({
  plugins: [
    react(),
    { name: "local-python", configureServer: localPython, configurePreviewServer: localPython },
    {
      name: "bigbungi-release-metadata",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "edition.json",
          source: JSON.stringify({ edition: "saas" }),
        });
      },
    },
  ],
  define: { __PYTHON_WORKER_VERSION__: JSON.stringify(workerVersion) },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          markdown: ["react-markdown", "remark-gfm"],
          math: ["remark-math", "rehype-katex", "katex"],
          editor: [
            "codemirror",
            "@codemirror/lang-python",
          ],
        },
      },
    },
  },
  server: { proxy: { "/api": "http://127.0.0.1:8787" }, headers: { "Content-Security-Policy": "worker-src 'none'" } },
  preview: { headers: { "Content-Security-Policy": "worker-src 'none'" } },
});
