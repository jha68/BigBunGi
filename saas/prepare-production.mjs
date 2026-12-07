import { appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { deploymentConfig, deploymentSecrets } from "./deploy.mjs";

// Provision only the free beta's dedicated resources. Never copy staging or
// records from other environments, and never retrieve or print stored Worker secrets.
export async function prepareProduction(vars, { fetcher = fetch } = {}) {
  const { vars: config } = deploymentConfig("production", {
    ...vars,
    SAAS_D1_ID: "11111111-1111-1111-1111-111111111111",
  });
  deploymentSecrets(vars);
  if (config.PAYMENTS_ENABLED === "true" || (config.AI_ENABLED === "true" && config.AI_PROVIDER !== "workers-ai"))
    throw new Error("The free beta release supports Workers AI for problem practice and requires payments to be disabled.");

  const name = "bigbungi-saas-production", bucket = name + "-runtime";
  async function api(path, data, allowMissing = false) {
    const response = await fetcher(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(vars.CLOUDFLARE_ACCOUNT_ID)}${path}`,
      {
        method: data === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${vars.CLOUDFLARE_API_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (allowMissing && response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.success !== true)
      throw new Error(`Cloudflare ${path.split("?")[0]} failed (HTTP ${response.status}). Check the SaaS token's D1/R2 permissions and account ID.`);
    return body.result;
  }
  const databases = await api("/d1/database?name=" + name);
  if (!Array.isArray(databases)) throw new Error("Invalid D1 database list.");
  const matches = databases.filter((db) => db.name === name);
  if (matches.length > 1) throw new Error("Multiple production databases matched; refusing to choose.");
  const database = matches[0] || await api("/d1/database", { name });
  if (database?.name !== name || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database.uuid))
    throw new Error("Cloudflare did not return the dedicated production database.");
  const existingBucket = await api("/r2/buckets/" + bucket, undefined, true);
  if (existingBucket === null) await api("/r2/buckets", { name: bucket });
  return database.uuid;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const id = await prepareProduction(process.env);
    if (process.env.GITHUB_OUTPUT)
      await appendFile(process.env.GITHUB_OUTPUT, `database_id=${id}\n`);
    console.log("Dedicated production D1 and R2 are ready. D1 ID: " + id);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
