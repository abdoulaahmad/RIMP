/**
 * One authoring session: a video, the draft manifest being built for it, and
 * what has been made from the draft. Everything the server's tools do is
 * here, apart from the protocol itself, so it can be tested directly.
 *
 * Two things never leave this module in a result or an error: the contents of
 * the private key file and the registry token.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  ACTION_NAMES,
  addInteraction,
  check,
  clock,
  draftFromManifest,
  fileStem,
  inTimeOrder,
  manifestInEnvelope,
  newDraft,
  normalizeRegion,
  setLabel,
  trustPolicyEntry,
  uniqueId,
  type Draft,
  type DraftInteraction,
} from "@rimp/authoring";
import { BarDetector, coverage, describeFrame, hammingDistance, lumaFrame, serializeFingerprint, summarizeFingerprint, type Descriptor } from "@rimp/fingerprint";
import { LIMITS, type ActionType, type Manifest, type Region } from "@rimp/spec";
import { parseTrustPolicy, signEnvelope, verifyEnvelope } from "@rimp/trust";
import { COLOURS, gridFrames, probe, still, type StillOptions, type VideoFile } from "./media.ts";

/** The project's public registry. RIMP_PUBLIC_REGISTRY names another, for testing. */
export const PUBLIC_REGISTRY = "https://rimp-registry.vercel.app";
export const publicRegistry = (): string => process.env.RIMP_PUBLIC_REGISTRY ?? PUBLIC_REGISTRY;

/** A problem the assistant or the person can do something about. Its message is safe to show. */
export class Refusal extends Error {}

const INTERVAL_MS = 500;
const MIN_QUALITY = 50;
/** Neighbouring samples this far apart, in bits, are taken to be different scenes. */
const SCENE_BITS = 40;
const REST_BITS = 8;

export interface Scene {
  startMs: number;
  endMs: number;
  /** Share of the scene in which the picture holds still, 0 to 1. */
  still: number;
  /** A good moment to look at: the middle of the longest still stretch, or of the scene. */
  lookAtMs: number;
}

export interface ActionInput {
  type: ActionType;
  url?: string | undefined;
  text?: string | undefined;
  title?: string | undefined;
  body?: string | undefined;
  toMs?: number | undefined;
}

export interface InteractionInput {
  label?: string | undefined;
  startMs?: number | undefined;
  endMs?: number | undefined;
  region?: Region | undefined;
  action?: ActionInput | undefined;
  id?: string | undefined;
}

interface Opened {
  path: string;
  name: string;
  video: VideoFile;
  block: Uint8Array<ArrayBuffer>;
  records: Descriptor[];
  uncovered: number;
  discarded: number;
  scenes: Scene[];
}

/** Splits the sampled timeline into scenes, and finds where each one rests. */
export function findScenes(all: readonly Descriptor[], durationMs: number): Scene[] {
  if (all.length === 0) return [{ startMs: 0, endMs: durationMs, still: 0, lookAtMs: Math.floor(durationMs / 2) }];
  const scenes: Scene[] = [];
  let first = 0;
  const close = (last: number) => {
    const startMs = all[first]!.timeMs;
    const endMs = last + 1 < all.length ? all[last + 1]!.timeMs : durationMs;
    // The longest run of samples that are nearly the same.
    let best = [first, first];
    let run = first;
    let stillPairs = 0;
    for (let i = first + 1; i <= last; i++) {
      if (hammingDistance(all[i - 1]!.hash, all[i]!.hash) <= REST_BITS) {
        stillPairs++;
        if (i - run > best[1]! - best[0]!) best = [run, i];
      } else run = i;
    }
    const rested = best[1]! > best[0]!;
    const lookAtMs = rested ? Math.round((all[best[0]!]!.timeMs + all[best[1]!]!.timeMs) / 2) : Math.round((startMs + Math.min(endMs, durationMs)) / 2);
    scenes.push({ startMs, endMs, still: last > first ? Math.round((stillPairs / (last - first)) * 100) / 100 : 0, lookAtMs: Math.min(lookAtMs, Math.max(0, durationMs - 100)) });
  };
  for (let i = 1; i < all.length; i++) {
    if (hammingDistance(all[i - 1]!.hash, all[i]!.hash) >= SCENE_BITS) {
      close(i - 1);
      first = i;
    }
  }
  close(all.length - 1);
  return scenes;
}

const describeAction = (i: DraftInteraction): string =>
  i.type === "open_url"
    ? `opens the link ${i.url.trim() || "(none given)"}`
    : i.type === "copy_text"
      ? `copies the text ${JSON.stringify(i.text)}`
      : i.type === "show_info"
        ? `shows the information titled ${JSON.stringify(i.title)}: ${JSON.stringify(i.body)}`
        : `jumps to ${clock(i.to)}`;

export class Session {
  private opened: Opened | null = null;
  private draft: Draft = newDraft();
  private envelope = "";
  private publicKey = "";
  private kid = "";
  private registeredWith = "";

  private get video(): Opened {
    if (!this.opened) throw new Refusal("No video is open. Call open_video first.");
    return this.opened;
  }

  /** Any change to the draft makes an earlier signature stale. */
  private touched(): void {
    this.envelope = "";
    this.registeredWith = "";
  }

  private find(id: string): DraftInteraction {
    const i = this.draft.interactions.find((x) => x.id === id);
    if (!i) throw new Refusal(`There is no interaction with the ID "${id}". Existing IDs: ${this.draft.interactions.map((x) => x.id).join(", ") || "none"}.`);
    return i;
  }

  /** Opens a video and fingerprints it. Any draft in progress is kept only if it was for the same file. */
  async openVideo(path: string): Promise<{ name: string; video: VideoFile; scenes: Scene[]; fingerprint: { records: number; coveredShare: number; discarded: number } }> {
    const full = resolve(path);
    if (!existsSync(full)) throw new Refusal("There is no file at that path.");
    const video = await probe(full);
    if (video.durationMs > LIMITS.maxDurationMs || video.width > LIMITS.maxDimension || video.height > LIMITS.maxDimension) throw new Refusal("That video is larger or longer than a manifest can describe.");

    // Black bars, from every fourth sample; then the samples themselves.
    const detector = new BarDetector();
    for await (const f of gridFrames(full, video, INTERVAL_MS * 4)) detector.add(lumaFrame(f.rgb, video.width, video.height, 3));
    const box = detector.box();
    const all: Descriptor[] = [];
    for await (const f of gridFrames(full, video, INTERVAL_MS)) {
      if (f.timeMs >= video.durationMs) break;
      const d = describeFrame(lumaFrame(f.rgb, video.width, video.height, 3), box);
      all.push({ hash: d.hash, timeMs: f.timeMs, quality: d.quality });
    }
    if (all.length === 0) throw new Refusal("No frames could be read from that video.");
    const records = all.filter((r) => r.quality >= MIN_QUALITY);
    const sameFile = this.opened?.path === full;
    this.opened = {
      path: full,
      name: basename(full),
      video,
      block: serializeFingerprint(records),
      records,
      uncovered: coverage(records, video.durationMs, INTERVAL_MS).uncovered,
      discarded: all.length - records.length,
      scenes: findScenes(all, video.durationMs),
    };
    if (!sameFile) this.draft = newDraft();
    this.touched();
    return {
      name: this.opened.name,
      video,
      scenes: this.opened.scenes,
      fingerprint: { records: records.length, coveredShare: Math.round((1 - this.opened.uncovered) * 100) / 100, discarded: this.opened.discarded },
    };
  }

  /** A JPEG of the video at a time. */
  async frame(timeMs: number, options: StillOptions = {}): Promise<Buffer> {
    const v = this.video;
    if (!(timeMs >= 0 && timeMs <= v.video.durationMs)) throw new Refusal(`The time must be between 0 and ${v.video.durationMs} ms.`);
    return still(v.path, Math.min(timeMs, Math.max(0, v.video.durationMs - 50)), options);
  }

  /** The frame at a time with the regions active then drawn on it, and which colour is which. */
  async preview(timeMs: number, all = false): Promise<{ image: Buffer; legend: string[] }> {
    const shown = inTimeOrder(this.draft.interactions).filter((i) => all || (timeMs >= i.start && timeMs < i.end));
    const image = await this.frame(timeMs, { boxes: shown.map((i) => i.region) });
    return { image, legend: shown.map((i, n) => `${COLOURS[n % COLOURS.length]}: "${i.label}" (${i.id}), ${clock(i.start)} to ${clock(i.end)}`) };
  }

  settings(input: { publisher?: string | undefined; expires?: string | undefined; revision?: number | undefined }): void {
    if (input.publisher !== undefined) this.draft.publisher = input.publisher;
    if (input.expires !== undefined) this.draft.expires = input.expires;
    if (input.revision !== undefined) this.draft.revision = input.revision;
    this.touched();
  }

  private apply(i: DraftInteraction, input: InteractionInput): void {
    if (input.label !== undefined) setLabel(this.draft, i, input.label);
    if (input.id !== undefined) {
      i.id = input.id;
      i.idFollowsLabel = false;
    }
    if (input.startMs !== undefined) i.start = Math.round(input.startMs);
    if (input.endMs !== undefined) i.end = Math.round(input.endMs);
    if (input.region !== undefined) i.region = normalizeRegion(input.region);
    const a = input.action;
    if (a !== undefined) {
      i.type = a.type;
      if (a.url !== undefined) i.url = a.url;
      if (a.text !== undefined) i.text = a.text;
      if (a.title !== undefined) i.title = a.title;
      if (a.body !== undefined) i.body = a.body;
      if (a.toMs !== undefined) i.to = Math.round(a.toMs);
    }
  }

  add(input: InteractionInput & { region: Region; startMs: number }): string {
    const v = this.video;
    if (this.draft.interactions.length >= LIMITS.interactions) throw new Refusal(`A manifest holds at most ${LIMITS.interactions} interactions.`);
    if (input.id !== undefined && this.draft.interactions.some((x) => x.id === input.id)) {
      throw new Refusal(`The ID "${input.id}" is taken. A free one would be "${uniqueId(input.id, this.draft.interactions.map((x) => x.id))}".`);
    }
    const i = addInteraction(this.draft, input.region, input.startMs, v.video.durationMs);
    this.apply(i, input);
    // The ID is what the assistant refers to it by from now on, so it stops following the label.
    i.idFollowsLabel = false;
    this.touched();
    return i.id;
  }

  update(id: string, input: InteractionInput): string {
    const i = this.find(id);
    if (input.id !== undefined && input.id !== id && this.draft.interactions.some((x) => x.id === input.id)) throw new Refusal(`The ID "${input.id}" is taken.`);
    this.apply(i, input);
    this.touched();
    return i.id;
  }

  remove(id: string): void {
    const i = this.find(id);
    this.draft.interactions = this.draft.interactions.filter((x) => x !== i);
    this.touched();
  }

  /** The draft as it stands, and what, if anything, is wrong with it. */
  state(): { publisher: string; mediaId: string; revision: number; expires: string; interactions: object[]; problem: string | null; signed: boolean; registeredWith: string | null } {
    return {
      publisher: this.draft.publisher,
      mediaId: this.draft.mediaId,
      revision: this.draft.revision,
      expires: this.draft.expires,
      interactions: inTimeOrder(this.draft.interactions).map((i) => ({
        id: i.id,
        label: i.label,
        startMs: i.start,
        endMs: i.end,
        region: i.region,
        action: i.type === "open_url" ? { type: i.type, url: i.url } : i.type === "copy_text" ? { type: i.type, text: i.text } : i.type === "show_info" ? { type: i.type, title: i.title, body: i.body } : { type: i.type, toMs: i.to },
      })),
      problem: this.problem(),
      signed: this.envelope !== "",
      registeredWith: this.registeredWith || null,
    };
  }

  /** Null when the draft is a valid manifest; otherwise what is wrong, naming the interaction and field. */
  problem(): string | null {
    const result = check(this.draft, this.opened?.video ?? null);
    if (result.ok) return null;
    const { key, field, message } = result.fault;
    const i = this.draft.interactions.find((x) => x.key === key);
    return i ? `In "${i.id}"${field ? `, field ${field}` : ""}: ${message}` : `${field ? `${field}: ` : ""}${message}`;
  }

  private valid(): Manifest {
    const result = check(this.draft, this.video.video);
    if (!result.ok) throw new Refusal(`The draft is not a valid manifest yet. ${this.problem()}`);
    return result.manifest;
  }

  /** In plain words, everything a signature would cover. For the person to read before approving. */
  summary(): string {
    const m = this.valid();
    const lines = [
      `Publisher: ${m.publisher}`,
      `Video: ${this.video.name}, ${m.reference.width} x ${m.reference.height}, ${clock(m.reference.durationMs)}`,
      `Media ID: ${m.mediaId}, revision ${m.revision}, expires ${m.expires}`,
      `${m.interactions.length} interaction${m.interactions.length === 1 ? "" : "s"}:`,
      ...inTimeOrder(this.draft.interactions).map((i, n) => `  ${n + 1}. "${i.label}" from ${clock(i.start)} to ${clock(i.end)} (${ACTION_NAMES[i.type]}): ${describeAction(i)}`),
    ];
    const links = this.draft.interactions.filter((i) => i.type === "open_url").map((i) => i.url.trim());
    if (links.length) lines.push(`Links a viewer could be sent to: ${[...new Set(links)].join(", ")}`);
    return lines.join("\n");
  }

  /**
   * Signs the draft. `approve`, when given, is asked first with the summary;
   * it answers true, false, or null if the person could not be asked.
   */
  async sign(keyFile: string, kid: string, approve?: (summary: string) => Promise<boolean | null>): Promise<{ summary: string; publicKey: string; asked: boolean }> {
    const manifest = this.valid();
    const summary = this.summary();
    let jwk: { kty?: unknown; crv?: unknown; d?: unknown; x?: unknown };
    try {
      jwk = JSON.parse(await readFile(resolve(keyFile), "utf8")) as typeof jwk;
    } catch {
      // Nothing from the file, not even a parser's complaint, goes into the message.
      throw new Refusal("The key file could not be read as JSON. Give the path to an Ed25519 private key in JWK form.");
    }
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.d !== "string" || typeof jwk.x !== "string") throw new Refusal("That file is not an Ed25519 private key in JWK form.");
    let privateKey: CryptoKey;
    try {
      privateKey = await crypto.subtle.importKey("jwk", jwk as JsonWebKey, { name: "Ed25519" }, false, ["sign"]);
    } catch {
      throw new Refusal("The key file could not be used as an Ed25519 private key.");
    }
    const publicKey = jwk.x;
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(kid)) throw new Refusal("The key ID must be 1 to 64 letters, digits, dots, hyphens or underscores.");

    const answer = approve ? await approve(summary) : null;
    if (answer === false) throw new Refusal("Signing was declined. Nothing was signed.");

    const envelope = await signEnvelope({ manifest, fingerprint: await summarizeFingerprint(this.video.block) }, privateKey, kid);
    const policy = parseTrustPolicy({ publishers: { [manifest.publisher]: { keys: [{ kid, publicKey }], registries: [] } } });
    const verified = policy.ok ? await verifyEnvelope(envelope, policy.policy, { requireFingerprint: true }) : null;
    if (!verified?.ok) throw new Refusal("The signed envelope did not verify, so it was discarded.");
    this.envelope = envelope;
    this.publicKey = publicKey;
    this.kid = kid;
    this.registeredWith = "";
    return { summary, publicKey, asked: answer === true };
  }

  /**
   * Makes a new key pair and writes the private half to a file only its owner
   * can read. Returns the public half, which is all anyone else needs.
   */
  async createKey(path: string): Promise<{ file: string; publicKey: string }> {
    const full = resolve(path);
    if (existsSync(full)) throw new Refusal("A file already exists at that path. A key is never overwritten; choose another path.");
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    try {
      await writeFile(full, JSON.stringify(jwk, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    } catch {
      throw new Refusal("The key file could not be written there.");
    }
    return { file: full, publicKey: jwk.x! };
  }

  /**
   * Sends the signed envelope and fingerprint to a registry: the public one,
   * or one the publisher runs, named by its address. The token is read from a
   * file or an environment variable.
   */
  async register(target: string, token: { file?: string | undefined; env?: string | undefined }, fetcher: typeof fetch = fetch): Promise<{ mediaId: string; revision: number; registry: string }> {
    if (!this.envelope) throw new Refusal("Nothing is signed. Call sign first; any change to the draft after signing means signing again.");
    const registry = target.trim() === "" || target.trim().toLowerCase() === "public" ? publicRegistry() : target;
    let url: URL;
    try {
      url = new URL(`${registry.trim().replace(/\/+$/, "")}/v1/media`);
    } catch {
      throw new Refusal('That is not a registry address. Give "public" for the public registry, or the address of your own.');
    }
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Refusal("A registry address must begin with https://.");
    let secret: string;
    if (token.file) {
      try {
        secret = (await readFile(resolve(token.file), "utf8")).trim();
      } catch {
        throw new Refusal("The token file could not be read.");
      }
    } else secret = (process.env[token.env ?? "RIMP_TOKEN"] ?? "").trim();
    if (!secret) throw new Refusal(`No registry token was found. Give tokenFile, or set the environment variable ${token.env ?? "RIMP_TOKEN"} where the server runs. The token itself must not be put in the conversation.`);

    let response: Response;
    try {
      response = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
        body: JSON.stringify({ envelope: this.envelope, fingerprint: Buffer.from(this.video.block).toString("base64url") }),
      });
    } catch {
      throw new Refusal("The registry could not be reached.");
    }
    if (!response.ok) {
      let said = "";
      try {
        said = ((await response.json()) as { error?: { message?: string } }).error?.message ?? "";
      } catch {
        // the status is all there is
      }
      const hint =
        response.status === 401 || response.status === 403
          ? " A registry accepts a publisher only once it knows their domain and public key, and has issued them a token. On the public registry that is arranged with its operator."
          : "";
      throw new Refusal(`The registry refused (${response.status})${said ? `: ${said}` : "."}${hint}`);
    }
    this.registeredWith = url.origin;
    return { mediaId: this.draft.mediaId, revision: this.draft.revision, registry: url.origin };
  }

  /** Writes the manifest, and the envelope and fingerprint once they exist, into a folder. */
  async export(dir: string, overwrite = false): Promise<{ files: string[]; trustPolicy: string | null }> {
    const manifest = this.valid();
    const folder = resolve(dir);
    const stem = fileStem(this.video.name);
    const out: [string, string | Uint8Array][] = [
      [`${stem}.rimp.json`, JSON.stringify(manifest, null, 2) + "\n"],
      [`${stem}.rfp`, this.video.block],
    ];
    if (this.envelope) out.push([`${stem}.rimp.jws`, this.envelope + "\n"]);
    for (const [name] of out) if (!overwrite && existsSync(join(folder, name))) throw new Refusal(`${name} already exists in that folder. Pass overwrite to replace it.`);
    await mkdir(folder, { recursive: true });
    for (const [name, content] of out) await writeFile(join(folder, name), content);
    return {
      files: out.map(([name]) => join(folder, name)),
      trustPolicy: this.envelope ? trustPolicyEntry(manifest.publisher, this.kid, this.publicKey, this.registeredWith) : null,
    };
  }

  /** Continues from a manifest or an envelope already made. An envelope is taken as published, so the next revision is drafted. */
  async openManifest(path: string): Promise<{ revision: number; interactions: number; fromEnvelope: boolean }> {
    let text: string;
    try {
      text = await readFile(resolve(path), "utf8");
    } catch {
      throw new Refusal("There is no readable file at that path.");
    }
    let source: unknown;
    let fromEnvelope = false;
    try {
      source = JSON.parse(text);
    } catch {
      source = manifestInEnvelope(text);
      fromEnvelope = true;
    }
    const draft = draftFromManifest(source);
    // What the file held is not repeated: it may not have been a manifest at all.
    if (!draft) throw new Refusal("That file is not a manifest or an envelope.");
    if (fromEnvelope) draft.revision = Math.min(draft.revision + 1, LIMITS.maxRevision);
    this.draft = draft;
    this.touched();
    return { revision: draft.revision, interactions: draft.interactions.length, fromEnvelope };
  }
}
