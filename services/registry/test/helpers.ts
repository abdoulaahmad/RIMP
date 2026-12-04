import { serializeFingerprint, summarizeFingerprint, type Descriptor } from "@rimp/fingerprint";
import { encodeBase64Url, signEnvelope } from "@rimp/trust";
import { makeKey, manifest as baseManifest, type TestKey } from "../../../packages/trust/test/helpers.ts";
import { admin, createRegistry, defaultConfig, migrate, type RegistryConfig } from "../src/index.ts";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openPglite } from "../src/pglite.ts";
import { openPostgres } from "../src/postgres.ts";

/**
 * A fresh, empty database for one test. Normally Postgres inside Node.
 * With REGISTRY_TEST_DB=neon, a new schema on the Neon branch in .env.local,
 * dropped again when the test closes it. Never run that against production.
 */
async function freshDatabase(): Promise<Awaited<ReturnType<typeof openPglite>>> {
  if (process.env.REGISTRY_TEST_DB !== "neon") return openPglite();
  const envFile = fileURLToPath(new URL("../../../.env.local", import.meta.url));
  if (!process.env.DATABASE_URL_UNPOOLED && existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("REGISTRY_TEST_DB=neon needs DATABASE_URL_UNPOOLED");
  if ((process.env.NEON_BRANCH ?? "production") === "production") throw new Error("refusing to run tests against the production branch");
  const schema = `t_${crypto.randomUUID().replaceAll("-", "")}`;
  const setup = openPostgres({ connectionString: url, max: 1 });
  await setup.query(`CREATE SCHEMA ${schema}`);
  await setup.close();
  const db = openPostgres({ connectionString: url, max: 2, schema });
  return {
    query: db.query,
    batch: db.batch,
    async close() {
      await db.query(`DROP SCHEMA ${schema} CASCADE`);
      await db.close();
    },
  };
}

export { makeKey, type TestKey };
export const ORIGIN = "https://registry.test";
export const MEDIA = "3f6c1c1e-0000-4000-8000-000000000000";

/** A deterministic 32-byte hash. Different seeds give hashes about 128 bits apart. */
export function hashFor(seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(32);
  let x = (seed * 2654435761 + 12345) >>> 0;
  for (let i = 0; i < 32; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

/** The same hash with `bits` bits flipped. */
export function near(hash: Uint8Array, bits: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hash);
  for (let i = 0; i < bits; i++) out[i % 32]! ^= 1 << (i >> 5);
  return out;
}

/** A fingerprint of `count` records on the 500 ms grid. `seed` chooses the video. */
export const recordsFor = (seed: number, count = 20): Descriptor[] =>
  Array.from({ length: count }, (_, n) => ({ hash: hashFor(seed * 1000 + n), timeMs: n * 500, quality: 90 }));

export interface World {
  call: (path: string, init?: RequestInit & { address?: string }) => Promise<Response>;
  db: Awaited<ReturnType<typeof openPglite>>;
  key: TestKey;
  token: string;
  clock: { now: Date };
  /** Build a registration body. */
  submission: (options?: { manifest?: Record<string, unknown>; records?: Descriptor[]; signer?: TestKey; kid?: string; bind?: boolean }) => Promise<{ envelope: string; fingerprint: string }>;
  register: (options?: Parameters<World["submission"]>[0], token?: string) => Promise<Response>;
}

export async function world(config: Partial<RegistryConfig> = {}): Promise<World> {
  const db = await freshDatabase();
  await migrate(db);
  const key = await makeKey();
  await admin.addPublisher(db, "example.org");
  await admin.addKey(db, "example.org", "k1", key.publicKey);
  await db.query("UPDATE publisher_keys SET valid_from = '2026-11-28T00:00:00Z'");
  const token = await admin.issueToken(db, "example.org");
  const clock = { now: new Date("2026-12-01T12:00:00Z") };
  const registry = createRegistry(db, defaultConfig({ rateSalt: "test-salt", studioOrigins: ["https://studio.test"], now: () => clock.now, ...config }));

  const call: World["call"] = (path, init = {}) => {
    const { address = "203.0.113.7", ...rest } = init;
    const headers = new Headers(rest.headers);
    headers.set("x-real-ip", address);
    return registry(new Request(ORIGIN + path, { ...rest, headers }));
  };
  const submission: World["submission"] = async (o = {}) => {
    const block = serializeFingerprint(o.records ?? recordsFor(1));
    const payload = { manifest: baseManifest(o.manifest), ...(o.bind === false ? {} : { fingerprint: await summarizeFingerprint(block) }) };
    return { envelope: await signEnvelope(payload, (o.signer ?? key).privateKey, o.kid ?? "k1"), fingerprint: encodeBase64Url(block) };
  };
  const register: World["register"] = async (o, t = token) =>
    call("/v1/media", { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(await submission(o)) });
  return { call, db, key, token, clock, submission, register };
}

export const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

export const query = (items: { t: number; hash: Uint8Array }[], publishers?: string[]) => ({
  algorithm: "pdq-256",
  ...(publishers ? { publishers } : {}),
  descriptors: items.map((i) => ({ t: i.t, hash: encodeBase64Url(i.hash) })),
});
