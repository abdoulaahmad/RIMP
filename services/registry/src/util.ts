import { decodeBase64Url, encodeBase64Url } from "@rimp/trust";

export { decodeBase64Url, encodeBase64Url };

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

export const utf8 = (text: string) => new TextEncoder().encode(text);

/** A 32-byte hash as the 256-character string of 0s and 1s Postgres reads as bit(256). */
export function toBitString(hash: Uint8Array): string {
  let out = "";
  for (const b of hash) out += b.toString(2).padStart(8, "0");
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Accepts `urn:uuid:<uuid>` or a bare UUID; returns the bare, lower-case UUID or null. */
export function bareUuid(value: string): string | null {
  const id = value.startsWith("urn:uuid:") ? value.slice(9) : value;
  return UUID.test(id) ? id : null;
}

export const urn = (uuid: string) => `urn:uuid:${uuid}`;

/** Database drivers differ in how they hand back bytea. */
export function toBytes(value: unknown): Uint8Array<ArrayBuffer> {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (typeof value === "string" && value.startsWith("\\x")) {
    return Uint8Array.from(value.slice(2).match(/../g) ?? [], (h) => parseInt(h, 16));
  }
  throw new TypeError("unexpected bytea value");
}

export const toDate = (value: unknown): Date | null => (value == null ? null : value instanceof Date ? value : new Date(String(value)));
