/**
 * The trust policy: which publishers a host accepts, with which keys (FR-9).
 * It is supplied by the host page, never by a manifest or a registry.
 */
import { decodeBase64Url } from "./base64url.ts";

const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const KID = /^[A-Za-z0-9._-]{1,64}$/;

export interface PinnedKey {
  kid: string;
  /** Raw Ed25519 public key, 32 bytes. */
  publicKey: Uint8Array<ArrayBuffer>;
}

export interface TrustedPublisher {
  keys: PinnedKey[];
  registries: string[];
}

export interface TrustPolicy {
  publishers: Map<string, TrustedPublisher>;
  /** Extra link destinations, matched exactly, beyond each publisher's own domain. */
  allowedDomains: string[];
  cacheLifetimeHours: number;
}

export type PolicyResult = { ok: true; policy: TrustPolicy } | { ok: false; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Read a trust policy from its JSON form:
 *
 *   { "publishers": { "example.org": { "keys": [{ "kid": "2026-11", "publicKey": "<base64url>" }],
 *                                      "registries": ["https://registry.example.org"] } },
 *     "allowedDomains": [], "cacheLifetimeHours": 24 }
 *
 * A policy with any fault is refused whole: a host that mistypes its policy
 * gets no interactions, not a weaker policy.
 */
export function parseTrustPolicy(value: unknown): PolicyResult {
  const bad = (message: string): PolicyResult => ({ ok: false, message: `trust policy: ${message}` });
  if (!isObject(value) || !isObject(value.publishers)) return bad("publishers is required");

  const publishers = new Map<string, TrustedPublisher>();
  for (const [domain, entry] of Object.entries(value.publishers)) {
    if (!DOMAIN.test(domain)) return bad(`"${domain}" is not a lower-case domain name`);
    if (!isObject(entry) || !Array.isArray(entry.keys)) return bad(`${domain}: keys is required`);
    const keys: PinnedKey[] = [];
    for (const k of entry.keys) {
      if (!isObject(k) || typeof k.kid !== "string" || !KID.test(k.kid)) return bad(`${domain}: a key needs a kid`);
      const publicKey = typeof k.publicKey === "string" ? decodeBase64Url(k.publicKey) : null;
      if (!publicKey || publicKey.length !== 32) return bad(`${domain}: key ${k.kid} is not a 32-byte Ed25519 public key`);
      if (keys.some((other) => other.kid === k.kid)) return bad(`${domain}: kid ${k.kid} appears twice`);
      keys.push({ kid: k.kid, publicKey });
    }
    const registries: string[] = [];
    for (const r of Array.isArray(entry.registries) ? entry.registries : []) {
      // Plain http is accepted for a registry on this machine only, for development.
      const local = typeof r === "string" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(r);
      if (typeof r !== "string" || (!/^https:\/\//.test(r) && !local) || !URL.canParse(r)) return bad(`${domain}: a registry must be an https address`);
      registries.push(r);
    }
    publishers.set(domain, { keys, registries });
  }

  const allowedDomains: string[] = [];
  for (const d of Array.isArray(value.allowedDomains) ? value.allowedDomains : []) {
    if (typeof d !== "string" || !DOMAIN.test(d)) return bad("allowedDomains must be lower-case domain names");
    allowedDomains.push(d);
  }
  const hours = value.cacheLifetimeHours ?? 24;
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0) return bad("cacheLifetimeHours must be a number");

  return { ok: true, policy: { publishers, allowedDomains, cacheLifetimeHours: hours } };
}
