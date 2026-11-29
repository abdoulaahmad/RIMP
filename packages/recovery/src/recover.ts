/**
 * Recovery: from a few frames of a video that arrived with no manifest, to a
 * manifest that is proved to belong to it (FR-20 to FR-24).
 *
 *   1. Ask the registries the host listed, sending only frame descriptors.
 *   2. Drop any candidate whose publisher the host has not pinned.
 *   3. Fetch the candidate's envelope and verify its signature.
 *   4. Fetch its fingerprint and check it against the signed digest.
 *   5. Compare our frames with that signed fingerprint to find the offset.
 *
 * Nothing a registry says is believed. Steps 3 to 5 rest only on the
 * publisher's signature and on what the video looks like. Any failure gives a
 * reason and no manifest.
 */
import { parseFingerprint, summarizeFingerprint, type Descriptor } from "@rimp/fingerprint";
import { verifyEnvelope, type TrustPolicy } from "@rimp/trust";
import type { Manifest } from "@rimp/spec";
import type { SkippedInteraction } from "@rimp/core";
import { estimateOffset, rankOffsets, type AlignFailure, type AlignOptions } from "./align.ts";
import { createRegistryClient, type RegistryClient } from "./client.ts";

export type RecoveryFailure =
  | "no_registry" // the trust policy lists none
  | "consent_declined"
  | "too_few_samples"
  | "not_found" // no registry offered a candidate
  | "not_verified" // candidates were offered, and none survived the checks
  | "ambiguous"; // more than one video fits

export interface CandidateReport {
  registry: string;
  mediaId: string;
  outcome: "accepted" | "envelope_rejected" | "wrong_media" | "fingerprint_missing" | "fingerprint_mismatch" | AlignFailure;
  support?: number;
}

export type RecoveryResult =
  | {
      ok: true;
      manifest: Manifest;
      skipped: SkippedInteraction[];
      registry: string;
      /** Reference time = received time + offsetMs. */
      offsetMs: number;
      uncertaintyMs: number;
      support: number;
      /** Frames compared in the look that decided it, and which look that was. */
      samples: number;
      look: "first" | "second";
      /** The publisher's signed fingerprint, verified. For narrowing the offset afterwards. */
      reference: Descriptor[];
      candidates: CandidateReport[];
    }
  | { ok: false; reason: RecoveryFailure; candidates: CandidateReport[] };

/** What a second look is given to steer it. All of it comes from a fingerprint already verified. */
export interface SecondLookGuide {
  /** The candidate's signed fingerprint. */
  reference: readonly Descriptor[];
  /** Where the first look suggests the received video sits, best first. */
  offsets: number[];
  /** True once the frames gathered so far are accepted; the look can stop there. */
  decided: (samples: readonly Pick<Descriptor, "hash" | "timeMs">[]) => boolean;
}

export interface RecoverOptions {
  fetch?: typeof fetch;
  /** Asked before the first request to each registry (FR-26). Absent means the host has already settled it. */
  consent?: (registry: string) => Promise<boolean>;
  align?: Partial<AlignOptions>;
  /** For tests: supply the clients instead of building them from the policy. */
  clientFor?: (registry: string) => RegistryClient;
  /** Most candidates examined per registry. */
  maxCandidates?: number;
  /**
   * A second set of frames, taken more carefully (frames at rest), for when a
   * verified candidate's fingerprint does not match enough of the first set.
   * Called at most once per candidate. Nothing more is sent to any registry:
   * the second set is compared only with the fingerprint already verified.
   */
  secondLook?: (guide: SecondLookGuide) => Promise<readonly Pick<Descriptor, "hash" | "timeMs">[]>;
}

export async function recover(
  samples: readonly Pick<Descriptor, "hash" | "timeMs">[],
  policy: TrustPolicy,
  options: RecoverOptions = {},
): Promise<RecoveryResult> {
  const reports: CandidateReport[] = [];
  const fail = (reason: RecoveryFailure): RecoveryResult => ({ ok: false, reason, candidates: reports });
  if (samples.length < 6) return fail("too_few_samples");

  // Which publishers each registry is trusted for.
  const registries = new Map<string, string[]>();
  for (const [publisher, entry] of policy.publishers) {
    for (const url of entry.registries) registries.set(url, [...(registries.get(url) ?? []), publisher]);
  }
  if (registries.size === 0) return fail("no_registry");

  const accepted: Extract<RecoveryResult, { ok: true }>[] = [];
  let asked = 0;
  let offered = 0;

  for (const [url, publishers] of registries) {
    if (options.consent && !(await options.consent(url))) continue;
    asked++;
    let client: RegistryClient;
    try {
      client = options.clientFor?.(url) ?? createRegistryClient(url, options.fetch ? { fetch: options.fetch } : {});
    } catch {
      continue;
    }
    let candidates;
    try {
      // The client already drops candidates from publishers we did not ask about.
      // A registry takes at most 32 descriptors. Send a spread of them; all are used for alignment.
      const step = Math.max(1, Math.ceil(samples.length / 32));
      candidates = await client.resolve(samples.filter((_, n) => n % step === 0), publishers);
    } catch {
      continue; // unreachable or misbehaving: as if it had nothing to say
    }

    for (const candidate of candidates.slice(0, options.maxCandidates ?? 3)) {
      offered++;
      const report = (outcome: CandidateReport["outcome"], support?: number) =>
        reports.push({ registry: url, mediaId: candidate.mediaId, outcome, ...(support === undefined ? {} : { support }) });
      try {
        const stored = await client.envelope(candidate.mediaId, candidate.latestRevision);
        if (!stored || stored.revoked) {
          report("envelope_rejected");
          continue;
        }
        const verified = await verifyEnvelope(stored.envelope, policy, { requireFingerprint: true });
        if (!verified.ok) {
          report("envelope_rejected");
          continue;
        }
        // The signed manifest must be for the media and publisher the registry claimed.
        if (verified.manifest.mediaId !== candidate.mediaId || verified.manifest.publisher !== candidate.publisher || !publishers.includes(verified.manifest.publisher)) {
          report("wrong_media");
          continue;
        }
        const block = await client.fingerprint(candidate.mediaId);
        const records = block && parseFingerprint(block);
        if (!block || !records) {
          report("fingerprint_missing");
          continue;
        }
        const summary = await summarizeFingerprint(block);
        if (summary.sha256 !== verified.fingerprint!.sha256 || summary.count !== verified.fingerprint!.count) {
          report("fingerprint_mismatch");
          continue;
        }
        let aligned = estimateOffset(samples, records, options.align);
        let look: "first" | "second" = "first";
        let compared = samples.length;
        if (!aligned.ok && aligned.reason !== "no_match" && options.secondLook) {
          // Some frames matched this signed fingerprint, not enough to be sure. Look again, more carefully.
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
        if (!aligned.ok) {
          report(aligned.reason, aligned.support);
          continue;
        }
        report("accepted", aligned.support);
        accepted.push({
          ok: true,
          manifest: verified.manifest,
          skipped: verified.skipped,
          registry: url,
          offsetMs: aligned.offsetMs,
          uncertaintyMs: aligned.uncertaintyMs,
          support: aligned.support,
          samples: compared,
          look,
          reference: records,
          candidates: reports,
        });
      } catch {
        report("envelope_rejected");
      }
    }
  }

  if (asked === 0) return fail("consent_declined");
  if (accepted.length === 0) return fail(offered === 0 ? "not_found" : "not_verified");

  // The same media from two registries is one answer; keep the higher revision.
  const byMedia = new Map<string, (typeof accepted)[number]>();
  for (const a of accepted) {
    const seen = byMedia.get(a.manifest.mediaId);
    if (!seen || a.manifest.revision > seen.manifest.revision) byMedia.set(a.manifest.mediaId, a);
  }
  const ranked = [...byMedia.values()].sort((a, b) => b.support - a.support);
  // Two different videos both fit: the winner must have at least twice the support of the next.
  if (ranked.length > 1 && ranked[1]!.support * 2 > ranked[0]!.support) return fail("ambiguous");
  return ranked[0]!;
}
