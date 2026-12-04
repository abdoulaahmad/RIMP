/**
 * Untrusted candidate discovery for viewer-hosted players (e.g. apps/player).
 *
 * Unlike `recover()`, this helper looks up candidates from publishers that are
 * NOT yet pinned in the viewer's trust policy. It NEVER activates a manifest:
 * it checks cryptographic self-consistency against the registry's advertised
 * key and verifies that the received video's pixels match the signed
 * fingerprint, returning verified candidates only so the viewer can make an
 * informed Trust-on-First-Sight decision.
 */
import { isExpired } from "@rimp/core";
import { parseFingerprint, summarizeFingerprint, type Descriptor } from "@rimp/fingerprint";
import { decodeBase64Url, parseTrustPolicy, verifyEnvelope } from "@rimp/trust";
import type { Manifest } from "@rimp/spec";
import { estimateOffset, rankOffsets, type AlignOptions } from "./align.ts";
import { createRegistryClient, type PublisherKeyRecord, type RegistryClient } from "./client.ts";
import type { SecondLookGuide } from "./recover.ts";

export interface DiscoveredCandidate {
  registry: string;
  mediaId: string;
  publisher: string;
  kid: string;
  /** Base64url 32-byte Ed25519 public key advertised by the registry. */
  publicKey: string;
  /** Human-readable SHA-256 fingerprint (first 16 bytes, colon-separated uppercase hex). */
  keyFingerprint: string;
  envelope: string;
  manifest: Manifest;
  offsetMs: number;
  uncertaintyMs: number;
  support: number;
  samples: number;
  look: "first" | "second";
}

export interface DiscoverOptions {
  fetch?: typeof fetch;
  /** Publishers already pinned by the viewer; skipped during untrusted discovery. */
  excludePublishers?: ReadonlySet<string>;
  align?: Partial<AlignOptions>;
  clientFor?: (registry: string) => RegistryClient;
  maxCandidates?: number;
  now?: () => number;
  secondLook?: (guide: SecondLookGuide) => Promise<readonly Pick<Descriptor, "hash" | "timeMs">[]>;
}

/** Format a SHA-256 fingerprint of a 32-byte raw Ed25519 public key for visual comparison. */
export async function formatKeyFingerprint(publicKeyBase64Url: string): Promise<string> {
  const raw = decodeBase64Url(publicKeyBase64Url);
  if (!raw || raw.length !== 32) throw new Error("expected a 32-byte Ed25519 public key");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) {
    const hi = digest[i]!.toString(16).padStart(2, "0");
    const lo = digest[i + 1]!.toString(16).padStart(2, "0");
    groups.push((hi + lo).toUpperCase());
  }
  return groups.join(":");
}

function isKeyActive(key: PublisherKeyRecord, nowMs: number): boolean {
  if (key.revokedAt !== null) return false;
  if (key.validUntil !== null) {
    const until = Date.parse(key.validUntil);
    if (!Number.isFinite(until) || until <= nowMs) return false;
  }
  return true;
}

export async function discoverCandidates(
  samples: readonly Pick<Descriptor, "hash" | "timeMs">[],
  registryUrl: string,
  options: DiscoverOptions = {},
): Promise<DiscoveredCandidate[]> {
  if (samples.length < 6) return [];
  const nowMs = (options.now ?? (() => Date.now()))();

  let client: RegistryClient;
  try {
    client = options.clientFor?.(registryUrl) ?? createRegistryClient(registryUrl, options.fetch ? { fetch: options.fetch } : {});
  } catch {
    return [];
  }

  let candidates;
  try {
    const step = Math.max(1, Math.ceil(samples.length / 32));
    candidates = await client.resolve(samples.filter((_, n) => n % step === 0));
  } catch {
    return [];
  }

  const excluded = options.excludePublishers;
  const unpinned = excluded ? candidates.filter((c) => !excluded.has(c.publisher)) : candidates;
  const discovered: DiscoveredCandidate[] = [];
  const keysCache = new Map<string, PublisherKeyRecord[] | null>();

  for (const candidate of unpinned.slice(0, options.maxCandidates ?? 3)) {
    try {
      let keys = keysCache.get(candidate.publisher);
      if (keys === undefined) {
        keys = await client.publisherKeys(candidate.publisher);
        keysCache.set(candidate.publisher, keys);
      }
      const activeKeys = (keys ?? []).filter((k) => isKeyActive(k, nowMs));
      if (activeKeys.length === 0) continue;

      const stored = await client.envelope(candidate.mediaId, candidate.latestRevision);
      if (!stored || stored.revoked) continue;

      // Build a temporary, non-activating inspection policy solely to check
      // self-consistency against the registry-advertised key before prompting.
      const parsed = parseTrustPolicy({
        publishers: {
          [candidate.publisher]: {
            keys: activeKeys.map((k) => ({ kid: k.kid, publicKey: k.publicKey })),
            registries: [],
          },
        },
      });
      if (!parsed.ok) continue;

      const verified = await verifyEnvelope(stored.envelope, parsed.policy, { requireFingerprint: true });
      if (!verified.ok) continue;
      if (verified.manifest.mediaId !== candidate.mediaId || verified.manifest.publisher !== candidate.publisher) continue;
      if (isExpired(verified.manifest, nowMs)) continue;

      const matchedKey = activeKeys.find((k) => k.kid === verified.kid);
      if (!matchedKey) continue;

      const block = await client.fingerprint(candidate.mediaId);
      const records = block && parseFingerprint(block);
      if (!block || !records) continue;
      const summary = await summarizeFingerprint(block);
      if (summary.sha256 !== verified.fingerprint!.sha256 || summary.count !== verified.fingerprint!.count) continue;

      let aligned = estimateOffset(samples, records, options.align);
      let look: "first" | "second" = "first";
      let compared = samples.length;
      if (!aligned.ok && aligned.reason !== "no_match" && options.secondLook) {
        const again = await options
          .secondLook({
            reference: records,
            offsets: rankOffsets(samples, records, 2, 1000, options.align).map((o) => o.offsetMs),
            decided: (s) => estimateOffset(s, records, options.align).ok,
          })
          .catch(() => []);
        const retry = estimateOffset(again, records, options.align);
        if (retry.ok) {
          aligned = retry;
          look = "second";
          compared = again.length;
        }
      }
      if (!aligned.ok) continue;

      discovered.push({
        registry: client.baseUrl,
        mediaId: verified.manifest.mediaId,
        publisher: verified.manifest.publisher,
        kid: verified.kid,
        publicKey: matchedKey.publicKey,
        keyFingerprint: await formatKeyFingerprint(matchedKey.publicKey),
        envelope: stored.envelope,
        manifest: verified.manifest,
        offsetMs: aligned.offsetMs,
        uncertaintyMs: aligned.uncertaintyMs,
        support: aligned.support,
        samples: compared,
        look,
      });
    } catch {
      continue;
    }
  }

  return discovered.sort((a, b) => b.support - a.support);
}
