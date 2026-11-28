/**
 * Binds a manifest to an HTML video element: hotspots over the picture while
 * paused, a keyboard-operable list of the same actions, and confirmations.
 *
 * If anything goes wrong the video is left exactly as it was (FR-1).
 *
 * M1 scope: the manifest comes from a location the host supplies and is not
 * yet signature-checked. Signed envelopes and the trust policy arrive in M2.
 */
import {
  activeInteractions,
  allowAll,
  dispatchAction,
  isExpired,
  parseManifest,
  validateManifest,
  type ActionHandlers,
  type ActionPolicy,
  type Interaction,
  type Manifest,
  type ParseResult,
  type SkippedInteraction,
} from "@rimp/core";
import { LIMITS } from "@rimp/spec";
import { confirmDialog, infoDialog } from "./dialog.ts";
import { contentRect } from "./geometry.ts";
import { ensureStyles } from "./styles.ts";

export interface RimpOptions {
  /** Where to fetch the manifest (sidecar path, FR-2). */
  manifestUrl?: string;
  /** Or the manifest itself, as a parsed JSON value. */
  manifest?: unknown;
  /** Rule applied before any action runs. Defaults to allowing what validation accepted. */
  policy?: ActionPolicy;
  /** Clock, in milliseconds since the epoch. For tests. */
  now?: () => number;
  /** For tests. */
  fetch?: typeof fetch;
}

export type RimpStatus =
  | { state: "active"; manifest: Manifest; skipped: SkippedInteraction[] }
  | { state: "inactive"; reason: string };

export interface RimpPlayer {
  /** Settles once the manifest has been loaded or given up on. Never rejects. */
  ready: Promise<RimpStatus>;
  /** Remove everything this player added. */
  destroy(): void;
}

async function load(options: RimpOptions): Promise<ParseResult | { ok: false; error: { message: string } }> {
  if (options.manifest !== undefined) return validateManifest(options.manifest);
  if (!options.manifestUrl) return { ok: false, error: { message: "no manifest was supplied" } };
  const response = await (options.fetch ?? fetch)(options.manifestUrl, { credentials: "omit" });
  if (!response.ok) return { ok: false, error: { message: `manifest request failed with status ${response.status}` } };
  const declared = Number(response.headers.get("content-length"));
  if (declared > LIMITS.manifestBytes) return { ok: false, error: { message: "manifest is too large" } };
  return parseManifest(await response.text());
}

export function attachRimp(video: HTMLVideoElement, options: RimpOptions): RimpPlayer {
  const doc = video.ownerDocument;
  const view = doc.defaultView;
  const now = options.now ?? (() => Date.now());
  const policy = options.policy ?? allowAll;
  const cleanup: (() => void)[] = [];
  let destroyed = false;

  const destroy = () => {
    destroyed = true;
    for (const fn of cleanup.splice(0)) fn();
  };

  const start = (manifest: Manifest): void => {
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
        video.currentTime = timeMs / 1000;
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
      const active = visible ? activeInteractions(manifest, Math.round(video.currentTime * 1000)) : [];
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
      const result = await load(options);
      if (destroyed) return { state: "inactive", reason: "the player was removed" };
      if (!result.ok) return { state: "inactive", reason: result.error.message };
      if (isExpired(result.manifest, now())) return { state: "inactive", reason: "the manifest has expired" };
      start(result.manifest);
      return { state: "active", manifest: result.manifest, skipped: result.skipped };
    } catch (e) {
      destroy();
      return { state: "inactive", reason: e instanceof Error ? e.message : "the manifest could not be loaded" };
    }
  })();

  return { ready, destroy };
}
