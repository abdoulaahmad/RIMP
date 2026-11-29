// A local registry for development and browser tests.
//   npm run dev -w @rimp/registry
//
// PORT            default 8787
// REGISTRY_DATA   a folder, or "memory" (see database.ts)
// STUDIO_ORIGINS  comma-separated origins allowed to register from a browser
// REGISTRY_SEED_DEMO=1   add the demo publisher, its public key from the demo's
//                        trust policy, and the token in REGISTRY_DEV_TOKEN
// REGISTRY_SEED_FILE     a JSON file listing publishers to add:
//                        [{ "domain", "kid", "publicKey", "token" }]
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import * as admin from "../src/admin.ts";
import { createRegistry } from "../src/app.ts";
import { defaultConfig } from "../src/config.ts";
import { openDatabase } from "./database.ts";

const port = Number(process.env.PORT ?? 8787);
const { db, where } = await openDatabase();

if (process.env.REGISTRY_SEED_DEMO === "1") {
  const policy = JSON.parse(readFileSync(new URL("../../../apps/demo/src/trust-policy.json", import.meta.url), "utf8"));
  for (const [domain, entry] of Object.entries(policy.publishers) as [string, { keys: { kid: string; publicKey: string }[] }][]) {
    await admin.addPublisher(db, domain);
    for (const key of entry.keys) {
      const known = await db.query("SELECT 1 FROM publisher_keys WHERE publisher_id = $1 AND kid = $2", [domain, key.kid]);
      if (known.length === 0) await admin.addKey(db, domain, key.kid, key.publicKey);
    }
    if (process.env.REGISTRY_DEV_TOKEN) await admin.addToken(db, domain, process.env.REGISTRY_DEV_TOKEN);
  }
}

if (process.env.REGISTRY_SEED_FILE) {
  const seeds = JSON.parse(readFileSync(process.env.REGISTRY_SEED_FILE, "utf8")) as { domain: string; kid: string; publicKey: string; token: string }[];
  for (const seed of seeds) {
    await admin.addPublisher(db, seed.domain);
    const known = await db.query("SELECT 1 FROM publisher_keys WHERE publisher_id = $1 AND kid = $2", [seed.domain, seed.kid]);
    if (known.length === 0) await admin.addKey(db, seed.domain, seed.kid, seed.publicKey);
    await admin.addToken(db, seed.domain, seed.token);
  }
}

const registry = createRegistry(
  db,
  defaultConfig({
    rateSalt: process.env.RATE_SALT ?? "local-development-only",
    studioOrigins: (process.env.STUDIO_ORIGINS ?? "").split(",").filter(Boolean),
    clientAddress: () => "local",
    ...(process.env.REGISTRY_NO_LIMITS === "1" ? { limits: { resolve: 1e9, write: 1e9, read: 1e9 } } : {}),
  }),
);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const response = await registry(
    new Request(`http://localhost:${port}${req.url}`, { method: req.method ?? "GET", headers, ...(hasBody ? { body: Buffer.concat(chunks) } : {}) }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`registry on http://localhost:${port} (database: ${where})`));
