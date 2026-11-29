/**
 * Binds a manifest to an HTML video element: hotspots over the picture while
 * paused, a keyboard-operable list of the same actions, and confirmations.
 *
 * A manifest is used only if its envelope is signed by a key pinned in the
 * host's trust policy (FR-9). Without a policy nothing is activated (FR-14).
 * If anything goes wrong the video is left exactly as it was (FR-1).
 */
import {
  activeInteractions,
  dispatchAction,
  isExpired,
  parseManifest,
  validateManifest,
  type ActionHandlers,
  type Interaction,
  type Manifest,
  type SkippedInteraction,
} from "@rimp/core";
import { LIMITS } from "@rimp/spec";
import {
  ENVELOPE_MAX_CHARS,
  acceptRevision,
  createActionPolicy,
  indexedDbRevisionStore,
  parseTrustPolicy,
  revisionKey,
  verifyEnvelope,
  type RevisionStore,
  type TrustPolicy,
} from "@rimp/trust";
import { openFramePool, sampleAtRest, sampleVideo, scanVideo, unseenSpans, type ContentBox } from "@rimp/fingerprint";
import { createRegistryClient, recover, registryUpdateSource, type AlignOptions } from "@rimp/recovery";
import { confirmDialog, infoDialog } from "./dialog.ts";
import { contentRect } from "./geometry.ts";
import { ensureStyles } from "./styles.ts";

/** What a registry reports about a manifest the player already holds (FR-13). */
export interface UpdateInfo {
  /** A newer signed envelope, if there is one. It is verified like any other. */
  envelope?: string;
  /** The registry operator has taken this manifest down. */
  revoked?: boolean;
}

/**
 * Asks whether a newer revision or a revocation exists. By default the player
 * asks the registries the trust policy lists for the manifest's publisher, and
 * no others. A failure or timeout counts as "no network" and playback
 * continues with the manifest in hand.
 */
export type UpdateSource = (current: { mediaId: string; publisher: string; revision: number }) => Promise<UpdateInfo | undefined>;

export interface RimpOptions {
  /** The host's trust policy, in the JSON form described in the data model. Required for signed manifests. */
  trustPolicy?: unknown;
  /** Where to fetch the signed envelope (sidecar path, FR-2). */
  envelopeUrl?: string;
  /** Or the envelope itself. */
  envelope?: string;
  /** Where accepted revisions are remembered. Defaults to IndexedDB. */
  revisions?: RevisionStore;
  /** Replaces the default lookup. For tests, or a host with its own source. */
  updates?: UpdateSource;
  /**
   * Recovery (FR-20): when no manifest is supplied, look at the video itself,
   * ask the registries in the trust policy what it is, and use the manifest
   * only if it is proved to belong to this video. Off unless the host sets
   * this. Only frame descriptors leave the page, never frames or video.
   */
  recover?: boolean | RecoverSettings;
  /**
   * DEVELOPMENT ONLY. Accept an unsigned manifest from `manifestUrl` or
   * `manifest`. Off by default; never set it on a page that shows other
   * people's manifests.
   */
  allowUnsigned?: boolean;
  manifestUrl?: string;
  manifest?: unknown;
  /** Clock, in milliseconds since the epoch. For tests. */
  now?: () => number;
  /** For tests. */
  fetch?: typeof fetch;
}

export interface RecoverSettings {
  /** Asked once per registry before anything is sent to it (FR-26). Return false to decline. */
  consent?: (registry: string) => Promise<boolean>;
  /** Number of frames to look at when frames are read one seek at a time. Default 12. */
  samples?: number;
  /**
   * How frames are read. "seek", the default, reads one frame per seek, on
   * three hidden decoders at once. "scan" plays a hidden copy through quickly
   * instead; it is an experiment that measured no faster in Chrome and much
   * worse in WebKit, and is kept only so that the measurement can be repeated.
   */
  method?: "scan" | "seek";
  /** Hidden decoders used by "seek". Default 3. */
  decoders?: number;
  align?: Partial<AlignOptions>;
}

/** How a recovered manifest lines up with the video that was received. */
export interface RecoveredPlacement {
  registry: string;
  /** Reference time = received time + offsetMs. */
  offsetMs: number;
  /** Each hotspot's interval is shortened by this much at both ends. */
  uncertaintyMs: number;
  /** Frames that matched the signed fingerprint, of those compared. */
  support: number;
  samples: number;
  /** "second" when the first set of frames was not enough and frames at rest were used. */
  look: "first" | "second";
  method: "scan" | "seek";
  /** Time spent sampling frames, and in total, in milliseconds. */
  timing: { sampleMs: number; totalMs: number };
}

export type RimpStatus =
  | { state: "active"; manifest: Manifest; skipped: SkippedInteraction[]; signed: boolean; recovered?: RecoveredPlacement }
  | { state: "inactive"; reason: string };

export interface RimpPlayer {
  /** Settles once the manifest has been loaded or given up on. Never rejects. */
  ready: Promise<RimpStatus>;
  /** Remove everything this player added. */
  destroy(): void;
}

/** Where the picture sits inside the received frame, when it has black bars. */
interface Picture {
  box: ContentBox;
  frameWidth: number;
  frameHeight: number;
}

type Loaded =
  | { ok: true; manifest: Manifest; skipped: SkippedInteraction[]; signed: boolean; allowedDomains: string[]; recovered?: RecoveredPlacement; picture?: Picture }
  | { ok: false; reason: string };

const UPDATE_TIMEOUT_MS = 3000;

async function fetchText(options: RimpOptions, url: string, maxChars: number): Promise<string | { reason: string }> {
  const response = await (options.fetch ?? fetch)(url, { credentials: "omit" });
  if (!response.ok) return { reason: `the request failed with status ${response.status}` };
  if (Number(response.headers.get("content-length")) > maxChars) return { reason: "the response is too large" };
  return response.text();
}

async function loadUnsigned(options: RimpOptions): Promise<Loaded> {
  let result;
  if (options.manifest !== undefined) result = validateManifest(options.manifest);
  else if (options.manifestUrl) {
    const text = await fetchText(options, options.manifestUrl, LIMITS.manifestBytes);
    if (typeof text !== "string") return { ok: false, reason: text.reason };
    result = parseManifest(text);
  } else return { ok: false, reason: "no manifest was supplied" };
  if (!result.ok) return { ok: false, reason: result.error.message };
  return { ok: true, manifest: result.manifest, skipped: result.skipped, signed: false, allowedDomains: [] };
}

async function checkForUpdate(
  updates: UpdateSource,
  policy: TrustPolicy,
  current: Manifest,
): Promise<{ revoked: true } | { manifest: Manifest; skipped: SkippedInteraction[] } | undefined> {
  let info: UpdateInfo | undefined;
  try {
    info = await Promise.race([
      updates({ mediaId: current.mediaId, publisher: current.publisher, revision: current.revision }),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), UPDATE_TIMEOUT_MS)),
    ]);
  } catch {
    return undefined;
  }
  if (!info) return undefined;
  if (typeof info.envelope === "string") {
    const newer = await verifyEnvelope(info.envelope, policy);
    // A newer envelope counts only if it verifies and is the same publisher's manifest for the same media.
    if (newer.ok) {
      const m = newer.manifest;
      if (m.mediaId === current.mediaId && m.publisher === current.publisher && m.revision > current.revision) {
        return { manifest: m, skipped: newer.skipped };
      }
    }
  }
  // No valid newer revision. If the one in hand is reported revoked, it is not used.
  return info.revoked ? { revoked: true } : undefined;
}

async function loadSigned(options: RimpOptions): Promise<Loaded> {
  if (options.trustPolicy === undefined) return { ok: false, reason: "no trust policy was supplied" };
  const parsed = parseTrustPolicy(options.trustPolicy);
  if (!parsed.ok) return { ok: false, reason: parsed.message };
  const policy = parsed.policy;

  let envelope = options.envelope;
  if (envelope === undefined) {
    if (!options.envelopeUrl) return { ok: false, reason: "no envelope was supplied" };
    const text = await fetchText(options, options.envelopeUrl, ENVELOPE_MAX_CHARS);
    if (typeof text !== "string") return { ok: false, reason: text.reason };
    envelope = text.trim();
  }

  const verified = await verifyEnvelope(envelope, policy);
  if (!verified.ok) return { ok: false, reason: verified.message };
  let { manifest, skipped } = verified;

  let updates = options.updates;
  if (!updates) {
    // Only registries the host listed for this publisher are ever contacted (NFR-6).
    const registries = policy.publishers.get(manifest.publisher)?.registries ?? [];
    const clients = registries.flatMap((url) => {
      try {
        return [createRegistryClient(url, options.fetch ? { fetch: options.fetch } : {})];
      } catch {
        return [];
      }
    });
    if (clients.length > 0) updates = registryUpdateSource(clients);
  }
  if (updates) {
    const update = await checkForUpdate(updates, policy, manifest);
    if (update && "revoked" in update) return { ok: false, reason: "the manifest has been revoked" };
    if (update) ({ manifest, skipped } = update);
  }

  const store = options.revisions ?? indexedDbRevisionStore();
  if (!(await acceptRevision(store, revisionKey(manifest.publisher, manifest.mediaId), manifest.revision))) {
    return { ok: false, reason: "a newer revision of this manifest has already been accepted" };
  }
  return { ok: true, manifest, skipped, signed: true, allowedDomains: policy.allowedDomains };
}

const REASONS: Record<string, string> = {
  no_registry: "the trust policy lists no registry",
  consent_declined: "looking this video up was declined",
  too_few_samples: "too few usable frames could be read from the video",
  not_found: "no registry recognised this video",
  not_verified: "a registry offered a manifest, and it could not be proved to belong to this video",
  ambiguous: "more than one registered video fits this one",
};

async function loadRecovered(options: RimpOptions, video: HTMLVideoElement): Promise<Loaded> {
  if (options.trustPolicy === undefined) return { ok: false, reason: "no trust policy was supplied" };
  const parsed = parseTrustPolicy(options.trustPolicy);
  if (!parsed.ok) return { ok: false, reason: parsed.message };
  const policy = parsed.policy;
  const settings: RecoverSettings = typeof options.recover === "object" ? options.recover : {};
  const src = video.currentSrc || video.src;
  if (!src) return { ok: false, reason: "the video has no source to look at" };

  const started = performance.now();
  const shared = {
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(settings.consent ? { consent: settings.consent } : {}),
    ...(settings.align ? { align: settings.align } : {}),
  };
  let result;
  let picture: Picture;
  let sampleMs = 0;
  let method: "scan" | "seek" = settings.method ?? "seek";

  let scanned;
  if (method === "scan") {
    try {
      // A hidden copy is played through quickly; the one the viewer watches is not touched.
      scanned = await scanVideo(src, video.ownerDocument);
    } catch {
      method = "seek"; // for example, playback without a user's action is not allowed here
    }
  }
  if (scanned) {
    sampleMs = performance.now() - started;
    const first = scanned;
    result = await recover(first.frames, policy, {
      ...shared,
      // The second look uses frames at rest only. Those already seen may be too few,
      // so the parts of the video not yet played through are played through as well.
      secondLook: async () => {
        const t = performance.now();
        const more = await scanVideo(src, video.ownerDocument, { spans: unseenSpans(first.spans, first.durationMs), box: first.box });
        sampleMs += performance.now() - t;
        return [...first.frames, ...more.frames].filter((f) => f.atRest).sort((a, b) => a.timeMs - b.timeMs);
      },
    });
    picture = { box: scanned.box, frameWidth: scanned.width, frameHeight: scanned.height };
  } else {
    // One frame per seek, from hidden elements; the one the viewer watches is not touched.
    const grabber = await openFramePool(src, video.ownerDocument, settings.decoders ?? 3);
    try {
      const sampled = await sampleVideo(grabber, settings.samples ?? 12);
      sampleMs = performance.now() - started;
      const box = sampled.box;
      picture = { box, frameWidth: grabber.width, frameHeight: grabber.height };
      result = await recover(sampled.descriptors, policy, {
        ...shared,
        secondLook: async () => {
          const t = performance.now();
          const rest = await sampleAtRest(grabber, box);
          sampleMs += performance.now() - t;
          return rest.descriptors;
        },
      });
    } finally {
      grabber.close();
    }
  }
  if (!result.ok) return { ok: false, reason: REASONS[result.reason] ?? result.reason };

  const store = options.revisions ?? indexedDbRevisionStore();
  if (!(await acceptRevision(store, revisionKey(result.manifest.publisher, result.manifest.mediaId), result.manifest.revision))) {
    return { ok: false, reason: "a newer revision of this manifest has already been accepted" };
  }
  return {
    ok: true,
    manifest: result.manifest,
    skipped: result.skipped,
    signed: true,
    allowedDomains: policy.allowedDomains,
    recovered: {
      registry: result.registry,
      offsetMs: result.offsetMs,
      uncertaintyMs: result.uncertaintyMs,
      support: result.support,
      samples: result.samples,
      look: result.look,
      method,
      timing: { sampleMs, totalMs: performance.now() - started },
    },
    picture,
  };
}

function load(options: RimpOptions, video: HTMLVideoElement): Promise<Loaded> {
  const supplied = options.envelope !== undefined || options.envelopeUrl !== undefined || options.manifest !== undefined || options.manifestUrl !== undefined;
  if (!supplied && options.recover) return loadRecovered(options, video);
  const unsigned = options.manifest !== undefined || options.manifestUrl !== undefined;
  if (unsigned && options.envelope === undefined && options.envelopeUrl === undefined) {
    if (options.allowUnsigned !== true) return Promise.resolve({ ok: false, reason: "unsigned manifests are not accepted" });
    return loadUnsigned(options);
  }
  return loadSigned(options);
}

export function attachRimp(video: HTMLVideoElement, options: RimpOptions): RimpPlayer {
  const doc = video.ownerDocument;
  const view = doc.defaultView;
  const now = options.now ?? (() => Date.now());
  const cleanup: (() => void)[] = [];
  let destroyed = false;

  const destroy = () => {
    destroyed = true;
    for (const fn of cleanup.splice(0)) fn();
  };

  const start = (loaded: Extract<Loaded, { ok: true }>): void => {
    const { manifest, picture } = loaded;
    const policy = createActionPolicy({ allowedDomains: loaded.allowedDomains });
    const offsetMs = loaded.recovered?.offsetMs ?? 0;
    const uncertaintyMs = loaded.recovered?.uncertaintyMs ?? 0;
    // A recovered offset is only known to within its uncertainty. Each hotspot's
    // interval is shortened by that much at both ends, so a hotspot is never
    // shown over a moment it does not belong to. One that shrinks to nothing is dropped.
    const scheduled: Manifest =
      uncertaintyMs === 0
        ? manifest
        : {
            ...manifest,
            interactions: manifest.interactions
              .map((i) => ({ ...i, start: Math.ceil(i.start + uncertaintyMs), end: Math.floor(i.end - uncertaintyMs) }))
              .filter((i) => i.start < i.end),
          };
    const parent = video.parentElement;
    if (!parent || !view) throw new Error("the video element is not in a document");
    ensureStyles(doc);

    // The overlay is positioned against the video's parent.
    if (view.getComputedStyle(parent).position === "static") {
      const before = parent.style.position;
      parent.style.position = "relative";
      cleanup.push(() => (parent.style.position = before));
    }

    const overlay = doc.createElement("div");
    overlay.className = "rimp-overlay";

    const panel = doc.createElement("div");
    panel.className = "rimp-actions";
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "Actions for this part of the video");
    panel.hidden = true;
    const list = doc.createElement("ul");
    panel.append(list);

    // Announcements live outside the panel so they are still read when it is hidden.
    const status = doc.createElement("p");
    status.className = "rimp-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    video.after(overlay, status, panel);
    cleanup.push(() => {
      overlay.remove();
      status.remove();
      panel.remove();
    });

    const layout = () => {
      const rect = contentRect(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight);
      if (picture && picture.frameWidth > 0 && picture.frameHeight > 0) {
        // The received frame has black bars. Hotspots belong over the picture inside them (FR-23).
        const sx = rect.width / picture.frameWidth;
        const sy = rect.height / picture.frameHeight;
        rect.x += picture.box.left * sx;
        rect.y += picture.box.top * sy;
        rect.width = (picture.box.right - picture.box.left) * sx;
        rect.height = (picture.box.bottom - picture.box.top) * sy;
      }
      overlay.style.left = `${video.offsetLeft + video.clientLeft + rect.x}px`;
      overlay.style.top = `${video.offsetTop + video.clientTop + rect.y}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
    };

    const handlers: ActionHandlers = {
      confirm: (request) => confirmDialog(parent, request),
      openUrl: (url) => {
        view.open(url, "_blank", "noopener,noreferrer");
      },
      copyText: async (text) => {
        try {
          await view.navigator.clipboard.writeText(text);
          status.textContent = "Copied.";
        } catch {
          status.textContent = "The text could not be copied.";
        }
      },
      showInfo: (title, body, publisher) => infoDialog(parent, title, body, publisher),
      seek: (timeMs) => {
        // A seek target is a time in the reference video.
        video.currentTime = Math.max(0, (timeMs - offsetMs) / 1000);
      },
    };

    let busy = false;
    const activate = async (interaction: Interaction) => {
      if (busy || destroyed) return;
      busy = true;
      try {
        const result = await dispatchAction(manifest, interaction, handlers, policy);
        if (result.outcome === "blocked") status.textContent = "This action is not allowed here.";
      } catch {
        status.textContent = "The action could not be completed.";
      } finally {
        busy = false;
      }
    };

    const button = (interaction: Interaction, className?: string) => {
      const b = doc.createElement("button");
      b.type = "button";
      if (className) b.className = className;
      b.dataset.rimpId = interaction.id;
      b.addEventListener("click", () => void activate(interaction));
      return b;
    };

    let shown = "";
    const render = () => {
      if (destroyed) return;
      const visible = video.paused && !video.seeking && !isExpired(manifest, now());
      const active = visible ? activeInteractions(scheduled, Math.round(video.currentTime * 1000) + offsetMs) : [];
      const key = active.map((i) => i.id).join("\n");
      if (key === shown) return;
      shown = key;

      overlay.replaceChildren(
        ...active.map((i) => {
          const b = button(i, "rimp-hotspot");
          b.setAttribute("aria-label", i.label);
          b.style.left = `${i.region.x * 100}%`;
          b.style.top = `${i.region.y * 100}%`;
          b.style.width = `${i.region.w * 100}%`;
          b.style.height = `${i.region.h * 100}%`;
          const label = doc.createElement("span");
          // A label below a hotspot near the bottom edge would be cut off.
          label.className = i.region.y + i.region.h > 0.85 ? "rimp-hotspot-label rimp-above" : "rimp-hotspot-label";
          label.setAttribute("aria-hidden", "true");
          label.textContent = i.label;
          b.append(label);
          return b;
        }),
      );
      list.replaceChildren(
        ...active.map((i) => {
          const item = doc.createElement("li");
          const b = button(i);
          b.textContent = i.label;
          item.append(b);
          return item;
        }),
      );
      panel.hidden = active.length === 0;
      status.textContent =
        active.length === 0 ? "" : active.length === 1 ? "1 action available." : `${active.length} actions available.`;
      layout();
    };

    for (const type of ["pause", "play", "playing", "seeking", "seeked", "loadedmetadata", "emptied"]) {
      video.addEventListener(type, render);
      cleanup.push(() => video.removeEventListener(type, render));
    }
    for (const type of ["loadedmetadata", "resize"]) {
      video.addEventListener(type, layout);
      cleanup.push(() => video.removeEventListener(type, layout));
    }
    view.addEventListener("resize", layout);
    cleanup.push(() => view.removeEventListener("resize", layout));
    if (typeof view.ResizeObserver === "function") {
      const observer = new view.ResizeObserver(layout);
      observer.observe(video);
      cleanup.push(() => observer.disconnect());
    }

    layout();
    render();
  };

  const ready = (async (): Promise<RimpStatus> => {
    try {
      const result = await load(options, video);
      if (destroyed) return { state: "inactive", reason: "the player was removed" };
      if (!result.ok) return { state: "inactive", reason: result.reason };
      if (isExpired(result.manifest, now())) return { state: "inactive", reason: "the manifest has expired" };
      start(result);
      return {
        state: "active",
        manifest: result.manifest,
        skipped: result.skipped,
        signed: result.signed,
        ...(result.recovered ? { recovered: result.recovered } : {}),
      };
    } catch (e) {
      destroy();
      return { state: "inactive", reason: e instanceof Error ? e.message : "the manifest could not be loaded" };
    }
  })();

  return { ready, destroy };
}
