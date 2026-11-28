/**
 * Talks to one registry. Everything a registry returns is untrusted: shapes
 * and sizes are checked here, and nothing is acted on until the player has
 * verified a signature (FR-9, FR-22).
 */
import { ENVELOPE_MAX_CHARS, encodeBase64Url } from "@rimp/trust";

export interface Anchor {
  /** Time in the received video, in milliseconds. */
  t: number;
  /** Time in the reference video. */
  refT: number;
  /** Differing bits between the two frames' hashes. */
  distance: number;
}

export interface Candidate {
  mediaId: string;
  publisher: string;
  latestRevision: number;
  anchors: Anchor[];
}

export interface ManifestState {
  latestRevision: number;
  revokedRevisions: number[];
}

export interface RegistryClient {
  readonly baseUrl: string;
  /** Candidates for a set of frame descriptors. Only the hashes and their times are sent (NFR-6). */
  resolve(descriptors: readonly { timeMs: number; hash: Uint8Array }[], publishers: readonly string[]): Promise<Candidate[]>;
  manifestState(mediaId: string): Promise<ManifestState | null>;
  envelope(mediaId: string, revision: number): Promise<{ envelope: string; revoked: boolean } | null>;
  fingerprint(mediaId: string): Promise<Uint8Array<ArrayBuffer> | null>;
}

export interface ClientOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const MEDIA_ID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_JSON_CHARS = ENVELOPE_MAX_CHARS + 4096;
const MAX_FINGERPRINT_BYTES = 1024 * 1024;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

export function createRegistryClient(baseUrl: string, options: ClientOptions = {}): RegistryClient {
  const root = baseUrl.replace(/\/+$/, "");
  if (!/^https:\/\//.test(root) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(root)) {
    throw new Error("a registry address must be https");
  }
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  /** A response, or null for "not found". Any other failure throws. */
  async function request(path: string, init?: RequestInit): Promise<Response | null> {
    const response = await doFetch(root + path, { ...init, credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`registry answered ${response.status}`);
    return response;
  }
  async function json(path: string, init?: RequestInit): Promise<Record<string, unknown> | null> {
    const response = await request(path, init);
    if (!response) return null;
    const text = await response.text();
    if (text.length > MAX_JSON_CHARS) throw new Error("registry response is too large");
    const value: unknown = JSON.parse(text);
    if (!isObject(value)) throw new Error("registry response is not an object");
    return value;
  }
  const idPath = (mediaId: string) => {
    if (!MEDIA_ID.test(mediaId)) throw new Error("not a media ID");
    return mediaId.slice(9);
  };

  return {
    baseUrl: root,

    async resolve(descriptors, publishers) {
      const body = {
        algorithm: "pdq-256",
        publishers: [...publishers],
        descriptors: descriptors.slice(0, 32).map((d) => ({ t: Math.round(d.timeMs), hash: encodeBase64Url(d.hash) })),
      };
      const value = await json("/v1/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!value || !Array.isArray(value.candidates)) throw new Error("registry response has no candidates");
      const wanted = new Set(publishers);
      const candidates: Candidate[] = [];
      for (const c of value.candidates.slice(0, 16) as unknown[]) {
        if (!isObject(c) || typeof c.mediaId !== "string" || !MEDIA_ID.test(c.mediaId)) continue;
        // A candidate from a publisher that was not asked for is dropped before any further work (FR-9).
        if (typeof c.publisher !== "string" || !wanted.has(c.publisher)) continue;
        if (!isCount(c.latestRevision, 2147483647) || c.latestRevision < 1 || !Array.isArray(c.anchors)) continue;
        const anchors: Anchor[] = [];
        for (const a of c.anchors.slice(0, 256) as unknown[]) {
          if (isObject(a) && isCount(a.t, 86_400_000) && isCount(a.refT, 86_400_000) && isCount(a.distance, 256)) {
            anchors.push({ t: a.t, refT: a.refT, distance: a.distance });
          }
        }
        if (anchors.length > 0) candidates.push({ mediaId: c.mediaId, publisher: c.publisher, latestRevision: c.latestRevision, anchors });
      }
      return candidates;
    },

    async manifestState(mediaId) {
      const value = await json(`/v1/manifests/${idPath(mediaId)}`);
      if (!value) return null;
      if (!isCount(value.latestRevision, 2147483647) || !Array.isArray(value.revokedRevisions)) throw new Error("registry response is malformed");
      return { latestRevision: value.latestRevision, revokedRevisions: value.revokedRevisions.filter((r): r is number => isCount(r, 2147483647)).slice(0, 10_000) };
    },

    async envelope(mediaId, revision) {
      const value = await json(`/v1/manifests/${idPath(mediaId)}/${revision}`);
      if (!value) return null;
      if (typeof value.envelope !== "string" || value.envelope.length > ENVELOPE_MAX_CHARS) throw new Error("registry response is malformed");
      return { envelope: value.envelope, revoked: value.revoked === true };
    },

    async fingerprint(mediaId) {
      const response = await request(`/v1/media/${idPath(mediaId)}/fingerprint`);
      if (!response) return null;
      if (Number(response.headers.get("content-length")) > MAX_FINGERPRINT_BYTES) throw new Error("fingerprint is too large");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_FINGERPRINT_BYTES) throw new Error("fingerprint is too large");
      return bytes;
    },
  };
}

/** What a registry says about a manifest the player already holds (FR-13). */
export interface UpdateInfo {
  envelope?: string;
  revoked?: boolean;
}

/**
 * Asks registries, in order, whether a newer revision exists or the current
 * one has been revoked. The answer is a hint: a newer envelope is verified by
 * the player like any other, and a false "revoked" can only remove
 * interactions, never add them. A registry that fails is skipped.
 */
export function registryUpdateSource(clients: readonly RegistryClient[]) {
  return async (current: { mediaId: string; publisher: string; revision: number }): Promise<UpdateInfo | undefined> => {
    for (const client of clients) {
      try {
        const state = await client.manifestState(current.mediaId);
        if (!state) continue;
        const revoked = new Set(state.revokedRevisions);
        const info: UpdateInfo = {};
        if (revoked.has(current.revision)) info.revoked = true;
        // The newest revision above ours that has not been revoked; look at a few at most.
        let looked = 0;
        for (let r = state.latestRevision; r > current.revision && looked < 4; r--) {
          if (revoked.has(r)) continue;
          looked++;
          const stored = await client.envelope(current.mediaId, r);
          if (stored && !stored.revoked) {
            info.envelope = stored.envelope;
            break;
          }
        }
        return info.envelope !== undefined || info.revoked ? info : undefined;
      } catch {
        continue;
      }
    }
    return undefined;
  };
}
