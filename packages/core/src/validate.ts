/**
 * Manifest parsing and validation (FR-3, NFR-8).
 *
 * The result is rebuilt from known fields only, so unknown fields are dropped
 * and nothing from the input object is passed through by reference.
 */
import {

  LIMITS,
  SUPPORTED_MAJOR,
  TRIGGERS,
  type Action,
  type Interaction,
  type Manifest,
  type Trigger,
} from "@rimp/spec";

export type ManifestErrorCode =
  | "too_large"
  | "too_deep"
  | "not_json"
  | "unsupported_version"
  | "too_many_interactions"
  | "duplicate_id"
  | "invalid";

export interface ManifestError {
  code: ManifestErrorCode;
  /** Where the problem is, for example `interactions[2].region.w`. */
  path: string;
  message: string;
}

export interface SkippedInteraction {
  id: string;
  reason: "unknown_trigger" | "unknown_action";
}

export type ParseResult =
  | { ok: true; manifest: Manifest; skipped: SkippedInteraction[] }
  | { ok: false; error: ManifestError };

class Invalid extends Error {
  readonly code: ManifestErrorCode;
  readonly path: string;
  constructor(code: ManifestErrorCode, path: string, message: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

const fail = (path: string, message: string, code: ManifestErrorCode = "invalid"): never => {
  throw new Invalid(code, path, message);
};

const VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const MEDIA_ID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PUBLISHER = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const EXPIRES = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$/;
const ID = /^[A-Za-z0-9._-]{1,64}$/;
// C0 controls, DEL and C1 controls. Tab and newline are allowed only in multi-line text.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_TAB_NEWLINE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const EPSILON = 1e-9;

type Obj = Record<string, unknown>;

function object(value: unknown, path: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "must be an object");
  return value as Obj;
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value)) fail(path, "must be an integer");
  const n = value as number;
  if (n < min || n > max) fail(path, `must be between ${min} and ${max}`);
  return n;
}

function text(value: unknown, path: string, max: number, multiline = false): string {
  if (typeof value !== "string") fail(path, "must be a string");
  const s = value as string;
  const length = [...s].length; // code points, as JSON Schema counts them
  if (length < 1) fail(path, "must not be empty");
  if (length > max) fail(path, `must be at most ${max} characters`);
  if ((multiline ? CONTROL_EXCEPT_TAB_NEWLINE : CONTROL).test(s)) fail(path, "must not contain control characters");
  return s;
}

function matching(value: unknown, path: string, pattern: RegExp, what: string): string {
  if (typeof value !== "string" || !pattern.test(value)) fail(path, `must be ${what}`);
  return value as string;
}

function fraction(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "must be a number");
  return value as number;
}

function expires(value: unknown, path: string): string {
  const s = matching(value, path, EXPIRES, "a UTC timestamp such as 2027-11-28T00:00:00Z");
  const ms = Date.parse(s);
  // Reject dates the calendar does not have, which some parsers roll forward.
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== s.slice(0, 19)) {
    fail(path, "must be a real date and time");
  }
  return s;
}

function httpsUrl(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path, "must be a string");
  const s = value as string;
  if (s.length > LIMITS.urlLength) fail(path, `must be at most ${LIMITS.urlLength} characters`);
  if (CONTROL.test(s) || /\s/.test(s)) fail(path, "must not contain spaces or control characters");
  if (!/^https:\/\//i.test(s)) fail(path, "must be an absolute https address");
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return fail(path, "must be a valid address");
  }
  if (url.protocol !== "https:" || url.hostname === "") fail(path, "must be an absolute https address");
  if (url.username !== "" || url.password !== "") fail(path, "must not contain a user name or password");
  return s;
}

function action(value: unknown, path: string, durationMs: number): Action | null {
  const a = object(value, path);
  const type = text(a.type, `${path}.type`, 32);
  switch (type) {
    case "open_url":
      return { type, url: httpsUrl(a.url, `${path}.url`) };
    case "copy_text":
      return { type, text: text(a.text, `${path}.text`, LIMITS.textLength, true) };
    case "show_info":
      return {
        type,
        title: text(a.title, `${path}.title`, LIMITS.titleLength),
        body: text(a.body, `${path}.body`, LIMITS.bodyLength, true),
      };
    case "seek":
      return { type, to: integer(a.to, `${path}.to`, 0, durationMs - 1) };
    default:
      return null;
  }
}

/** Validate an already-parsed JSON value. */
export function validateManifest(value: unknown): ParseResult {
  try {
    return check(value);
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: { code: e.code, path: e.path, message: e.message } };
    throw e;
  }
}

function check(value: unknown): ParseResult {
  const m = object(value, "manifest");

  // The version is read first: a manifest of another major version may have
  // any shape, and is ignored rather than reported as malformed.
  const version = matching(m.version, "version", VERSION, "of the form major.minor");
  if (Number(version.split(".")[0]) !== SUPPORTED_MAJOR) {
    fail("version", `major version ${version.split(".")[0]} is not supported`, "unsupported_version");
  }

  const mediaId = matching(m.mediaId, "mediaId", MEDIA_ID, "a lower-case UUID URN");
  const revision = integer(m.revision, "revision", 1, LIMITS.maxRevision);
  if (typeof m.publisher === "string" && m.publisher.length > LIMITS.publisherLength) {
    fail("publisher", "is too long");
  }
  const publisher = matching(m.publisher, "publisher", PUBLISHER, "a lower-case domain name");

  const ref = object(m.reference, "reference");
  const reference = {
    width: integer(ref.width, "reference.width", 1, LIMITS.maxDimension),
    height: integer(ref.height, "reference.height", 1, LIMITS.maxDimension),
    durationMs: integer(ref.durationMs, "reference.durationMs", 1, LIMITS.maxDurationMs),
  };
  const expiresAt = expires(m.expires, "expires");

  if (!Array.isArray(m.interactions)) fail("interactions", "must be a list");
  const list = m.interactions as unknown[];
  if (list.length > LIMITS.interactions) {
    fail("interactions", `must have at most ${LIMITS.interactions} entries`, "too_many_interactions");
  }

  const interactions: Interaction[] = [];
  const skipped: SkippedInteraction[] = [];
  const seen = new Set<string>();

  list.forEach((entry, n) => {
    const path = `interactions[${n}]`;
    const i = object(entry, path);
    const id = matching(i.id, `${path}.id`, ID, "1 to 64 letters, digits, dots, hyphens or underscores");
    if (seen.has(id)) fail(`${path}.id`, `"${id}" is used more than once`, "duplicate_id");
    seen.add(id);

    const start = integer(i.start, `${path}.start`, 0, reference.durationMs - 1);
    const end = integer(i.end, `${path}.end`, 1, reference.durationMs);
    if (start >= end) fail(`${path}.end`, "must be after start");

    const r = object(i.region, `${path}.region`);
    const region = {
      x: fraction(r.x, `${path}.region.x`),
      y: fraction(r.y, `${path}.region.y`),
      w: fraction(r.w, `${path}.region.w`),
      h: fraction(r.h, `${path}.region.h`),
    };
    if (region.x < 0 || region.x >= 1) fail(`${path}.region.x`, "must be at least 0 and less than 1");
    if (region.y < 0 || region.y >= 1) fail(`${path}.region.y`, "must be at least 0 and less than 1");
    if (region.w <= 0 || region.x + region.w > 1 + EPSILON) fail(`${path}.region.w`, "must be positive and stay inside the frame");
    if (region.h <= 0 || region.y + region.h > 1 + EPSILON) fail(`${path}.region.h`, "must be positive and stay inside the frame");

    const trigger = text(i.trigger, `${path}.trigger`, 32);
    const label = text(i.label, `${path}.label`, LIMITS.labelLength);
    const act = action(i.action, `${path}.action`, reference.durationMs);

    // Common fields are checked for every interaction. Only then is one with
    // an unknown trigger or action type set aside (FR-3).
    if (!(TRIGGERS as readonly string[]).includes(trigger)) {
      skipped.push({ id, reason: "unknown_trigger" });
    } else if (act === null) {
      skipped.push({ id, reason: "unknown_action" });
    } else {
      interactions.push({ id, start, end, region, trigger: trigger as Trigger, label, action: act });
    }
  });

  return {
    ok: true,
    manifest: { version, mediaId, revision, publisher, reference, expires: expiresAt, interactions },
    skipped,
  };
}

/** Deepest nesting of objects and arrays in JSON text, found without parsing it. */
function nestingDepth(source: string): number {
  let depth = 0;
  let deepest = 0;
  let inString = false;
  for (let k = 0; k < source.length; k++) {
    const c = source.charCodeAt(k);
    if (inString) {
      if (c === 0x5c) k++; // backslash: skip the escaped character
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x7b || c === 0x5b) deepest = Math.max(deepest, ++depth);
    else if (c === 0x7d || c === 0x5d) depth--;
  }
  return deepest;
}

export type JsonTextResult =
  | { ok: true; value: unknown }
  | { ok: false; code: "too_large" | "too_deep" | "not_json" };

/**
 * Parse JSON text from an untrusted source. Size and nesting are checked
 * before the text is handed to the JSON parser (NFR-8).
 */
export function parseJsonText(source: string, maxBytes: number, maxDepth: number): JsonTextResult {
  if (typeof source !== "string") return { ok: false, code: "not_json" };
  // A UTF-16 unit is at most 3 UTF-8 bytes, so short text needs no exact count.
  if (source.length > maxBytes || (source.length * 3 > maxBytes && new TextEncoder().encode(source).length > maxBytes)) {
    return { ok: false, code: "too_large" };
  }
  if (nestingDepth(source) > maxDepth) return { ok: false, code: "too_deep" };
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch {
    return { ok: false, code: "not_json" };
  }
}

const MESSAGES = {
  too_large: `manifest is larger than ${LIMITS.manifestBytes} bytes`,
  too_deep: `manifest is nested more than ${LIMITS.nestingDepth} levels deep`,
  not_json: "manifest is not valid JSON",
} as const;

/** Parse and validate manifest text, enforcing the size and depth limits first. */
export function parseManifest(source: string): ParseResult {
  const parsed = parseJsonText(source, LIMITS.manifestBytes, LIMITS.nestingDepth);
  if (!parsed.ok) return { ok: false, error: { code: parsed.code, path: "manifest", message: MESSAGES[parsed.code] } };
  return validateManifest(parsed.value);
}
