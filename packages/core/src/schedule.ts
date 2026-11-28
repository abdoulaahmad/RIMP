import type { Interaction, Manifest } from "@rimp/spec";

/**
 * Interactions active at a time on the reference timeline (FR-4).
 * Intervals are half-open: active when start <= t < end.
 */
export function activeInteractions(manifest: Manifest, timeMs: number): Interaction[] {
  if (!Number.isFinite(timeMs)) return [];
  return manifest.interactions.filter((i) => i.start <= timeMs && timeMs < i.end);
}

/** True once the manifest's expiry time has been reached. An expired manifest is not used. */
export function isExpired(manifest: Manifest, nowMs: number): boolean {
  return nowMs >= Date.parse(manifest.expires);
}
