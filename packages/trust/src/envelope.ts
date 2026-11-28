/**
 * The signed envelope: a JWS in compact form (RFC 7515) signed with Ed25519
 * (RFC 8037, alg "EdDSA"). The signature covers the exact bytes received, so
 * no canonical form of JSON is involved.
 *
 * Payload: { "manifest": {...}, "fingerprint": { "algorithm", "count", "sha256" } }
 * The fingerprint summary may be absent on the sidecar path (decision D17).
 */
import { parseJsonText, validateManifest, type Manifest, type SkippedInteraction } from "@rimp/core";
import { LIMITS } from "@rimp/spec";
import { decodeBase64Url, encodeBase64Url } from "./base64url.ts";
import type { TrustPolicy } from "./policy.ts";

/** Room for the manifest, the fingerprint summary and base64 expansion. */
export const ENVELOPE_MAX_CHARS = Math.ceil(((LIMITS.manifestBytes + 1024) * 4) / 3) + 1024;
const PAYLOAD_MAX_BYTES = LIMITS.manifestBytes + 1024;
const KID = /^[A-Za-z0-9._-]{1,64}$/;
const SHA256_B64URL = /^[A-Za-z0-9_-]{43}$/;

export interface FingerprintSummary {
  algorithm: "pdq-256";
  count: number;
  /** Base64url SHA-256 digest of the fingerprint block. */
  sha256: string;
}

export type EnvelopeErrorCode =
  | "malformed" // not a compact JWS, or a header or payload we cannot read
  | "unsupported_algorithm"
  | "untrusted_publisher" // the publisher is not in the trust policy
  | "unknown_key" // the publisher is trusted but this key is not pinned
  | "bad_signature"
  | "invalid_manifest"
  | "missing_fingerprint";

export type VerifyResult =
  | {
      ok: true;
      manifest: Manifest;
      skipped: SkippedInteraction[];
      fingerprint: FingerprintSummary | null;
      kid: string;
    }
  | { ok: false; code: EnvelopeErrorCode; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const utf8 = new TextEncoder();

/** Check an Ed25519 signature over the JWS signing input. */
export async function verifySignature(
  signingInput: string,
  signature: Uint8Array<ArrayBuffer>,
  publicKey: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  try {
    const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature, utf8.encode(signingInput));
  } catch {
    return false;
  }
}

function fingerprintSummary(value: unknown): FingerprintSummary | null | "invalid" {
  if (value === undefined) return null;
  if (!isObject(value)) return "invalid";
  const { algorithm, count, sha256 } = value;
  if (algorithm !== "pdq-256") return "invalid";
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 1_000_000) return "invalid";
  if (typeof sha256 !== "string" || !SHA256_B64URL.test(sha256)) return "invalid";
  return { algorithm, count, sha256 };
}

export interface VerifyOptions {
  /** Recovery sets this: the manifest must be bound to a fingerprint (FR-22). */
  requireFingerprint?: boolean;
}

/**
 * Verify an envelope against the trust policy (FR-9).
 *
 * The publisher named inside the unverified payload is used only to choose
 * which pinned key to try. Nothing from the payload is returned or acted on
 * unless the signature then verifies with that publisher's key, so a manifest
 * cannot claim one publisher while being signed by another.
 */
export async function verifyEnvelope(envelope: string, policy: TrustPolicy, options: VerifyOptions = {}): Promise<VerifyResult> {
  const fail = (code: EnvelopeErrorCode, message: string): VerifyResult => ({ ok: false, code, message });

  if (typeof envelope !== "string" || envelope.length > ENVELOPE_MAX_CHARS) return fail("malformed", "envelope is missing or too large");
  const parts = envelope.split(".");
  if (parts.length !== 3) return fail("malformed", "envelope is not a compact JWS");
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const headerBytes = decodeBase64Url(headerPart);
  const payloadBytes = decodeBase64Url(payloadPart);
  const signature = decodeBase64Url(signaturePart);
  if (!headerBytes || !payloadBytes || !signature || headerPart === "" || payloadPart === "") {
    return fail("malformed", "envelope is not valid base64url");
  }

  let headerText: string;
  let payloadText: string;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    headerText = decoder.decode(headerBytes);
    payloadText = decoder.decode(payloadBytes);
  } catch {
    return fail("malformed", "envelope is not valid UTF-8");
  }

  const header = parseJsonText(headerText, 1024, 2);
  if (!header.ok || !isObject(header.value)) return fail("malformed", "envelope header is unreadable");
  // Exactly one algorithm is accepted. "none" and everything else are refused.
  if (header.value.alg !== "EdDSA") return fail("unsupported_algorithm", "only EdDSA signatures are accepted");
  // An unknown critical extension must not be ignored (RFC 7515, 4.1.11).
  if ("crit" in header.value || "b64" in header.value) return fail("malformed", "envelope header uses unsupported extensions");
  const kid = header.value.kid;
  if (typeof kid !== "string" || !KID.test(kid)) return fail("malformed", "envelope header has no usable kid");

  const payload = parseJsonText(payloadText, PAYLOAD_MAX_BYTES, LIMITS.nestingDepth + 1);
  if (!payload.ok || !isObject(payload.value)) return fail("malformed", "envelope payload is unreadable");
  const claimed = isObject(payload.value.manifest) ? payload.value.manifest.publisher : undefined;
  if (typeof claimed !== "string") return fail("malformed", "envelope payload names no publisher");

  const publisher = policy.publishers.get(claimed);
  if (!publisher) return fail("untrusted_publisher", "the publisher is not in the trust policy");
  const pinned = publisher.keys.find((k) => k.kid === kid);
  if (!pinned) return fail("unknown_key", "the signing key is not pinned for this publisher");

  if (!(await verifySignature(`${headerPart}.${payloadPart}`, signature, pinned.publicKey))) {
    return fail("bad_signature", "the signature does not verify");
  }

  // From here the payload is known to come from the pinned publisher.
  const result = validateManifest(payload.value.manifest);
  if (!result.ok) return fail("invalid_manifest", `${result.error.path}: ${result.error.message}`);
  const fingerprint = fingerprintSummary(payload.value.fingerprint);
  if (fingerprint === "invalid") return fail("malformed", "the fingerprint summary is invalid");
  if (options.requireFingerprint && fingerprint === null) return fail("missing_fingerprint", "the envelope is not bound to a fingerprint");

  return { ok: true, manifest: result.manifest, skipped: result.skipped, fingerprint, kid };
}

/**
 * Create an envelope. Used by publisher tools; a player never signs.
 * `manifest` is serialised once and those bytes are what is signed.
 */
export async function signEnvelope(
  payload: { manifest: unknown; fingerprint?: FingerprintSummary },
  privateKey: CryptoKey,
  kid: string,
): Promise<string> {
  if (!KID.test(kid)) throw new Error("kid must be 1 to 64 letters, digits, dots, hyphens or underscores");
  const header = encodeBase64Url(utf8.encode(JSON.stringify({ alg: "EdDSA", kid, typ: "rimp+jws" })));
  const body = encodeBase64Url(utf8.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign({ name: "Ed25519" }, privateKey, utf8.encode(`${header}.${body}`));
  return `${header}.${body}.${encodeBase64Url(new Uint8Array(signature))}`;
}
