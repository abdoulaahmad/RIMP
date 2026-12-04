import { describe, expect, it } from "vitest";
import type { Manifest } from "@rimp/spec";
import { buildTimelineMarkers, formatTime, groupTimelineSegments, nextSegment, prevSegment } from "../src/timeline.ts";

const MANIFEST: Manifest = {
  version: "0.2",
  mediaId: "urn:uuid:27301263-55e9-4646-abae-ee3b9e444cee",
  revision: 1,
  publisher: "example.org",
  reference: { width: 1280, height: 720, durationMs: 24000 },
  expires: "2099-01-01T00:00:00Z",
  interactions: [
    {
      id: "first",
      start: 1000,
      end: 8000,
      region: { x: 0.3, y: 0.6, w: 0.3, h: 0.1 },
      trigger: "paused",
      label: "Read docs",
      action: { type: "open_url", url: "https://example.org" },
    },
    {
      id: "tiny",
      start: 8200,
      end: 8600,
      region: { x: 0.3, y: 0.6, w: 0.3, h: 0.1 },
      trigger: "paused",
      label: "Too short when uncertain",
      action: { type: "show_info", title: "Note", body: "Short" },
    },
    {
      id: "second-a",
      start: 10000,
      end: 18000,
      region: { x: 0.1, y: 0.6, w: 0.3, h: 0.1 },
      trigger: "paused",
      label: "Copy command",
      action: { type: "copy_text", text: "npm install @rimp/web" },
    },
    {
      id: "second-b",
      start: 10000,
      end: 18000,
      region: { x: 0.5, y: 0.6, w: 0.3, h: 0.1 },
      trigger: "paused",
      label: "Watch again",
      action: { type: "seek", to: 0 },
    },
  ],
};

describe("buildTimelineMarkers & groupTimelineSegments", () => {
  it("maps intact sidecar interactions and merges simultaneous intervals into non-overlapping segments", () => {
    const markers = buildTimelineMarkers(MANIFEST, 24000);
    expect(markers).toHaveLength(4);
    const segments = groupTimelineSegments(markers);
    expect(segments.map((s) => [s.startMs, s.endMs, s.markers.map((m) => m.id)])).toEqual([
      [1000, 8000, ["first"]],
      [8200, 8600, ["tiny"]],
      [10000, 18000, ["second-a", "second-b"]],
    ]);
  });

  it("shifts by recovered trim offset, shortens by uncertainty, and drops vanished intervals", () => {
    const markers = buildTimelineMarkers(MANIFEST, 20700, { offsetMs: 3300, uncertaintyMs: 350 });
    const segments = groupTimelineSegments(markers);
    expect(segments.map((s) => [s.startMs, s.endMs, s.markers.map((m) => m.id)])).toEqual([
      [0, 4350, ["first"]],
      [7050, 14350, ["second-a", "second-b"]],
    ]);
    expect(segments[1]!.seekMs).toBeGreaterThanOrEqual(7050);
    expect(segments[1]!.seekMs).toBeLessThan(14350);
  });

  it("navigates next/previous segments cleanly with wrap-around", () => {
    const segments = groupTimelineSegments(buildTimelineMarkers(MANIFEST, 24000));
    expect(nextSegment(segments, 0)?.markers[0]?.id).toBe("first");
    expect(nextSegment(segments, 1000)?.markers[0]?.id).toBe("tiny");
    expect(nextSegment(segments, 12000)?.markers[0]?.id).toBe("first");
    expect(prevSegment(segments, 12000)?.markers[0]?.id).toBe("second-a");
    expect(prevSegment(segments, 10000)?.markers[0]?.id).toBe("tiny");
    expect(prevSegment(segments, 0)?.markers[0]?.id).toBe("second-a");
  });

  it("formats millisecond timestamps cleanly", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(8500)).toBe("0:08");
    expect(formatTime(65_000)).toBe("1:05");
    expect(formatTime(3_661_000)).toBe("1:01:01");
  });
});
