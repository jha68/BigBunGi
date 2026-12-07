import {
  cp,
  readFile,
  writeFile,
  mkdir,
  rm,
  readdir,
  stat,
  rename,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve, relative } from "node:path";
import { frameHTML, staticHeaders } from "./runner/http.mjs";
const root = fileURLToPath(new URL(".", import.meta.url));
export async function configureRunnerAssets(target, appOrigin, runnerOrigin) {
  await writeFile(resolve(target, "runner/frame.html"), frameHTML(appOrigin));
  await writeFile(resolve(target, "runner/_headers"), staticHeaders(appOrigin));
  await writeFile(resolve(target, "assets/python-runner.json"), JSON.stringify({ origin: runnerOrigin }));
}
export async function splitAssets(source, target, generated) {
  const edition = JSON.parse(await readFile(resolve(source, "edition.json")));
  if (edition.edition !== "saas")
    throw new Error("Build the BigBunGi web app before packaging.");
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await mkdir(generated, { recursive: true });
  await cp(source, resolve(target, "assets"), { recursive: true });
  // Custom Domains may inject Cloudflare Web Analytics into browser responses.
  // Keep the learning app self-contained and preserve the built asset bytes.
  // https://developers.cloudflare.com/web-analytics/faq/
  await writeFile(
    resolve(target, "assets/_headers"),
    "/*\n  Cache-Control: public, max-age=0, must-revalidate, no-transform\n  Content-Security-Policy: worker-src 'none'\n",
  );
  const manifest = JSON.parse(
    await readFile(resolve(source, "pyodide/0.27.7/manifest.json")),
  );
  const files = new Map(manifest.files.map((x) => [x.name, x]));
  const large = {};
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      const size = (await stat(path)).size;
      if (size <= 25 * 1024 * 1024) continue;
      const publicPath =
        "/" + relative(resolve(target, "assets"), path).split("\\").join("/");
      const known =
        publicPath.startsWith("/pyodide/0.27.7/") && files.get(entry.name);
      const sha256 = createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
      if (!known || known.sha256 !== sha256)
        throw new Error("Unverified oversized asset: " + publicPath);
      const key = "sha256/" + sha256 + "/" + entry.name;
      await mkdir(resolve(target, "r2", "sha256", sha256), { recursive: true });
      await cp(path, resolve(target, "r2", key));
      await rm(path);
      large[publicPath] = { key, size, sha256 };
    }
  }
  await walk(resolve(target, "assets"));
  const runner = resolve(target, "runner");
  await mkdir(runner, { recursive: true });
  await rename(resolve(target, "assets/pyodide"), resolve(runner, "pyodide"));
  await rename(resolve(target, "assets/python-worker.js"), resolve(runner, "python-worker.js"));
  await cp(resolve(root, "runner/frame.js"), resolve(runner, "frame.js"));
  await configureRunnerAssets(target, "http://127.0.0.1:3000", "http://localhost:3001");
  await writeFile(
    resolve(generated, "r2-manifest.json"),
    JSON.stringify(large, null, 2) + "\n",
  );
  return large;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await splitAssets(
    resolve(root, "../web/dist"),
    resolve(root, "dist"),
    resolve(root, "generated"),
  );
  console.log("Verified R2 assets:", Object.keys(result));
}
