/**
 * Operator tasks. Publishers, keys and tokens are set up by the registry's
 * operator, not through the public API (API specification, "Not in the MVP").
 */
import type { Db } from "./db.ts";
import { decodeBase64Url, encodeBase64Url, sha256, utf8 } from "./util.ts";

const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const KID = /^[A-Za-z0-9._-]{1,64}$/;

export async function addPublisher(db: Db, domain: string): Promise<void> {
  if (!DOMAIN.test(domain)) throw new Error("publisher must be a lower-case domain name");
  await db.query("INSERT INTO publishers (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [domain]);
}

export async function addKey(db: Db, domain: string, kid: string, publicKeyBase64Url: string): Promise<void> {
  if (!KID.test(kid)) throw new Error("kid must be 1 to 64 letters, digits, dots, hyphens or underscores");
  const key = decodeBase64Url(publicKeyBase64Url);
  if (!key || key.length !== 32) throw new Error("public key must be 32 bytes, base64url");
  await db.query("INSERT INTO publisher_keys (publisher_id, kid, public_key) VALUES ($1, $2, $3)", [domain, kid, key]);
}

/** Creates a registration token and returns it. It is shown once; only its hash is kept. */
export async function issueToken(db: Db, domain: string): Promise<string> {
  const token = `rimp_${encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
  await db.query("INSERT INTO publisher_tokens (token_hash, publisher_id) VALUES ($1, $2)", [await sha256(utf8(token)), domain]);
  return token;
}

/** Stores a token chosen by the caller. For local development and tests only; real tokens come from issueToken. */
export async function addToken(db: Db, domain: string, token: string): Promise<void> {
  await db.query("INSERT INTO publisher_tokens (token_hash, publisher_id) VALUES ($1, $2) ON CONFLICT (token_hash) DO NOTHING", [await sha256(utf8(token)), domain]);
}

export async function revokeToken(db: Db, token: string): Promise<boolean> {
  const rows = await db.query("UPDATE publisher_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING publisher_id", [await sha256(utf8(token))]);
  return rows.length > 0;
}

export async function revokeKey(db: Db, domain: string, kid: string): Promise<boolean> {
  const rows = await db.query("UPDATE publisher_keys SET revoked_at = now() WHERE publisher_id = $1 AND kid = $2 AND revoked_at IS NULL RETURNING kid", [domain, kid]);
  return rows.length > 0;
}
