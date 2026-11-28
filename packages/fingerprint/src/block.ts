/**
 * The fingerprint block: the binary form of a video's descriptors (FR-18).
 *
 *   offset 0   4 bytes   "RFP1"
 *          4   1 byte    algorithm, 1 = PDQ 256-bit
 *          5   3 bytes   zero
 *          8   4 bytes   record count, little-endian
 *         12   37 bytes per record: 32-byte hash, 4-byte time in ms (little-endian), 1-byte quality
 *
 * Records are in order of time.
 */
export interface Descriptor {
  hash: Uint8Array;
  timeMs: number;
  quality: number;
}

export const RECORD_BYTES = 37;
export const HEADER_BYTES = 12;
export const MAX_RECORDS = 1_000_000;
const MAGIC = [0x52, 0x46, 0x50, 0x31]; // "RFP1"

export function serializeFingerprint(records: readonly Descriptor[]): Uint8Array<ArrayBuffer> {
  if (records.length > MAX_RECORDS) throw new RangeError("too many records");
  const bytes = new Uint8Array(HEADER_BYTES + records.length * RECORD_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set(MAGIC, 0);
  bytes[4] = 1;
  view.setUint32(8, records.length, true);
  let previous = -1;
  records.forEach((record, n) => {
    if (record.hash.length !== 32) throw new RangeError("a hash must be 32 bytes");
    if (!Number.isInteger(record.timeMs) || record.timeMs < 0 || record.timeMs > 0xffffffff) throw new RangeError("time out of range");
    if (record.timeMs <= previous) throw new RangeError("records must be in order of time, without repeats");
    if (!Number.isInteger(record.quality) || record.quality < 0 || record.quality > 100) throw new RangeError("quality out of range");
    previous = record.timeMs;
    const at = HEADER_BYTES + n * RECORD_BYTES;
    bytes.set(record.hash, at);
    view.setUint32(at + 32, record.timeMs, true);
    bytes[at + 36] = record.quality;
  });
  return bytes;
}

/** Returns null for anything that is not a well-formed block. */
export function parseFingerprint(bytes: Uint8Array): Descriptor[] | null {
  if (bytes.length < HEADER_BYTES) return null;
  if (MAGIC.some((b, i) => bytes[i] !== b)) return null;
  if (bytes[4] !== 1 || bytes[5] !== 0 || bytes[6] !== 0 || bytes[7] !== 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(8, true);
  if (count > MAX_RECORDS || bytes.length !== HEADER_BYTES + count * RECORD_BYTES) return null;
  const records: Descriptor[] = [];
  let previous = -1;
  for (let n = 0; n < count; n++) {
    const at = HEADER_BYTES + n * RECORD_BYTES;
    const timeMs = view.getUint32(at + 32, true);
    const quality = bytes[at + 36]!;
    if (timeMs <= previous || quality > 100) return null;
    previous = timeMs;
    records.push({ hash: bytes.slice(at, at + 32), timeMs, quality });
  }
  return records;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The summary a publisher signs: it binds a manifest to this exact block. */
export async function summarizeFingerprint(block: Uint8Array<ArrayBuffer>): Promise<{ algorithm: "pdq-256"; count: number; sha256: string }> {
  const records = parseFingerprint(block);
  if (!records) throw new Error("not a fingerprint block");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", block));
  return { algorithm: "pdq-256", count: records.length, sha256: base64Url(digest) };
}

export interface Coverage {
  /** Grid points on the timeline. */
  slots: number;
  /** Grid points with a usable descriptor. */
  usable: number;
  /** Share of the timeline left without one, 0 to 1 (FR-17). */
  uncovered: number;
}

/** How much of the sampling grid has a usable descriptor. */
export function coverage(records: readonly Descriptor[], durationMs: number, intervalMs: number): Coverage {
  const slots = Math.max(1, Math.ceil(durationMs / intervalMs));
  const seen = new Set<number>();
  for (const r of records) if (r.timeMs % intervalMs === 0 && r.timeMs < durationMs) seen.add(r.timeMs / intervalMs);
  return { slots, usable: seen.size, uncovered: 1 - seen.size / slots };
}
