// Loopback-only test harness. This file is never bundled or deployed.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, gemini } from "./tests/helpers.mjs";
import { startLocalRunner } from "./runner/local.mjs";
import { appHeaders } from "./app-headers.mjs";
const port = Number(process.env.SAAS_TEST_PORT || 3000),
  origin = "http://127.0.0.1:" + port;
const root = fileURLToPath(new URL("./dist/assets/", import.meta.url));
const staticHeaders = appHeaders(
  await readFile(resolve(root, "index.html"), "utf8"),
  JSON.parse(await readFile(resolve(root, "python-runner.json"))).origin,
);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".csv": "text/csv",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};
const f = await fixture(
  {
    APP_ORIGIN: origin,
    ...(process.env.SAAS_TEST_BASIC === "true" ? {
      AI_ENABLED: "false", GEMINI_API_KEY: "",
    } : { HOME_AI_ENABLED: "true", OPENAI_API_KEY: "loopback-test-only" }),
  },
  {
    serviceBindings: {
      ASSETS: async (request) => {
        const url = new URL(request.url),
          file = resolve(root, "." + decodeURIComponent(url.pathname));
        if (file !== resolve(root) && !file.startsWith(root))
          return new Response(null, { status: 403 });
        let bytes,
          name = file;
        try {
          bytes = await readFile(file);
        } catch {
          name = resolve(root, "index.html");
          bytes = await readFile(name);
        }
        return new Response(request.method === "HEAD" ? null : bytes, {
          headers: {
            ...staticHeaders,
            "content-type":
              types[name.slice(name.lastIndexOf("."))] ||
              "application/octet-stream",
          },
        });
      },
    },
  },
);
if (process.env.SAAS_TEST_BASIC !== "true") {
  gemini(f).persist();
  f.mock.get("https://api.openai.com").intercept({ path: "/v1/responses", method: "POST" })
    .reply(200, {
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "모의 홈 AI 답변" }] }],
    }).persist();
}
const users = {
  A: await f.user("test-account-A", { consent: false }),
  B: await f.user("test-account-B", { consent: false }),
};
const runnerServer = await startLocalRunner(origin);
const server = createServer(async (request, response) => {
  try {
    if (request.url.startsWith("/__test__/login/")) {
      const user = users[request.url.split("/").at(-1)];
      if (!user) {
        response.writeHead(404);
        response.end();
        return;
      }
      // Renew the test session after a previous logout; never bypass production authentication.
      const { hash, timestamp } = await import("./tests/helpers.mjs");
      await f.db
        .prepare("INSERT OR REPLACE INTO sessions VALUES(?,?,?)")
        .bind(hash(user.cookie.split("=")[1]), user.id, timestamp() + 86400)
        .run();
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Set-Cookie": user.cookie + "; Path=/; HttpOnly; SameSite=Lax; Secure",
      });
      response.end(JSON.stringify({ id: user.id }));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const result = await f.mf.dispatchFetch(origin + request.url, {
      method: request.method,
      headers: request.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      redirect: "manual",
    });
    const headers = Object.fromEntries(result.headers);
    if (result.headers.getSetCookie().length)
      headers["set-cookie"] = result.headers.getSetCookie();
    response.writeHead(result.status, headers);
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    console.error(error.message);
    response.writeHead(500);
    response.end("Test harness error");
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log("SaaS local Worker/D1/R2 harness:", origin),
);
async function stop() {
  server.close();
  runnerServer.close();
  await f.close();
  process.exit();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
