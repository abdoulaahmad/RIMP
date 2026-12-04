/**
 * Custom media controls with interactive hotspot timeline markers and container
 * fullscreen (S5-10) so RIMP overlays, controls, and dialogs stay aligned.
 */
import {
  describeActionType,
  formatTime,
  groupTimelineSegments,
  nextSegment,
  prevSegment,
  type TimelineMarker,
  type TimelineSegment,
} from "./timeline.ts";

export interface ControlsElements {
  stage: HTMLElement;
  viewport: HTMLElement;
  video: HTMLVideoElement;
  controlsBar: HTMLElement;
  timeline: HTMLElement;
  timelineFill: HTMLElement;
  timelineThumb: HTMLElement;
  timelineMarkers: HTMLElement;
  timelineTooltip: HTMLElement;
  playBtn: HTMLButtonElement;
  stepBackBtn: HTMLButtonElement;
  stepFwdBtn: HTMLButtonElement;
  timeDisplay: HTMLElement;
  prevMarkerBtn: HTMLButtonElement;
  nextMarkerBtn: HTMLButtonElement;
  markerSummary: HTMLElement;
  muteBtn: HTMLButtonElement;
  volumeSlider: HTMLInputElement;
  speedSelect: HTMLSelectElement;
  fullscreenBtn: HTMLButtonElement;
}

export interface PlayerControls {
  setMarkers(markers: TimelineMarker[]): void;
  refresh(): void;
  togglePlay(): void;
  toggleFullscreen(): Promise<void>;
  jumpToSegment(segment: TimelineSegment): void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest("dialog[open]")) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function bindPlayerControls(els: ControlsElements): PlayerControls {
  let markers: TimelineMarker[] = [];
  let segments: TimelineSegment[] = [];
  let dragging = false;

  const durationMs = () => (Number.isFinite(els.video.duration) && els.video.duration > 0 ? els.video.duration * 1000 : 0);

  const togglePlay = () => {
    if (!els.video.src) return;
    if (els.video.paused) void els.video.play().catch(() => {});
    else els.video.pause();
  };

  const jumpToSegment = (segment: TimelineSegment) => {
    els.video.pause();
    els.video.currentTime = segment.seekMs / 1000;
    refresh();
  };

  const toggleFullscreen = async () => {
    const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> | void };
    const stage = els.stage as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else await doc.webkitExitFullscreen?.();
      } else if (stage.requestFullscreen) {
        await stage.requestFullscreen();
      } else {
        await stage.webkitRequestFullscreen?.();
      }
    } catch {
      // Fullscreen may be blocked by user-gesture or sandbox rules; ignore cleanly.
    }
  };

  const renderMarkers = () => {
    const total = durationMs();
    els.timelineMarkers.replaceChildren();
    const hasMarkers = segments.length > 0 && total > 0;
    els.prevMarkerBtn.disabled = !hasMarkers;
    els.nextMarkerBtn.disabled = !hasMarkers;
    els.markerSummary.textContent =
      markers.length === 0 ? "No hotspots" : markers.length === 1 ? "1 hotspot" : `${markers.length} hotspots`;

    if (!hasMarkers) return;

    for (const segment of segments) {
      const leftPct = (segment.startMs / total) * 100;
      const widthPct = Math.max(((segment.endMs - segment.startMs) / total) * 100, 0.8);
      const first = segment.markers[0]!;
      const labelText =
        segment.markers.length === 1
          ? `${first.label} (${describeActionType(first.actionType)})`
          : `${segment.markers.length} actions: ${segment.markers.map((m) => m.label).join(", ")}`;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "timeline-marker";
      btn.dataset.markerIds = segment.markers.map((m) => m.id).join(",");
      btn.dataset.markerId = first.id;
      btn.dataset.action = first.actionType;
      btn.style.left = `${leftPct}%`;
      btn.style.width = `${Math.min(100 - leftPct, widthPct)}%`;
      btn.setAttribute("aria-label", `${labelText} (${formatTime(segment.startMs)} to ${formatTime(segment.endMs)})`);
      btn.title = `${formatTime(segment.startMs)}–${formatTime(segment.endMs)} · ${labelText}`;

      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToSegment(segment);
      });
      btn.addEventListener("mouseenter", () => {
        showTooltip(leftPct + widthPct / 2, `${formatTime(segment.startMs)} · ${labelText}`);
      });
      btn.addEventListener("mouseleave", hideTooltip);
      els.timelineMarkers.append(btn);
    }
  };

  const showTooltip = (pct: number, text: string) => {
    els.timelineTooltip.hidden = false;
    els.timelineTooltip.textContent = text;
    els.timelineTooltip.style.left = `${Math.max(8, Math.min(92, pct))}%`;
  };

  const hideTooltip = () => {
    els.timelineTooltip.hidden = true;
  };

  const refresh = () => {
    const total = durationMs();
    const cur = els.video.currentTime * 1000;
    const pct = total > 0 ? Math.max(0, Math.min(100, (cur / total) * 100)) : 0;

    els.timelineFill.style.width = `${pct}%`;
    els.timelineThumb.style.left = `${pct}%`;
    els.timeline.setAttribute("aria-valuenow", String(Math.round(pct)));
    els.timeline.setAttribute("aria-valuetext", `${formatTime(cur)} of ${formatTime(total)}`);
    els.timeDisplay.textContent = `${formatTime(cur)} / ${formatTime(total)}`;

    const paused = els.video.paused;
    els.playBtn.textContent = paused ? "▶" : "❚❚";
    els.playBtn.setAttribute("aria-label", paused ? "Play" : "Pause");

    const muted = els.video.muted || els.video.volume === 0;
    els.muteBtn.textContent = muted ? "🔇" : "🔊";
    els.muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    els.volumeSlider.value = String(muted ? 0 : els.video.volume);

    const doc = document as Document & { webkitFullscreenElement?: Element };
    const inFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    els.fullscreenBtn.textContent = inFs ? "⤢" : "⛶";
    els.fullscreenBtn.setAttribute("aria-label", inFs ? "Exit fullscreen" : "Enter fullscreen");
  };

  const seekAtClientX = (clientX: number) => {
    const total = durationMs();
    if (total <= 0) return;
    const rect = els.timeline.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    els.video.currentTime = (ratio * total) / 1000;
    refresh();
  };

  // Timeline scrubbing & hover preview
  els.timeline.addEventListener("pointerdown", (e) => {
    dragging = true;
    els.timeline.setPointerCapture(e.pointerId);
    seekAtClientX(e.clientX);
  });
  els.timeline.addEventListener("pointermove", (e) => {
    const total = durationMs();
    if (total <= 0) return;
    const rect = els.timeline.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const hoverMs = ratio * total;
    if (dragging) seekAtClientX(e.clientX);
    if ((e.target as HTMLElement | null)?.classList.contains("timeline-marker")) return;
    const hit = markers.find((m) => hoverMs >= m.startMs && hoverMs <= m.endMs);
    showTooltip(ratio * 100, hit ? `${formatTime(hoverMs)} · ${hit.label}` : formatTime(hoverMs));
  });
  els.timeline.addEventListener("pointerup", () => {
    dragging = false;
  });
  els.timeline.addEventListener("pointercancel", () => {
    dragging = false;
  });
  els.timeline.addEventListener("mouseleave", () => {
    if (!dragging) hideTooltip();
  });

  els.timeline.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 5;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      els.video.currentTime = Math.min(els.video.duration || 0, els.video.currentTime + step);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      els.video.currentTime = Math.max(0, els.video.currentTime - step);
    }
  });

  // Video click toggles play/pause (clicks on .rimp-hotspot buttons stop before reaching <video>)
  els.video.addEventListener("click", togglePlay);
  els.playBtn.addEventListener("click", togglePlay);
  els.stepBackBtn.addEventListener("click", () => {
    els.video.pause();
    els.video.currentTime = Math.max(0, els.video.currentTime - 0.1);
  });
  els.stepFwdBtn.addEventListener("click", () => {
    els.video.pause();
    els.video.currentTime = Math.min(els.video.duration || 0, els.video.currentTime + 0.1);
  });

  els.prevMarkerBtn.addEventListener("click", () => {
    const s = prevSegment(segments, els.video.currentTime * 1000);
    if (s) jumpToSegment(s);
  });
  els.nextMarkerBtn.addEventListener("click", () => {
    const s = nextSegment(segments, els.video.currentTime * 1000);
    if (s) jumpToSegment(s);
  });

  els.muteBtn.addEventListener("click", () => {
    els.video.muted = !els.video.muted;
    if (!els.video.muted && els.video.volume === 0) els.video.volume = 0.8;
    refresh();
  });
  els.volumeSlider.addEventListener("input", () => {
    const v = Number(els.volumeSlider.value);
    els.video.volume = v;
    els.video.muted = v === 0;
    refresh();
  });
  els.speedSelect.addEventListener("change", () => {
    els.video.playbackRate = Number(els.speedSelect.value) || 1;
  });
  els.fullscreenBtn.addEventListener("click", () => void toggleFullscreen());

  for (const evt of ["play", "pause", "timeupdate", "durationchange", "loadedmetadata", "volumechange", "seeked"]) {
    els.video.addEventListener(evt, () => {
      if (evt === "durationchange" || evt === "loadedmetadata") renderMarkers();
      refresh();
    });
  }
  for (const evt of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(evt, refresh);
  }

  // Global keyboard shortcuts when a video is loaded and no dialog/input is active
  window.addEventListener("keydown", (e) => {
    if (!els.video.src || isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " " || e.key.toLowerCase() === "k") {
      if (e.target instanceof HTMLButtonElement && e.key === " ") return;
      e.preventDefault();
      togglePlay();
    } else if (e.key.toLowerCase() === "f") {
      e.preventDefault();
      void toggleFullscreen();
    } else if (e.key.toLowerCase() === "m") {
      e.preventDefault();
      els.video.muted = !els.video.muted;
      refresh();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      els.video.currentTime = Math.max(0, els.video.currentTime - 5);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      els.video.currentTime = Math.min(els.video.duration || 0, els.video.currentTime + 5);
    } else if (e.key === ",") {
      e.preventDefault();
      els.video.pause();
      els.video.currentTime = Math.max(0, els.video.currentTime - 0.1);
    } else if (e.key === ".") {
      e.preventDefault();
      els.video.pause();
      els.video.currentTime = Math.min(els.video.duration || 0, els.video.currentTime + 0.1);
    } else if (e.key.toLowerCase() === "n" && segments.length > 0) {
      e.preventDefault();
      const s = nextSegment(segments, els.video.currentTime * 1000);
      if (s) jumpToSegment(s);
    } else if (e.key.toLowerCase() === "p" && segments.length > 0) {
      e.preventDefault();
      const s = prevSegment(segments, els.video.currentTime * 1000);
      if (s) jumpToSegment(s);
    }
  });

  return {
    setMarkers(next) {
      markers = next;
      segments = groupTimelineSegments(next);
      renderMarkers();
    },
    refresh,
    togglePlay,
    toggleFullscreen,
    jumpToSegment,
  };
}
