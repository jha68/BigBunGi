// Loopback only. Serve the packaged runtime with the same routes and CSP as Workers.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { serveRunner } from "./http.mjs";

export async function startLocalRunner(appOrigin, port = 3001, sourceAssets) {
  const origin = "http://localhost:" + port;
  const root = sourceAssets || new URL("../dist/runner/", import.meta.url);
  const bucket = new URL("../dist/r2/", import.meta.url);
  const manifest = sourceAssets ? {} : JSON.parse(await readFile(new URL("../generated/r2-manifest.json", import.meta.url)));
  const types = { ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };
  const env = {
    APP_ORIGIN: appOrigin,
    ASSETS: { async fetch(request) {
      const path = new URL(request.url).pathname;
      try {
        const file = sourceAssets && path === "/frame.js" ? new URL("./frame.js", import.meta.url) : new URL("." + path, root);
        const bytes = await readFile(file);
        return new Response(request.method === "HEAD" ? null : bytes, { headers: {
          "Content-Type": types[extname(path)] || "application/octet-stream", "Content-Length": String(bytes.length),
        } });
      } catch {
        return new Response(null, { status: 404 });
      }
    } },
    PYODIDE_R2: {
      head: key => stat(new URL(key, bucket)),
      async get(key) {
        const bytes = await readFile(new URL(key, bucket));
        return { size: bytes.length, body: bytes };
      },
    },
  };
  const server = createServer(async (req, res) => {
    try {
      const result = await serveRunner(new Request(origin + req.url, { method: req.method }), env, manifest);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((ready, reject) => server.once("error", reject).listen(port, "127.0.0.1", ready));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startLocalRunner(process.env.APP_ORIGIN || "http://127.0.0.1:3000");
  console.log("Local Python runner listening at http://localhost:3001");
}
