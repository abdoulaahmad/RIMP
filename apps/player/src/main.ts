/**
 * Local RIMP Player entry point:
 *  - Opens local videos via file picker, drag-and-drop, or PWA File Handling (launchQueue).
 *  - Supports paired `.rimp.jws` sidecars (works offline) and bare video recovery.
 *  - Runs pinned Trusted Publishers first; when no pinned publisher matches, offers
 *    consent-gated Trust-on-First-Sight discovery against the viewer's registries.
 */
import { describeFrame, openFramePool, sampleAtRest, sampleVideo } from "@rimp/fingerprint";
import { createRegistryClient, discoverCandidates, formatKeyFingerprint, lookAtRest, type DiscoveredCandidate } from "@rimp/recovery";
import { parseTrustPolicy, verifyEnvelope } from "@rimp/trust";
import { attachRimp, type RimpPlayer, type RimpStatus } from "@rimp/web";
import { bindPlayerControls } from "./controls.ts";
import { askTrustOnFirstSight, openTrustManager } from "./dialogs.ts";
import { buildTimelineMarkers } from "./timeline.ts";
import { DEFAULT_REGISTRY, TrustStore, peekUnverifiedEnvelope } from "./trust-store.ts";

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}
interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const defaultRegistry = import.meta.env.VITE_REGISTRY ?? DEFAULT_REGISTRY;
const trustStore = new TrustStore(
  (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })(),
  defaultRegistry,
);

const video = $<HTMLVideoElement>("video");
const stage = $("player-stage");
const emptyState = $("empty-state");
const viewport = $("video-viewport");
const controlsBar = $("controls-bar");
const actionsDock = $("actions-dock");
const fileLabel = $("file-label");
const statusText = $("status-text");
const retryLookupBtn = $<HTMLButtonElement>("btn-retry-lookup");
const sidecarBtn = $<HTMLButtonElement>("btn-sidecar");
const trustCountEl = $("trust-count");
const modalRoot = $("modal-root");
const consentBanner = $("consent-banner");
const consentHostEl = $("consent-host");
const consentAllowBtn = $<HTMLButtonElement>("consent-allow");
const consentDenyBtn = $<HTMLButtonElement>("consent-deny");
const fileInput = $<HTMLInputElement>("file-input");
const sidecarInput = $<HTMLInputElement>("sidecar-input");
const dropOverlay = $("drop-overlay");

const controls = bindPlayerControls({
  stage,
  viewport,
  video,
  controlsBar,
  timeline: $("timeline"),
  timelineFill: $("timeline-fill"),
  timelineThumb: $("timeline-thumb"),
  timelineMarkers: $("timeline-markers"),
  timelineTooltip: $("timeline-tooltip"),
  playBtn: $<HTMLButtonElement>("btn-play"),
  stepBackBtn: $<HTMLButtonElement>("btn-step-back"),
  stepFwdBtn: $<HTMLButtonElement>("btn-step-fwd"),
  timeDisplay: $("time-display"),
  prevMarkerBtn: $<HTMLButtonElement>("btn-prev-marker"),
  nextMarkerBtn: $<HTMLButtonElement>("btn-next-marker"),
  markerSummary: $("marker-summary"),
  muteBtn: $<HTMLButtonElement>("btn-mute"),
  volumeSlider: $<HTMLInputElement>("volume-slider"),
  speedSelect: $<HTMLSelectElement>("speed-select"),
  fullscreenBtn: $<HTMLButtonElement>("btn-fullscreen"),
});

// Per-registry session consent cache (never persists across visits).
const consentDecisions = new Map<string, boolean>();
let pendingConsent: Promise<boolean> | null = null;

function askRegistryConsent(registryUrl: string): Promise<boolean> {
  const existing = consentDecisions.get(registryUrl);
  if (existing !== undefined) return Promise.resolve(existing);

  const run = async (): Promise<boolean> => {
    const again = consentDecisions.get(registryUrl);
    if (again !== undefined) return again;
    let host = registryUrl;
    try {
      host = new URL(registryUrl).host;
    } catch {
      // keep raw string
    }
    consentHostEl.textContent = host;
    consentBanner.hidden = false;
    consentAllowBtn.focus();

    const ok = await new Promise<boolean>((resolve) => {
      const settle = (value: boolean) => {
        consentBanner.hidden = true;
        consentAllowBtn.removeEventListener("click", onAllow);
        consentDenyBtn.removeEventListener("click", onDeny);
        resolve(value);
      };
      const onAllow = () => settle(true);
      const onDeny = () => settle(false);
      consentAllowBtn.addEventListener("click", onAllow);
      consentDenyBtn.addEventListener("click", onDeny);
    });
    consentDecisions.set(registryUrl, ok);
    return ok;
  };

  // Serialize prompts so multiple registries never collide in the single banner.
  const next = (pendingConsent ?? Promise.resolve(true)).then(run);
  pendingConsent = next;
  return next;
}

function setStatus(message: string, state: "idle" | "active" | "warning" = "idle"): void {
  statusText.textContent = message;
  statusText.dataset.state = state;
}

function syncTrustCount(): void {
  trustCountEl.textContent = String(trustStore.listPublishers().length);
}
syncTrustCount();
trustStore.subscribe(syncTrustCount);

interface CurrentMedia {
  videoFile: File;
  objectUrl: string;
  sidecarText: string | null;
  sidecarName: string | null;
  player: RimpPlayer | null;
  loadSeq: number;
}

let current: CurrentMedia | null = null;
let loadCounter = 0;

function detachPlayer(): void {
  if (current?.player) {
    current.player.destroy();
    current.player = null;
  }
  controls.setMarkers([]);
  actionsDock.hidden = true;
  retryLookupBtn.hidden = true;
}

function applyActiveStatus(status: Extract<RimpStatus, { state: "active" }>): void {
  const durationMs = Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 : status.manifest.reference.durationMs;
  const markers = buildTimelineMarkers(status.manifest, durationMs, status.recovered);
  controls.setMarkers(markers);
  actionsDock.hidden = false;
  retryLookupBtn.hidden = true;

  const count = status.manifest.interactions.length;
  const label = `${count} ${count === 1 ? "interaction" : "interactions"}`;
  if (status.recovered) {
    const r = status.recovered;
    const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
    const refinedTag = r.refined ? " (refined)" : "";
    setStatus(
      `Recovered ${label}, signed by ${status.manifest.publisher} · offset +${sec(r.offsetMs)} (±${sec(r.uncertaintyMs)})${refinedTag} · ${sec(r.timing.totalMs)}. Pause to interact.`,
      "active",
    );
  } else {
    setStatus(`Verified ${label} from sidecar, signed by ${status.manifest.publisher}. Pause to interact.`, "active");
  }
}

async function runUntrustedSidecarFlow(seq: number, envelopeText: string): Promise<boolean> {
  const peek = peekUnverifiedEnvelope(envelopeText);
  if (!peek) {
    setStatus("That sidecar file is not a valid signed RIMP envelope. Playing as an ordinary video.", "warning");
    return false;
  }

  const registries = trustStore.getDiscoveryRegistries();
  if (registries.length === 0) {
    setStatus(
      `Sidecar claims to be signed by ${peek.publisher}, which is not trusted. Import their key in Trusted publishers to verify offline.`,
      "warning",
    );
    return false;
  }

  setStatus(`Sidecar signed by unpinned publisher ${peek.publisher}. Checking registries for their public key…`);
  for (const regUrl of registries) {
    if (!(await askRegistryConsent(regUrl))) continue;
    if (current?.loadSeq !== seq) return false;
    try {
      const client = createRegistryClient(regUrl);
      const keys = await client.publisherKeys(peek.publisher);
      const activeKeys = (keys ?? []).filter((k) => k.revokedAt === null);
      if (activeKeys.length === 0) continue;

      const parsed = parseTrustPolicy({
        publishers: { [peek.publisher]: { keys: activeKeys.map((k) => ({ kid: k.kid, publicKey: k.publicKey })), registries: [] } },
      });
      if (!parsed.ok) continue;
      const verified = await verifyEnvelope(envelopeText, parsed.policy);
      if (!verified.ok) continue;
      const matchedKey = activeKeys.find((k) => k.kid === verified.kid);
      if (!matchedKey) continue;

      const candidate: DiscoveredCandidate = {
        registry: client.baseUrl,
        mediaId: verified.manifest.mediaId,
        publisher: verified.manifest.publisher,
        kid: verified.kid,
        publicKey: matchedKey.publicKey,
        keyFingerprint: await formatKeyFingerprint(matchedKey.publicKey),
        envelope: envelopeText,
        manifest: verified.manifest,
        offsetMs: 0,
        uncertaintyMs: 0,
        support: 0,
        samples: 0,
        look: "first",
      };

      if (current?.loadSeq !== seq) return false;
      const decision = await askTrustOnFirstSight(modalRoot, candidate);
      if (current?.loadSeq !== seq) return false;
      if (decision === "ignore") {
        setStatus(`Ignored interactions from ${candidate.publisher}. Playing as an ordinary video.`);
        return false;
      }
      trustStore.trustPublisherKey(candidate.publisher, candidate.kid, candidate.publicKey, candidate.registry, decision);
      return true;
    } catch {
      continue;
    }
  }

  setStatus(
    `Could not verify sidecar from ${peek.publisher}. Import their public key in Trusted publishers, or play as an ordinary video.`,
    "warning",
  );
  return false;
}

async function runUntrustedRecoveryDiscovery(seq: number): Promise<boolean> {
  const registries = trustStore.getDiscoveryRegistries();
  if (registries.length === 0) {
    setStatus("No interactions found (no lookup registries configured). Attach a .rimp.jws sidecar or add a registry.");
    return false;
  }

  const consentedRegistries: string[] = [];
  for (const regUrl of registries) {
    if (await askRegistryConsent(regUrl)) consentedRegistries.push(regUrl);
    if (current?.loadSeq !== seq) return false;
  }
  if (consentedRegistries.length === 0) {
    setStatus("Lookup declined. Playing as an ordinary video.");
    retryLookupBtn.hidden = false;
    return false;
  }

  setStatus("Sampling 12 local frames to check for unpinned publishers…");
  const src = video.currentSrc || video.src;
  if (!src) return false;

  const pool = await openFramePool(src, document, 3);
  try {
    const sampled = await sampleVideo(pool, 12);
    const reader = async (timeMs: number, lane?: number) => {
      try {
        return describeFrame(await pool.grab(timeMs, lane), sampled.box);
      } catch {
        return null;
      }
    };

    const pinned = trustStore.pinnedDomains();
    for (const regUrl of consentedRegistries) {
      if (current?.loadSeq !== seq) return false;
      const candidates = await discoverCandidates(sampled.descriptors, regUrl, {
        excludePublishers: pinned,
        secondLook: async (guide) => {
          const guided = await lookAtRest(reader, guide.reference, guide.offsets, {
            durationMs: pool.durationMs,
            lanes: pool.lanes,
            enough: guide.decided,
          });
          let frames: { hash: Uint8Array; timeMs: number }[] = guided.samples;
          if (!guide.decided(frames)) {
            const found = frames;
            const merged = (more: readonly { hash: Uint8Array; timeMs: number }[]) =>
              [...found, ...more.filter((d) => found.every((f) => Math.abs(f.timeMs - d.timeMs) >= 200))].sort((a, b) => a.timeMs - b.timeMs);
            const rest = await sampleAtRest(pool, sampled.box, { enough: (more) => guide.decided(merged(more)) });
            frames = merged(rest.descriptors);
          }
          return frames;
        },
      });
      if (current?.loadSeq !== seq) return false;
      if (candidates.length === 0) continue;

      const winner = candidates[0]!;
      const decision = await askTrustOnFirstSight(modalRoot, winner);
      if (current?.loadSeq !== seq) return false;
      if (decision === "ignore") {
        setStatus(`Ignored interactions from ${winner.publisher}. Playing as an ordinary video.`);
        retryLookupBtn.hidden = false;
        return false;
      }
      trustStore.trustPublisherKey(winner.publisher, winner.kid, winner.publicKey, winner.registry, decision);
      return true;
    }
  } finally {
    pool.close();
  }

  setStatus("No registered interactions match this video. Playing as an ordinary video.");
  retryLookupBtn.hidden = false;
  return false;
}

async function activateForCurrentMedia(allowDiscovery = true): Promise<void> {
  if (!current) return;
  const seq = ++loadCounter;
  current.loadSeq = seq;
  detachPlayer();

  const media = current;

  // Path A: Sidecar `.rimp.jws` supplied alongside video
  if (media.sidecarText !== null) {
    setStatus(`Verifying sidecar ${media.sidecarName ?? ""}…`);
    const player = attachRimp(video, {
      trustPolicy: trustStore.toTrustPolicyJson(),
      envelope: media.sidecarText,
      actionsContainer: actionsDock,
    });
    media.player = player;
    const status = await player.ready;
    if (current?.loadSeq !== seq) return;
    if (status.state === "active") {
      applyActiveStatus(status);
      return;
    }
    player.destroy();
    media.player = null;
    if (allowDiscovery) {
      const trusted = await runUntrustedSidecarFlow(seq, media.sidecarText);
      if (trusted && current?.loadSeq === seq) await activateForCurrentMedia(false);
    } else {
      setStatus(`Sidecar could not be activated: ${status.reason}. Playing as an ordinary video.`, "warning");
    }
    return;
  }

  // Path B: Bare local video — try pinned publishers first, then optional Trust-on-First-Sight discovery
  if (trustStore.hasAnyTrustedPublisher()) {
    setStatus("Checking pinned publishers…");
    const player = attachRimp(video, {
      trustPolicy: trustStore.toTrustPolicyJson({ includeDiscoveryRegistries: true }),
      actionsContainer: actionsDock,
      recover: { consent: askRegistryConsent },
    });
    media.player = player;
    const status = await player.ready;
    if (current?.loadSeq !== seq) return;
    if (status.state === "active") {
      applyActiveStatus(status);
      void player.refined.then((refined) => {
        if (current?.loadSeq === seq && refined.state === "active") applyActiveStatus(refined);
      });
      return;
    }
    player.destroy();
    media.player = null;
    if (status.reason === "looking this video up was declined") {
      setStatus("Lookup declined. Playing as an ordinary video.");
      retryLookupBtn.hidden = false;
      return;
    }
  }

  if (allowDiscovery) {
    const newlyTrusted = await runUntrustedRecoveryDiscovery(seq);
    if (newlyTrusted && current?.loadSeq === seq) {
      await activateForCurrentMedia(false);
    }
  } else {
    setStatus("No interactions could be verified for this video. Playing as an ordinary video.");
    retryLookupBtn.hidden = false;
  }
}

function isSidecarFile(file: File): boolean {
  return /\.(rimp\.jws|jws)$/i.test(file.name);
}

function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|m4v|webm|mov|ogv)$/i.test(file.name);
}

async function openFiles(files: readonly File[]): Promise<void> {
  const videoFile = files.find(isVideoFile) ?? null;
  const sidecarFile = files.find(isSidecarFile) ?? null;

  if (!videoFile && sidecarFile && current) {
    current.sidecarText = (await sidecarFile.text()).trim();
    current.sidecarName = sidecarFile.name;
    fileLabel.textContent = `${current.videoFile.name} + ${sidecarFile.name}`;
    await activateForCurrentMedia(true);
    return;
  }

  if (!videoFile) {
    setStatus("Choose a video file (MP4, WebM, or MOV), optionally alongside a .rimp.jws sidecar.", "warning");
    return;
  }

  const sidecarText = sidecarFile ? (await sidecarFile.text()).trim() : null;
  if (current) {
    detachPlayer();
    URL.revokeObjectURL(current.objectUrl);
  }

  const objectUrl = URL.createObjectURL(videoFile);
  current = {
    videoFile,
    objectUrl,
    sidecarText,
    sidecarName: sidecarFile?.name ?? null,
    player: null,
    loadSeq: ++loadCounter,
  };

  stage.dataset.empty = "false";
  emptyState.hidden = true;
  viewport.hidden = false;
  controlsBar.hidden = false;
  sidecarBtn.disabled = false;
  fileLabel.textContent = sidecarFile ? `${videoFile.name} + ${sidecarFile.name}` : videoFile.name;
  setStatus("Loading video…");

  const loadedSeq = current.loadSeq;
  video.addEventListener(
    "loadedmetadata",
    () => {
      if (current?.loadSeq !== loadedSeq) return;
      controls.refresh();
      void activateForCurrentMedia(true);
    },
    { once: true },
  );
  video.addEventListener(
    "error",
    () => {
      if (current?.loadSeq !== loadedSeq) return;
      setStatus("This browser cannot play that video file.", "warning");
    },
    { once: true },
  );
  video.src = objectUrl;
}

// Button & file input bindings
$("btn-open").addEventListener("click", () => fileInput.click());
$("btn-empty-open").addEventListener("click", () => fileInput.click());
sidecarBtn.addEventListener("click", () => sidecarInput.click());

fileInput.addEventListener("change", () => {
  const files = fileInput.files ? [...fileInput.files] : [];
  fileInput.value = "";
  if (files.length > 0) void openFiles(files);
});

sidecarInput.addEventListener("change", () => {
  const file = sidecarInput.files?.[0];
  sidecarInput.value = "";
  if (file) void openFiles([file]);
});

const showTrustManager = () => {
  openTrustManager(modalRoot, trustStore, () => {
    // Re-evaluate the open video whenever the viewer adds or removes a trusted publisher.
    if (current) void activateForCurrentMedia(false);
  });
};
$("btn-trust").addEventListener("click", showTrustManager);
$("btn-empty-trust").addEventListener("click", showTrustManager);

retryLookupBtn.addEventListener("click", () => {
  consentDecisions.clear();
  if (current) void activateForCurrentMedia(true);
});

// Window-wide drag-and-drop for videos and .rimp.jws sidecars
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  dropOverlay.hidden = false;
});
window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
  if (files.length > 0) void openFiles(files);
});

// PWA OS File Handling API (when installed as a desktop app in Chromium browsers)
const win = window as Window & { launchQueue?: LaunchQueue };
if (win.launchQueue) {
  win.launchQueue.setConsumer((params) => {
    if (!params.files?.length) return;
    void Promise.all(params.files.map((handle) => handle.getFile())).then((files) => openFiles(files));
  });
}

// Register offline app-shell service worker when served over HTTPS or localhost
if ("serviceWorker" in navigator && !import.meta.env.DEV) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
