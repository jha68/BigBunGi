import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  stat,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { splitAssets } from "../build.mjs";
import { deploymentConfig } from "../deploy.mjs";
test("large Pyodide assets retain public paths and hashes while leaving personal build unchanged", async () => {
  const temp = await mkdtemp(join(tmpdir(), "bigbungi-assets-"));
  try {
    const source = join(temp, "source"),
      target = join(temp, "target"),
      generated = join(temp, "generated");
    await mkdir(join(source, "pyodide/0.27.7"), { recursive: true });
    await writeFile(
      join(source, "edition.json"),
      JSON.stringify({ edition: "personal" }),
    );
    await assert.rejects(
      splitAssets(source, target, generated),
      /VITE_EDITION=saas/,
    );
    await writeFile(
      join(source, "edition.json"),
      JSON.stringify({ edition: "saas" }),
    );
    const bytes = Buffer.alloc(25 * 1024 * 1024 + 1, 42),
      sha256 = createHash("sha256").update(bytes).digest("hex");
    await writeFile(join(source, "pyodide/0.27.7/large.whl"), bytes);
    await writeFile(
      join(source, "pyodide/0.27.7/manifest.json"),
      JSON.stringify({ files: [{ name: "large.whl", sha256 }] }),
    );
    await writeFile(join(source, "CNAME"), "bigbungi.junununseo.com");
    const manifest = await splitAssets(source, target, generated),
      asset = manifest["/pyodide/0.27.7/large.whl"];
    assert.equal(asset.sha256, sha256);
    assert.equal(asset.size, bytes.length);
    assert.equal(
      (await stat(join(source, "pyodide/0.27.7/large.whl"))).size,
      bytes.length,
    );
    assert.equal(
      (await readFile(join(target, "r2", asset.key))).length,
      bytes.length,
    );
    await assert.rejects(stat(join(target, "assets/pyodide/0.27.7/large.whl")));
    await assert.rejects(stat(join(target, "assets/CNAME")));
    assert.equal(
      await readFile(join(source, "CNAME"), "utf8"),
      "bigbungi.junununseo.com",
    );
    await writeFile(
      join(source, "pyodide/0.27.7/manifest.json"),
      JSON.stringify({ files: [{ name: "large.whl", sha256: "wrong" }] }),
    );
    await assert.rejects(splitAssets(source, target, generated), /Unverified/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
test("deployment keeps staging, production and personal resources separate and leaves domain/live payments for release", () => {
  const vars = {
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    CLOUDFLARE_API_TOKEN: "test-token",
    SAAS_D1_ID: "11111111-1111-1111-1111-111111111111",
    SAAS_APP_ORIGIN: "https://bigbungi-saas-staging.example.workers.dev",
  };
  const config = deploymentConfig("staging", vars);
  assert.equal(config.vars.PAYMENTS_MODE, "test");
  assert.equal(config.vars.LIVE_PAYMENTS_ENABLED, "false");
  assert.equal(config.routes, undefined);
  assert.equal(config.d1_databases[0].database_name, "bigbungi-saas-staging");
  assert.throws(
    () =>
      deploymentConfig("staging", {
        ...vars,
        SAAS_APP_ORIGIN: "https://bigbungi.com",
      }),
    /separate hostname/,
  );
  assert.throws(() => deploymentConfig("production", vars), /release step/);
  assert.throws(
    () => deploymentConfig("staging", {}),
    /Missing CLOUDFLARE_ACCOUNT_ID/,
  );
});
