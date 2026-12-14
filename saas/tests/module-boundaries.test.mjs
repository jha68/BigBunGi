import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("web and Workers share code through shared/ without circular imports", async () => {
  // Include lazy imports. Tests run before the runtime manifest and assets are packaged.
  const { metafile } = await build({
    absWorkingDir: fileURLToPath(new URL("../../", import.meta.url)),
    entryPoints: ["web/src/main.jsx", "saas/worker.mjs", "saas/runner/worker.mjs"],
    bundle: true,
    write: false,
    outdir: "dist",
    metafile: true,
    format: "esm",
    packages: "external",
    external: ["*.css", "*.svg?no-inline", "*.json"],
  });
  const visited = new Set();
  function visit(file, ancestors) {
    if (ancestors.includes(file)) assert.fail("Circular import: " + [...ancestors, file].join(" -> "));
    if (visited.has(file)) return;
    const root = file.split("/")[0];
    for (const dependency of metafile.inputs[file].imports) {
      if (dependency.external) continue;
      const target = dependency.path;
      assert.ok(target.startsWith(root + "/") || target.startsWith("shared/"), file + " -> " + target);
      visit(target, [...ancestors, file]);
    }
    visited.add(file);
  }
  for (const file of Object.keys(metafile.inputs)) visit(file, []);
});
