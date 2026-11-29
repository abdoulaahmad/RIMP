/**
 * The registry as one function from an HTTP request to an HTTP response.
 * It uses only web-standard Request and Response and the Db interface, so it
 * runs unchanged in tests, in a local server, and behind any hosting platform.
 *
 * Nothing here writes a log. In particular, descriptor queries are not
 * recorded against the caller (NFR-6).
 */
import { parseFingerprint } from "@rimp/fingerprint";
import { ENVELOPE_MAX_CHARS, verifyEnvelope, type PinnedKey, type TrustPolicy } from "@rimp/trust";
import type { RegistryConfig } from "./config.ts";
import { isUniqueViolation, type Db, type Statement } from "./db.ts";
import { bareUuid, decodeBase64Url, encodeBase64Url, sha256, toBitString, toBytes, toDate, urn, utf8 } from "./util.ts";

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers: Record<string, string>;
  constructor(status: number, code: string, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const KID = /^[A-Za-z0-9._-]{1,64}$/;
const HASH_B64 = /^[A-Za-z0-9_-]{43}$/;
const WINDOW_MS = 60_000;

type Kind = "resolve" | "write" | "read";
interface Route {
  method: "GET" | "POST";
  pattern: RegExp;
  kind: Kind;
  handle: (context: Context, match: RegExpExecArray) => Promise<Response>;
}
interface Context {
  request: Request;
  db: Db;
  config: RegistryConfig;
  now: Date;
}

export function createRegistry(db: Db, config: RegistryConfig): (request: Request) => Promise<Response> {
  const routes: Route[] = [
    { method: "POST", pattern: /^\/v1\/media$/, kind: "write", handle: register },
    { method: "POST", pattern: /^\/v1\/resolve$/, kind: "resolve", handle: resolve },
    { method: "GET", pattern: /^\/v1\/manifests\/([^/]+)$/, kind: "read", handle: manifestState },
    { method: "GET", pattern: /^\/v1\/manifests\/([^/]+)\/(\d{1,10})$/, kind: "read", handle: manifestRevision },
    { method: "POST", pattern: /^\/v1\/manifests\/([^/]+)\/(\d{1,10})\/revoke$/, kind: "write", handle: revokeRevision },
    { method: "GET", pattern: /^\/v1\/media\/([^/]+)\/fingerprint$/, kind: "read", handle: fingerprint },
    { method: "GET", pattern: /^\/v1\/publishers\/([^/]+)\/keys$/, kind: "read", handle: publisherKeys },
    { method: "POST", pattern: /^\/v1\/publishers\/([^/]+)\/keys\/([^/]+)\/revoke$/, kind: "write", handle: revokeKey },
  ];

  return async (request) => {
    const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
    const matching = routes.filter((r) => r.pattern.test(path));
    const kind: Kind = matching[0]?.kind ?? "read";
    const cors = corsHeaders(request, kind, config);
    try {
      if (matching.length === 0) throw new HttpError(404, "not_found", "no such endpoint");
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            ...cors,
            "access-control-allow-methods": [...new Set(matching.map((r) => r.method))].join(", "),
            "access-control-allow-headers": "content-type, authorization",
            "access-control-max-age": "86400",
          },
        });
      }
      const route = matching.find((r) => r.method === request.method);
      if (!route) throw new HttpError(405, "method_not_allowed", "method not allowed", { allow: matching.map((r) => r.method).join(", ") });
      const context: Context = { request, db, config, now: config.now() };
      await rateLimit(context, route.kind, `addr:${config.clientAddress(request)}`);
      const response = await route.handle(context, route.pattern.exec(path)!);
      for (const [k, v] of Object.entries(cors)) response.headers.set(k, v);
      return response;
    } catch (e) {
      if (e instanceof HttpError) {
        return json({ error: { code: e.code, message: e.message } }, e.status, { ...cors, ...e.headers });
      }
      // The cause is deliberately not echoed to the caller or logged with request details.
      return json({ error: { code: "internal", message: "the registry could not complete the request" } }, 500, cors);
    }
  };
}

// ---------------------------------------------------------------- helpers

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}

/** Player endpoints are open to any origin. Writes are limited to the studio's origins. No cookies anywhere. */
function corsHeaders(request: Request, kind: Kind, config: RegistryConfig): Record<string, string> {
  if (kind !== "write") return { "access-control-allow-origin": "*" };
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = { vary: "Origin" };
  if (origin && config.studioOrigins.includes(origin)) headers["access-control-allow-origin"] = origin;
  return headers;
}

async function rateLimit({ db, config, now }: Context, kind: Kind, who: string): Promise<void> {
  const digest = await sha256(utf8(`${config.rateSalt}|${who}`));
  const bucket = `${kind}:${encodeBase64Url(digest.subarray(0, 16))}`;
  const windowStart = new Date(Math.floor(now.getTime() / WINDOW_MS) * WINDOW_MS);
  const rows = await db.query<{ count: number }>(
    `INSERT INTO rate_limits (bucket, window_start, count) VALUES ($1, $2, 1)
     ON CONFLICT (bucket, window_start) DO UPDATE SET count = rate_limits.count + 1
     RETURNING count`,
    [bucket, windowStart.toISOString()],
  );
  // Old windows are of no use; clear them now and then so the table stays small.
  if (rows[0]?.count === 1) {
    await db.query("DELETE FROM rate_limits WHERE window_start < $1", [new Date(windowStart.getTime() - 10 * WINDOW_MS).toISOString()]);
  }
  if ((rows[0]?.count ?? 0) > config.limits[kind]) {
    const retry = Math.max(1, Math.ceil((windowStart.getTime() + WINDOW_MS - now.getTime()) / 1000));
    throw new HttpError(429, "rate_limited", "too many requests", { "retry-after": String(retry) });
  }
}

async function readJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length")) > maxBytes) throw new HttpError(413, "too_large", "request body is too large");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > maxBytes) throw new HttpError(413, "too_large", "request body is too large");
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError(400, "invalid_request", "request body is not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "invalid_request", "request body must be an object");
  return value as Record<string, unknown>;
}

/** The publisher a bearer token belongs to. Also counts the request against that token. */
async function authenticate(context: Context): Promise<string> {
  const header = context.request.headers.get("authorization") ?? "";
  const token = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header)?.[1];
  if (!token) throw new HttpError(401, "unauthorized", "a publisher token is required", { "www-authenticate": "Bearer" });
  const hash = await sha256(utf8(token));
  const rows = await context.db.query<{ publisher_id: string }>(
    "SELECT publisher_id FROM publisher_tokens WHERE token_hash = $1 AND revoked_at IS NULL",
    [hash],
  );
  if (!rows[0]) throw new HttpError(401, "unauthorized", "the publisher token is not valid", { "www-authenticate": "Bearer" });
  await rateLimit(context, "write", `token:${encodeBase64Url(hash)}`);
  return rows[0].publisher_id;
}

function mediaIdFrom(segment: string): string {
  const id = bareUuid(decodeURIComponent(segment));
  if (!id) throw new HttpError(400, "invalid_request", "media ID must be a UUID");
  return id;
}

interface KeyRow {
  kid: string;
  public_key: unknown;
  valid_from: unknown;
  valid_until: unknown;
  revoked_at: unknown;
}

// ---------------------------------------------------------------- POST /v1/media

async function register(context: Context): Promise<Response> {
  const { db, config, now } = context;
  const publisher = await authenticate(context);
  const maxBody = ENVELOPE_MAX_CHARS + Math.ceil((config.maxFingerprintBytes * 4) / 3) + 1024;
  const body = await readJson(context.request, maxBody);
  if (typeof body.envelope !== "string" || typeof body.fingerprint !== "string") {
    throw new HttpError(400, "invalid_request", "envelope and fingerprint are required");
  }
  if (body.envelope.length > ENVELOPE_MAX_CHARS) throw new HttpError(413, "too_large", "envelope is too large");
  if (body.fingerprint.length > Math.ceil((config.maxFingerprintBytes * 4) / 3)) throw new HttpError(413, "too_large", "fingerprint is too large");

  // Checks 1 to 3: the envelope is verified against this publisher's current keys only,
  // so a manifest naming any other publisher fails as "untrusted".
  const keyRows = await db.query<KeyRow>("SELECT kid, public_key, valid_from, valid_until, revoked_at FROM publisher_keys WHERE publisher_id = $1", [publisher]);
  const keys: PinnedKey[] = keyRows
    .filter((k) => {
      const from = toDate(k.valid_from)!;
      const until = toDate(k.valid_until);
      return k.revoked_at == null && from <= now && (until === null || until > now);
    })
    .map((k) => ({ kid: k.kid, publicKey: toBytes(k.public_key) }));
  const policy: TrustPolicy = { publishers: new Map([[publisher, { keys, registries: [] }]]), allowedDomains: [], cacheLifetimeHours: 0 };
  const verified = await verifyEnvelope(body.envelope, policy, { requireFingerprint: true });
  if (!verified.ok) {
    if (verified.code === "untrusted_publisher") throw new HttpError(403, "forbidden", "the token does not belong to the publisher named in the manifest");
    throw new HttpError(400, `envelope_${verified.code}`, verified.message);
  }
  const { manifest } = verified;
  const summary = verified.fingerprint!;
  if (new Date(manifest.expires) <= now) throw new HttpError(400, "manifest_expired", "the manifest has already expired");

  // Check 4: the fingerprint block is the one the publisher signed.
  const block = decodeBase64Url(body.fingerprint);
  if (!block) throw new HttpError(400, "invalid_fingerprint", "fingerprint is not base64url");
  if (block.length > config.maxFingerprintBytes) throw new HttpError(413, "too_large", "fingerprint is too large");
  const records = parseFingerprint(block);
  if (!records) throw new HttpError(400, "invalid_fingerprint", "fingerprint is not a valid block");
  if (records.length !== summary.count || encodeBase64Url(await sha256(block)) !== summary.sha256) {
    throw new HttpError(400, "fingerprint_mismatch", "the fingerprint is not the one the envelope was signed over");
  }
  if (records.some((r) => r.timeMs >= manifest.reference.durationMs)) {
    throw new HttpError(400, "invalid_fingerprint", "a fingerprint record lies beyond the end of the video");
  }

  // Check 5: rules for a media ID that already exists.
  const mediaId = bareUuid(manifest.mediaId)!;
  const existing = await db.query<{ publisher_id: string; fingerprint: unknown; latest: number | null }>(
    `SELECT m.publisher_id, m.fingerprint, (SELECT max(revision) FROM manifests WHERE media_id = m.id) AS latest
     FROM media m WHERE m.id = $1`,
    [mediaId],
  );
  const statements: Statement[] = [];
  if (existing[0]) {
    if (existing[0].publisher_id !== publisher) throw new HttpError(403, "forbidden", "this media ID belongs to another publisher");
    const stored = toBytes(existing[0].fingerprint);
    if (stored.length !== block.length || stored.some((b, i) => b !== block[i])) {
      throw new HttpError(409, "fingerprint_changed", "the fingerprint of an existing media ID cannot change; use a new media ID");
    }
    if (manifest.revision <= (existing[0].latest ?? 0)) {
      throw new HttpError(409, "revision_not_higher", `revision must be higher than ${existing[0].latest}`);
    }
  } else {
    statements.push({
      sql: "INSERT INTO media (id, publisher_id, duration_ms, ref_width, ref_height, fingerprint) VALUES ($1, $2, $3, $4, $5, $6)",
      params: [mediaId, publisher, manifest.reference.durationMs, manifest.reference.width, manifest.reference.height, block],
    });
    if (records.length > 0) {
      statements.push({
        sql: `INSERT INTO descriptors (media_id, t_ms, quality, hash)
              SELECT $1::uuid, x.t, x.q, x.h::bit(256) FROM unnest($2::int[], $3::int[], $4::text[]) AS x(t, q, h)`,
        params: [mediaId, records.map((r) => r.timeMs), records.map((r) => r.quality), records.map((r) => toBitString(r.hash))],
      });
    }
  }
  statements.push({
    sql: "INSERT INTO manifests (media_id, revision, kid, envelope, expires_at) VALUES ($1, $2, $3, $4, $5)",
    params: [mediaId, manifest.revision, verified.kid, body.envelope, manifest.expires],
  });
  try {
    await db.batch(statements);
  } catch (e) {
    // Two registrations raced; the other one won.
    if (isUniqueViolation(e)) throw new HttpError(409, "revision_not_higher", "this media ID or revision was registered at the same moment");
    throw e;
  }
  return json({ mediaId: manifest.mediaId, revision: manifest.revision }, 201);
}

// ---------------------------------------------------------------- POST /v1/resolve

interface Anchor {
  t: number;
  refT: number;
  distance: number;
}

async function resolve({ request, db, config, now }: Context): Promise<Response> {
  const body = await readJson(request, 16 * 1024);
  if (body.algorithm !== "pdq-256") throw new HttpError(400, "unsupported_algorithm", "only pdq-256 is supported");
  if (!Array.isArray(body.descriptors) || body.descriptors.length === 0) throw new HttpError(400, "invalid_request", "descriptors are required");
  if (body.descriptors.length > config.maxDescriptors) {
    throw new HttpError(413, "too_many_descriptors", `at most ${config.maxDescriptors} descriptors per request`);
  }
  const times: number[] = [];
  const hashes: string[] = [];
  for (const d of body.descriptors as unknown[]) {
    const t = (d as { t?: unknown })?.t;
    const hash = (d as { hash?: unknown })?.hash;
    const bytes = typeof hash === "string" && HASH_B64.test(hash) ? decodeBase64Url(hash) : null;
    if (typeof t !== "number" || !Number.isInteger(t) || t < 0 || t > 86_400_000 || !bytes || bytes.length !== 32) {
      throw new HttpError(400, "invalid_request", "each descriptor needs an integer t and a 32-byte base64url hash");
    }
    times.push(t);
    hashes.push(toBitString(bytes));
  }
  let publishers: string[] | null = null;
  if (body.publishers !== undefined) {
    if (!Array.isArray(body.publishers) || body.publishers.length > 100 || body.publishers.some((p) => typeof p !== "string" || !DOMAIN.test(p))) {
      throw new HttpError(400, "invalid_request", "publishers must be a list of domain names");
    }
    publishers = body.publishers as string[];
    if (publishers.length === 0) return json({ candidates: [] });
  }

  // Exact scan: every query hash against every stored hash (decision D19).
  // A video of still screens matches each sample at many reference times, so
  // the anchors kept are the closest few per sample and video. Every sample
  // then has its say, instead of the nearest matches of one sample crowding
  // out the rest.
  const perSample = Math.max(1, Math.floor(config.maxAnchors / new Set(times).size));
  // Only media with a revision that is neither revoked nor expired can be offered;
  // that is checked in the same statement, to keep database round trips down.
  const rows = await db.query<{ t: number; media_id: string; ref_t: number; distance: number; publisher_id: string; latest: number }>(
    `WITH matches AS (
       SELECT q.t AS t, d.media_id, d.t_ms AS ref_t, bit_count(d.hash # q.h::bit(256))::int AS distance, m.publisher_id,
              row_number() OVER (PARTITION BY q.t, d.media_id ORDER BY bit_count(d.hash # q.h::bit(256)), d.t_ms) AS rank
       FROM unnest($1::int[], $2::text[]) AS q(t, h)
       JOIN descriptors d ON d.quality >= $3 AND bit_count(d.hash # q.h::bit(256)) <= $4
       JOIN media m ON m.id = d.media_id
       WHERE ($5::text[] IS NULL OR m.publisher_id = ANY($5::text[]))
     ),
     usable AS (
       SELECT media_id, max(revision)::int AS latest FROM manifests
       WHERE revoked_at IS NULL AND expires_at > $8::timestamptz AND media_id IN (SELECT media_id FROM matches)
       GROUP BY media_id
     )
     SELECT matches.t, matches.media_id, matches.ref_t, matches.distance, matches.publisher_id, usable.latest
     FROM matches JOIN usable ON usable.media_id = matches.media_id
     WHERE matches.rank <= $7
     ORDER BY matches.distance, matches.media_id, matches.ref_t, matches.t
     LIMIT $6`,
    [times, hashes, config.minQuality, config.maxDistance, publishers, config.maxCandidates * config.maxAnchors * 8, perSample, now.toISOString()],
  );
  if (rows.length === 0) return json({ candidates: [] });
  const usable = new Map(rows.map((r) => [r.media_id, r.latest]));

  const byMedia = new Map<string, { publisher: string; anchors: Anchor[]; samples: Set<number> }>();
  for (const r of rows) {
    let entry = byMedia.get(r.media_id);
    if (!entry) byMedia.set(r.media_id, (entry = { publisher: r.publisher_id, anchors: [], samples: new Set() }));
    entry.samples.add(r.t);
    if (entry.anchors.length < config.maxAnchors) entry.anchors.push({ t: r.t, refT: r.ref_t, distance: r.distance });
  }
  // The registry does not decide identity. It ranks by how many of the caller's samples found a match.
  const candidates = [...byMedia.entries()]
    .sort((a, b) => b[1].samples.size - a[1].samples.size || a[0].localeCompare(b[0]))
    .slice(0, config.maxCandidates)
    .map(([id, entry]) => ({
      mediaId: urn(id),
      publisher: entry.publisher,
      latestRevision: usable.get(id)!,
      anchors: entry.anchors.sort((a, b) => a.t - b.t || a.refT - b.refT),
    }));
  return json({ candidates });
}

// ---------------------------------------------------------------- GET endpoints

async function manifestState({ db }: Context, match: RegExpExecArray): Promise<Response> {
  const mediaId = mediaIdFrom(match[1]!);
  const rows = await db.query<{ revision: number; revoked_at: unknown }>("SELECT revision, revoked_at FROM manifests WHERE media_id = $1 ORDER BY revision", [mediaId]);
  if (rows.length === 0) throw new HttpError(404, "not_found", "no such media ID");
  return json(
    { mediaId: urn(mediaId), latestRevision: rows.at(-1)!.revision, revokedRevisions: rows.filter((r) => r.revoked_at != null).map((r) => r.revision) },
    200,
    { "cache-control": "public, max-age=60" },
  );
}

async function manifestRevision({ db }: Context, match: RegExpExecArray): Promise<Response> {
  const mediaId = mediaIdFrom(match[1]!);
  const rows = await db.query<{ envelope: string; revoked_at: unknown }>("SELECT envelope, revoked_at FROM manifests WHERE media_id = $1 AND revision = $2", [mediaId, Number(match[2])]);
  if (!rows[0]) throw new HttpError(404, "not_found", "no such revision");
  return json({ envelope: rows[0].envelope, revoked: rows[0].revoked_at != null }, 200, { "cache-control": "public, max-age=60" });
}

async function fingerprint({ db }: Context, match: RegExpExecArray): Promise<Response> {
  const mediaId = mediaIdFrom(match[1]!);
  const rows = await db.query<{ fingerprint: unknown }>("SELECT fingerprint FROM media WHERE id = $1", [mediaId]);
  if (!rows[0]) throw new HttpError(404, "not_found", "no such media ID");
  // A fingerprint never changes for a media ID, so it can be cached for a long time.
  return new Response(toBytes(rows[0].fingerprint), {
    status: 200,
    headers: { "content-type": "application/octet-stream", "cache-control": "public, max-age=31536000, immutable" },
  });
}

async function publisherKeys({ db }: Context, match: RegExpExecArray): Promise<Response> {
  const publisher = decodeURIComponent(match[1]!);
  if (!DOMAIN.test(publisher)) throw new HttpError(400, "invalid_request", "publisher must be a domain name");
  const known = await db.query("SELECT 1 FROM publishers WHERE id = $1", [publisher]);
  if (known.length === 0) throw new HttpError(404, "not_found", "no such publisher");
  const rows = await db.query<KeyRow>("SELECT kid, public_key, valid_from, valid_until, revoked_at FROM publisher_keys WHERE publisher_id = $1 ORDER BY valid_from, kid", [publisher]);
  const iso = (v: unknown) => toDate(v)?.toISOString() ?? null;
  return json(
    { keys: rows.map((k) => ({ kid: k.kid, publicKey: encodeBase64Url(toBytes(k.public_key)), validFrom: iso(k.valid_from), validUntil: iso(k.valid_until), revokedAt: iso(k.revoked_at) })) },
    200,
    { "cache-control": "public, max-age=60" },
  );
}

// ---------------------------------------------------------------- revocation

async function revokeRevision(context: Context, match: RegExpExecArray): Promise<Response> {
  const publisher = await authenticate(context);
  const mediaId = mediaIdFrom(match[1]!);
  const owner = await context.db.query<{ publisher_id: string }>("SELECT publisher_id FROM media WHERE id = $1", [mediaId]);
  if (!owner[0]) throw new HttpError(404, "not_found", "no such media ID");
  if (owner[0].publisher_id !== publisher) throw new HttpError(403, "forbidden", "this media ID belongs to another publisher");
  const rows = await context.db.query(
    "UPDATE manifests SET revoked_at = COALESCE(revoked_at, $3) WHERE media_id = $1 AND revision = $2 RETURNING revision",
    [mediaId, Number(match[2]), context.now.toISOString()],
  );
  if (rows.length === 0) throw new HttpError(404, "not_found", "no such revision");
  return json({ mediaId: urn(mediaId), revision: Number(match[2]), revoked: true });
}

async function revokeKey(context: Context, match: RegExpExecArray): Promise<Response> {
  const publisher = await authenticate(context);
  const target = decodeURIComponent(match[1]!);
  const kid = decodeURIComponent(match[2]!);
  if (target !== publisher) throw new HttpError(403, "forbidden", "the token does not belong to this publisher");
  if (!KID.test(kid)) throw new HttpError(400, "invalid_request", "invalid key identifier");
  const rows = await context.db.query(
    "UPDATE publisher_keys SET revoked_at = COALESCE(revoked_at, $3) WHERE publisher_id = $1 AND kid = $2 RETURNING kid",
    [publisher, kid, context.now.toISOString()],
  );
  if (rows.length === 0) throw new HttpError(404, "not_found", "no such key");
  return json({ publisher, kid, revoked: true });
}
