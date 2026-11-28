/**
 * Types and limits for the RIMP manifest, major version 0.
 * The normative description is docs/03-design/data-model.md; the JSON Schema
 * in ../schema and the fixtures in ../fixtures are its machine-readable form.
 */
import schema from "../schema/manifest.schema.json" with { type: "json" };

export const manifestSchema: Record<string, unknown> = schema;

/** The major version this code understands. Other majors are ignored (FR-3). */
export const SUPPORTED_MAJOR = 0;

/** Parser limits (NFR-8) and field limits. */
export const LIMITS = {
  manifestBytes: 256 * 1024,
  interactions: 200,
  nestingDepth: 8,
  idLength: 64,
  labelLength: 80,
  titleLength: 80,
  bodyLength: 2000,
  textLength: 2000,
  urlLength: 2048,
  publisherLength: 253,
  maxRevision: 2147483647,
  maxDimension: 16384,
  maxDurationMs: 86_400_000,
} as const;

export const TRIGGERS = ["paused"] as const;
export type Trigger = (typeof TRIGGERS)[number];

export const ACTION_TYPES = ["open_url", "copy_text", "show_info", "seek"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export type Action =
  | { type: "open_url"; url: string }
  | { type: "copy_text"; text: string }
  | { type: "show_info"; title: string; body: string }
  | { type: "seek"; to: number };

/** Fractions of the reference frame, origin at the top left. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Interaction {
  id: string;
  /** Milliseconds on the reference timeline; active while start <= t < end. */
  start: number;
  end: number;
  region: Region;
  trigger: Trigger;
  label: string;
  action: Action;
}

export interface Reference {
  width: number;
  height: number;
  durationMs: number;
}

export interface Manifest {
  version: string;
  mediaId: string;
  revision: number;
  publisher: string;
  reference: Reference;
  /** RFC 3339 timestamp in UTC. */
  expires: string;
  interactions: Interaction[];
}

/** Shape of a file in ../fixtures. */
export interface Fixture {
  description: string;
  /** The manifest as a JSON value, or `text` for cases that are not valid JSON values. */
  manifest?: unknown;
  text?: string;
  expect:
    | { accepted: true; interactions: string[]; skipped: string[] }
    | { accepted: false; code: string };
}
