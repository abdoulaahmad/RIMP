/**
 * Maps verified manifest interactions onto the received video's playback
 * timeline, accounting for recovered trim offsets and timing uncertainty.
 */
import type { Action, Manifest } from "@rimp/spec";
import type { RecoveredPlacement } from "@rimp/web";

export interface TimelineMarker {
  id: string;
  label: string;
  actionType: Action["type"];
  /** Copy-local start time in milliseconds (clamped to [0, durationMs]). */
  startMs: number;
  /** Copy-local end time in milliseconds (clamped to [0, durationMs]). */
  endMs: number;
  /** Suggested pause instant inside the marker interval, in milliseconds. */
  seekMs: number;
}

/** One clickable segment on the 1D timeline bar, merging overlapping hotspots cleanly. */
export interface TimelineSegment {
  startMs: number;
  endMs: number;
  seekMs: number;
  markers: TimelineMarker[];
}

export function buildTimelineMarkers(
  manifest: Manifest,
  durationMs: number,
  recovered?: Pick<RecoveredPlacement, "offsetMs" | "uncertaintyMs">,
): TimelineMarker[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return [];
  const offsetMs = recovered?.offsetMs ?? 0;
  const uncertaintyMs = recovered?.uncertaintyMs ?? 0;

  const markers: TimelineMarker[] = [];
  for (const interaction of manifest.interactions) {
    // Match @rimp/web's exact shortening rule: narrow by uncertainty at both ends first.
    const refStart = Math.ceil(interaction.start + uncertaintyMs);
    const refEnd = Math.floor(interaction.end - uncertaintyMs);
    if (refStart >= refEnd) continue;

    // Reference time = received time + offsetMs  ==>  received time = reference time - offsetMs.
    const startMs = Math.max(0, Math.min(durationMs, refStart - offsetMs));
    const endMs = Math.max(0, Math.min(durationMs, refEnd - offsetMs));
    if (endMs <= startMs) continue;

    // Seek slightly past the start edge (up to 150 ms) so boundary rounding never misses the hotspot.
    const seekMs = Math.min(endMs - 1, startMs + Math.min(150, Math.floor((endMs - startMs) / 4)));
    markers.push({
      id: interaction.id,
      label: interaction.label,
      actionType: interaction.action.type,
      startMs,
      endMs,
      seekMs,
    });
  }

  return markers.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
}

/** Merge overlapping hotspot intervals into non-overlapping clickable timeline segments. */
export function groupTimelineSegments(markers: readonly TimelineMarker[]): TimelineSegment[] {
  const segments: TimelineSegment[] = [];
  for (const m of markers) {
    const prev = segments.at(-1);
    if (prev && m.startMs < prev.endMs) {
      prev.endMs = Math.max(prev.endMs, m.endMs);
      prev.markers.push(m);
    } else {
      segments.push({ startMs: m.startMs, endMs: m.endMs, seekMs: m.seekMs, markers: [m] });
    }
  }
  return segments;
}

/** Find the first segment whose active interval begins strictly after `currentMs` (with small tolerance). */
export function nextSegment(segments: readonly TimelineSegment[], currentMs: number): TimelineSegment | null {
  for (const s of segments) {
    if (s.startMs > currentMs + 250) return s;
  }
  return segments[0] ?? null;
}

/** Find the previous segment before `currentMs`. */
export function prevSegment(segments: readonly TimelineSegment[], currentMs: number): TimelineSegment | null {
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i]!.startMs < currentMs - 500) return segments[i]!;
  }
  return segments.at(-1) ?? null;
}

export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const secStr = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secStr}` : `${minutes}:${secStr}`;
}

export function describeActionType(type: Action["type"]): string {
  switch (type) {
    case "open_url":
      return "Link";
    case "copy_text":
      return "Copy text";
    case "show_info":
      return "Info";
    case "seek":
      return "Jump";
  }
}
