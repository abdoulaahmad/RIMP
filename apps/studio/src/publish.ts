/**
 * Fingerprinting, signing and registering (FR-34). The private key is read
 * from a file the publisher picks, used once, and dropped: it is imported as
 * a key that cannot be exported again, and no copy of the file's text is kept.
 */
import { fingerprintVideo, openFrameGrabber, summarizeFingerprint, type FingerprintResult } from "@rimp/fingerprint";
import type { Manifest } from "@rimp/spec";
import { parseTrustPolicy, signEnvelope, verifyEnvelope } from "@rimp/trust";

export class Cancelled extends Error {}

export async function fingerprint(src: string, onProgress: (done: number, total: number) => void, cancelled: () => boolean): Promise<FingerprintResult> {
  const grabber = await openFrameGrabber(src);
  try {
    return await fingerprintVideo(grabber, {
      onProgress: (done, total) => {
        if (cancelled()) throw new Cancelled();
        onProgress(done, total);
      },
    });
  } finally {
    grabber.close();
  }
}

interface PrivateJwk {
  kty?: unknown;
  crv?: unknown;
  d?: unknown;
  x?: unknown;
}

/** The public half of a private key file, for showing and for the trust policy. Throws a readable message. */
export async function publicKeyOf(file: Blob): Promise<string> {
  return (await readKey(file)).publicKey;
}

async function readKey(file: Blob): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  let jwk: PrivateJwk;
  try {
    jwk = JSON.parse(await file.text()) as PrivateJwk;
  } catch {
    throw new Error("That file is not a key file: it is not JSON.");
  }
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.d !== "string" || typeof jwk.x !== "string") {
    throw new Error("That file is not an Ed25519 private key in JWK form.");
  }
  try {
    const privateKey = await crypto.subtle.importKey("jwk", jwk as JsonWebKey, { name: "Ed25519" }, false, ["sign"]);
    return { privateKey, publicKey: jwk.x };
  } catch {
    throw new Error("The key file could not be read as an Ed25519 private key.");
  }
}

export interface Signed {
  envelope: string;
  publicKey: string;
}

/** Signs, then checks the result the way a player would, so a bad envelope never leaves the studio. */
export async function sign(manifest: Manifest, block: Uint8Array<ArrayBuffer>, keyFile: Blob, kid: string): Promise<Signed> {
  const { privateKey, publicKey } = await readKey(keyFile);
  const envelope = await signEnvelope({ manifest, fingerprint: await summarizeFingerprint(block) }, privateKey, kid);
  const policy = parseTrustPolicy({ publishers: { [manifest.publisher]: { keys: [{ kid, publicKey }], registries: [] } } });
  if (!policy.ok) throw new Error(policy.message);
  const verified = await verifyEnvelope(envelope, policy.policy, { requireFingerprint: true });
  if (!verified.ok) throw new Error(`The signed envelope does not verify: ${verified.message}`);
  return { envelope, publicKey };
}

const base64Url = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export type Registered = { ok: true; status: number } | { ok: false; status: number; message: string };

/** Sends the envelope and fingerprint to a registry. The token goes in this one request and nowhere else. */
export async function register(registry: string, token: string, envelope: string, block: Uint8Array): Promise<Registered> {
  let url: URL;
  try {
    url = new URL(`${registry.trim().replace(/\/+$/, "")}/v1/media`);
  } catch {
    return { ok: false, status: 0, message: "That is not a registry address." };
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return { ok: false, status: 0, message: "A registry address must begin with https://." };
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json", authorization: `Bearer ${token.trim()}` },
      body: JSON.stringify({ envelope, fingerprint: base64Url(block) }),
    });
  } catch {
    return { ok: false, status: 0, message: "The registry could not be reached, or it does not accept registrations from this site." };
  }
  if (response.ok) return { ok: true, status: response.status };
  let message = `The registry answered ${response.status}.`;
  try {
    const body = (await response.json()) as { error?: { message?: string } | string; message?: string };
    const said = typeof body.error === "string" ? body.error : (body.error?.message ?? body.message);
    if (said) message = `The registry refused: ${said}`;
  } catch {
    // no readable body; the status is all there is
  }
  return { ok: false, status: response.status, message };
}

/** A new key pair. The private half is returned as file text for the publisher to save; nothing is kept here. */
export async function generateKeyFile(): Promise<{ privateJwk: string; publicKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { privateJwk: JSON.stringify(jwk, null, 2) + "\n", publicKey: jwk.x! };
}
