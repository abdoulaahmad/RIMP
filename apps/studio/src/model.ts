/**
 * The studio's draft of a manifest, and everything about it that needs no
 * browser: turning the draft into a manifest, checking it, and the arithmetic
 * of regions. Kept apart from the interface so it can be tested directly.
 */
import { validateManifest, type ManifestError } from "@rimp/core";
import { ACTION_TYPES, type ActionType, type Manifest, type Region } from "@rimp/spec";

/** An interaction as edited. Every action's fields are kept, so changing the type loses nothing typed. */
export interface DraftInteraction {
  /** Stable while editing; never leaves the studio. */
  key: number;
  id: string;
  /** False once the author has typed an ID; until then it follows the label. */
  idFollowsLabel: boolean;
  start: number;
  end: number;
  region: Region;
  label: string;
  type: ActionType;
  url: string;
  text: string;
  title: string;
  body: string;
  to: number;
}

export interface Draft {
  publisher: string;
  mediaId: string;
  revision: number;
  /** A calendar date, YYYY-MM-DD; the manifest expires at the start of that day, UTC. */
  expires: string;
  interactions: DraftInteraction[];
}

export interface VideoInfo {
  width: number;
  height: number;
  durationMs: number;
}

export { ACTION_TYPES };

export const ACTION_NAMES: Record<ActionType, string> = {
  open_url: "Open a link",
  copy_text: "Copy text",
  show_info: "Show information",
  seek: "Jump to a time",
};

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** No region may be thinner than this fraction of the picture. */
export const MIN_SIDE = 0.01;

export function newMediaId(): string {
  return `urn:uuid:${crypto.randomUUID()}`;
}

export function newDraft(today = new Date()): Draft {
  const expires = new Date(Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), today.getUTCDate()));
  return { publisher: "", mediaId: newMediaId(), revision: 1, expires: expires.toISOString().slice(0, 10), interactions: [] };
}

/** An ID made from a label: lower-case letters, digits and hyphens. */
export function slug(label: string): string {
  const s = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "") // accents, now separate marks, are dropped: "Über" gives "uber"
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || "interaction";
}

/** `wanted`, or `wanted-2`, `wanted-3`, ... if it is taken by another interaction. */
export function uniqueId(wanted: string, taken: readonly string[]): string {
  if (!taken.includes(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken.includes(`${wanted}-${n}`)) return `${wanted}-${n}`;
}

let nextKey = 1;

export function addInteraction(draft: Draft, region: Region, timeMs: number, durationMs: number): DraftInteraction {
  const start = clamp(Math.round(timeMs), 0, Math.max(0, durationMs - 1));
  const label = `Button ${draft.interactions.length + 1}`;
  const interaction: DraftInteraction = {
    key: nextKey++,
    id: uniqueId(slug(label), draft.interactions.map((i) => i.id)),
    idFollowsLabel: true,
    start,
    end: Math.min(durationMs, start + 3000),
    region: normalizeRegion(region),
    label,
    type: "open_url",
    url: "",
    text: "",
    title: "",
    body: "",
    to: 0,
  };
  draft.interactions.push(interaction);
  return interaction;
}

export function setLabel(draft: Draft, interaction: DraftInteraction, label: string): void {
  interaction.label = label;
  if (interaction.idFollowsLabel) {
    interaction.id = uniqueId(slug(label), draft.interactions.filter((i) => i !== interaction).map((i) => i.id));
  }
}

/** In time order, as a viewer meets them. */
export function inTimeOrder(interactions: readonly DraftInteraction[]): DraftInteraction[] {
  return [...interactions].sort((a, b) => a.start - b.start || a.end - b.end || a.key - b.key);
}

// Regions: fractions of the picture, origin at the top left.

/** A region from two corners given in any order, kept inside the picture. */
export function regionFromCorners(ax: number, ay: number, bx: number, by: number): Region {
  const x0 = clamp(Math.min(ax, bx), 0, 1);
  const y0 = clamp(Math.min(ay, by), 0, 1);
  const x1 = clamp(Math.max(ax, bx), 0, 1);
  const y1 = clamp(Math.max(ay, by), 0, 1);
  return { x: round4(x0), y: round4(y0), w: round4(x1 - x0), h: round4(y1 - y0) };
}

/** Inside the picture, not thinner than the minimum, and rounded to four places. */
export function normalizeRegion(r: Region): Region {
  const w = clamp(r.w, MIN_SIDE, 1);
  const h = clamp(r.h, MIN_SIDE, 1);
  const x = clamp(r.x, 0, 1 - w);
  const y = clamp(r.y, 0, 1 - h);
  // Rounding must not push the far edge past the picture.
  const rx = round4(x);
  const ry = round4(y);
  return { x: rx, y: ry, w: Math.min(round4(w), round4(1 - rx)), h: Math.min(round4(h), round4(1 - ry)) };
}

/** Moved by a fraction of the picture, without leaving it or changing size. */
export function moveRegion(r: Region, dx: number, dy: number): Region {
  return normalizeRegion({ ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) });
}

/** Which edges a resize handle moves. */
export interface Edges {
  left?: boolean;
  right?: boolean;
  top?: boolean;
  bottom?: boolean;
}

/** One or two edges dragged to a point; the opposite edges stay where they are. */
export function resizeRegion(r: Region, edges: Edges, px: number, py: number): Region {
  let left = r.x;
  let right = r.x + r.w;
  let top = r.y;
  let bottom = r.y + r.h;
  if (edges.left) left = clamp(px, 0, right - MIN_SIDE);
  if (edges.right) right = clamp(px, left + MIN_SIDE, 1);
  if (edges.top) top = clamp(py, 0, bottom - MIN_SIDE);
  if (edges.bottom) bottom = clamp(py, top + MIN_SIDE, 1);
  return normalizeRegion({ x: left, y: top, w: right - left, h: bottom - top });
}

// Times are shown and typed in seconds, and stored in whole milliseconds.

export function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(3).replace(/\.?0+$/, "") || "0";
}

/** Null when the text is not a time. */
export function parseSeconds(text: string): number | null {
  if (!/^\s*\d+(\.\d*)?\s*$|^\s*\.\d+\s*$/.test(text)) return null;
  return Math.round(Number(text) * 1000);
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  return `${m}:${String(s).padStart(2, "0")}.${String(total % 1000).padStart(3, "0")}`;
}

// From draft to manifest.

/** The manifest the draft describes, whether or not it is valid. */
export function buildManifest(draft: Draft, video: VideoInfo | null): unknown {
  return {
    version: "0.2",
    mediaId: draft.mediaId,
    revision: draft.revision,
    publisher: draft.publisher.trim().toLowerCase(),
    reference: video ? { width: video.width, height: video.height, durationMs: video.durationMs } : { width: 0, height: 0, durationMs: 0 },
    expires: /^\d{4}-\d{2}-\d{2}$/.test(draft.expires) ? `${draft.expires}T00:00:00Z` : draft.expires,
    interactions: inTimeOrder(draft.interactions).map((i) => ({
      id: i.id,
      start: i.start,
      end: i.end,
      region: i.region,
      trigger: "paused",
      label: i.label,
      action:
        i.type === "open_url"
          ? { type: i.type, url: i.url.trim() }
          : i.type === "copy_text"
            ? { type: i.type, text: i.text }
            : i.type === "show_info"
              ? { type: i.type, title: i.title, body: i.body }
              : { type: i.type, to: i.to },
    })),
  };
}

export interface Fault {
  /** The interaction at fault, or null for a fault in the manifest's own settings. */
  key: number | null;
  /** The field at fault, for example "label", "action.url", "publisher". */
  field: string;
  message: string;
}

export type Checked = { ok: true; manifest: Manifest } | { ok: false; fault: Fault };

const plain = (error: ManifestError): string => error.message;

/**
 * Checks the draft with the validator the player uses, and says which field
 * of which interaction is at fault. Adds the checks only an author needs.
 */
export function check(draft: Draft, video: VideoInfo | null, now = Date.now()): Checked {
  const settings = (field: string, message: string): Checked => ({ ok: false, fault: { key: null, field, message } });
  if (!video) return settings("video", "Open a video first.");
  if (!draft.publisher.trim()) return settings("publisher", "Give the publisher's domain name, for example example.org.");
  const ordered = inTimeOrder(draft.interactions);
  for (const i of ordered) {
    const fault = (field: string, message: string): Checked => ({ ok: false, fault: { key: i.key, field, message } });
    if (!i.label.trim()) return fault("label", "Give the button a label.");
    if (i.end > video.durationMs) return fault("end", "The interval ends after the video does.");
    if (i.type === "seek" && i.to > video.durationMs) return fault("action.to", "The time to jump to is after the end of the video.");
  }
  const result = validateManifest(buildManifest(draft, video));
  if (!result.ok) {
    const at = /^interactions\[(\d+)\](?:\.(.*))?$/.exec(result.error.path);
    if (at) return { ok: false, fault: { key: ordered[Number(at[1])]?.key ?? null, field: at[2] ?? "", message: plain(result.error) } };
    return settings(result.error.path, plain(result.error));
  }
  // The player would skip these silently; an author should hear about it.
  if (result.skipped.length > 0) return settings("interactions", `The player would not show "${result.skipped[0]!.id}".`);
  if (Date.parse(result.manifest.expires) <= now) return settings("expires", "The expiry date has already passed.");
  return { ok: true, manifest: result.manifest };
}

// Opening earlier work.

/** A draft from a manifest already made. Null if it is not a valid manifest. */
export function draftFromManifest(value: unknown): Draft | null {
  const result = validateManifest(value);
  if (!result.ok) return null;
  const m = result.manifest;
  return {
    publisher: m.publisher,
    mediaId: m.mediaId,
    revision: m.revision,
    expires: m.expires.slice(0, 10),
    interactions: m.interactions.map((i) => ({
      key: nextKey++,
      id: i.id,
      idFollowsLabel: false,
      start: i.start,
      end: i.end,
      region: { ...i.region },
      label: i.label,
      type: i.action.type,
      url: i.action.type === "open_url" ? i.action.url : "",
      text: i.action.type === "copy_text" ? i.action.text : "",
      title: i.action.type === "show_info" ? i.action.title : "",
      body: i.action.type === "show_info" ? i.action.body : "",
      to: i.action.type === "seek" ? i.action.to : 0,
    })),
  };
}

/** The manifest inside an envelope, read without checking the signature. For editing one's own work only. */
export function manifestInEnvelope(envelope: string): unknown {
  const part = envelope.trim().split(".")[1];
  if (!part) return null;
  try {
    const bytes = Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as { manifest?: unknown };
    return payload.manifest ?? null;
  } catch {
    return null;
  }
}

/** What a host adds to its trust policy to accept this publisher. */
export function trustPolicyEntry(publisher: string, kid: string, publicKey: string, registry: string): string {
  return JSON.stringify({ publishers: { [publisher]: { keys: [{ kid, publicKey }], registries: registry ? [registry] : [] } } }, null, 2);
}

/** A file name stem from the video's name. */
export function fileStem(videoName: string): string {
  return slug(videoName.replace(/\.[^.]+$/, "")) || "video";
}
