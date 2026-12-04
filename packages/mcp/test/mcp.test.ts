import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describeFrame, lumaFrame, parseFingerprint } from "@rimp/fingerprint";
import { recover } from "@rimp/recovery";
import { parseTrustPolicy, verifyEnvelope } from "@rimp/trust";
import { admin } from "../../../services/registry/src/index.ts";
import { ORIGIN, world, type World } from "../../../services/registry/test/helpers.ts";
import { gridFrames, probe } from "../src/media.ts";
import { createServer } from "../src/server.ts";
import { findScenes, PUBLIC_REGISTRY, Refusal, Session } from "../src/session.ts";

const file = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const TRAILER = file("apps/demo/public/trailer.mp4");
const TRIMMED = file("apps/demo/e2e/assets/trailer-trimmed-small.mp4");

// These tests read video, so they need FFmpeg. Where there is none they are skipped, and say so.
// It is taken from RIMP_FFMPEG or FFMPEG, then from the spike's Python environment, then from the PATH.
function findFfmpeg(): string {
  const set = process.env.RIMP_FFMPEG ?? process.env.FFMPEG;
  if (set) return set;
  const python = file("spike/.venv/bin/python");
  if (existsSync(python)) {
    const found = spawnSync(python, ["-I", "-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  return "ffmpeg";
}
const FFMPEG = findFfmpeg();
process.env.RIMP_FFMPEG = FFMPEG;
const hasFfmpeg = spawnSync(FFMPEG, ["-version"]).status === 0;

let dir: string;
let keyFile: string;
let tokenFile: string;
let secret: string;
let publicKey: string;
let w: World;
const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  return w.call(url.pathname + url.search, init);
}) as typeof fetch;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "rimp-mcp-"));
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  secret = jwk.d!;
  publicKey = jwk.x!;
  keyFile = join(dir, "private.jwk");
  writeFileSync(keyFile, JSON.stringify(jwk));
  w = await world();
  await admin.addKey(w.db, "example.org", "mcp-1", publicKey);
  await w.db.query("UPDATE publisher_keys SET valid_from = '2026-11-28T00:00:00Z'");
  tokenFile = join(dir, "token");
  writeFileSync(tokenFile, w.token + "\n");
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await w.db.close();
});

const docs = { label: "Read the docs", startMs: 1000, endMs: 8000, region: { x: 0.36, y: 0.6, w: 0.28, h: 0.12 }, action: { type: "open_url" as const, url: "https://example.org/" } };

describe("scenes", () => {
  const h = (seed: number) => Uint8Array.from({ length: 32 }, (_, i) => (seed * 31 + i * seed * 7 + (seed << (i % 5))) & 0xff);
  it("splits where the picture changes and looks where it rests", () => {
    const all = [1, 1, 1, 1, 2, 3, 4, 4, 4].map((seed, n) => ({ hash: h(seed * 101), timeMs: n * 500, quality: 90 }));
    const scenes = findScenes(all, 4500);
    expect(scenes.map((s) => [s.startMs, s.endMs])).toEqual([[0, 2000], [2000, 2500], [2500, 3000], [3000, 4500]]);
    expect(scenes[0]).toMatchObject({ still: 1, lookAtMs: 750 });
    expect(scenes[3]).toMatchObject({ still: 1, lookAtMs: 3500 });
  });
  it("gives one scene for a video with no readable frames", () => {
    expect(findScenes([], 3000)).toEqual([{ startMs: 0, endMs: 3000, still: 0, lookAtMs: 1500 }]);
  });
});

describe.skipIf(!hasFfmpeg)("a session on the demo trailer", () => {
  const session = new Session();

  it("refuses to work before a video is open, in words", async () => {
    const empty = new Session();
    expect(() => empty.add({ ...docs })).toThrow(Refusal);
    await expect(empty.frame(0)).rejects.toThrow("open_video");
    await expect(empty.openVideo(join(dir, "nothing.mp4"))).rejects.toThrow("no file");
    await expect(empty.openVideo(keyFile)).rejects.toThrow("could not be read as a video");
  });

  it("opens the video, fingerprints it, and reports its scenes (S10-3)", async () => {
    const opened = await session.openVideo(TRAILER);
    expect(opened.video).toEqual({ width: 1280, height: 720, durationMs: 24000 });
    // The trailer changes scene at 8 s and at 16 s.
    expect(opened.scenes.map((s) => [s.startMs, s.endMs])).toEqual([[0, 8000], [8000, 16000], [16000, 24000]]);
    expect(opened.fingerprint.records).toBe(48);
    expect(opened.fingerprint.coveredShare).toBe(1);
    for (const s of opened.scenes) expect(s.lookAtMs).toBeGreaterThanOrEqual(s.startMs);
  }, 120_000);

  it("gives frames as JPEG images, with and without a grid (S10-4)", async () => {
    const plain = await session.frame(5000);
    const grid = await session.frame(5000, { grid: true, maxSide: 512 });
    for (const image of [plain, grid]) expect([image[0], image[1]]).toEqual([0xff, 0xd8]);
    expect(plain.equals(grid)).toBe(false);
    await expect(session.frame(99_000)).rejects.toThrow("between 0 and 24000");
  });

  it("drafts, and says what is wrong in words naming the interaction and the field (S10-5)", () => {
    expect(session.problem()).toContain("publisher");
    session.settings({ publisher: "example.org" });
    expect(session.problem()).toBeNull();
    const id = session.add(docs);
    expect(id).toBe("read-the-docs");
    session.update(id, { action: { type: "open_url", url: "http://example.org/" } });
    expect(session.problem()).toMatch(/In "read-the-docs", field action\.url/);
    session.update(id, { action: { type: "open_url", url: "https://example.org/" } });
    session.update(id, { endMs: 60_000 });
    expect(session.problem()).toMatch(/In "read-the-docs", field end/);
    session.update(id, { endMs: 8000 });
    expect(session.problem()).toBeNull();
    expect(() => session.add({ ...docs, id })).toThrow(/taken.*read-the-docs-2/);
    expect(() => session.update("nope", {})).toThrow(/no interaction.*read-the-docs/);
    const about = session.add({ label: "About", startMs: 16000, endMs: 23000, region: { x: 0.1, y: 0.7, w: 0.3, h: 0.15 }, action: { type: "show_info", title: "About", body: "Made by an assistant." } });
    session.remove(about);
    expect(session.state().interactions).toHaveLength(1);
    session.add({ label: "About", startMs: 16000, endMs: 23000, region: { x: 0.1, y: 0.7, w: 0.3, h: 0.15 }, action: { type: "show_info", title: "About", body: "Made by an assistant." } });
    expect(session.state()).toMatchObject({ problem: null, signed: false, interactions: [{ id: "read-the-docs" }, { id: "about" }] });
  });

  it("draws the regions that are active at a time (S10-6)", async () => {
    const at5 = await session.preview(5000);
    expect(at5.legend).toEqual(['yellow: "Read the docs" (read-the-docs), 0:01.000 to 0:08.000']);
    expect(at5.image.equals(await session.frame(5000))).toBe(false);
    expect((await session.preview(12000)).legend).toEqual([]);
    expect((await session.preview(12000, true)).legend).toHaveLength(2);
  });

  it("will not register before signing, nor sign with something that is not a key (S10-8)", async () => {
    await expect(session.register(ORIGIN, { file: tokenFile }, fetcher)).rejects.toThrow("Nothing is signed");
    const notKey = join(dir, "not-a-key.json");
    writeFileSync(notKey, JSON.stringify({ kty: "OKP", crv: "Ed25519", x: publicKey, note: "SECRET-LOOKING-TEXT" }));
    await expect(session.sign(notKey, "mcp-1")).rejects.toThrow("not an Ed25519 private key");
    const garbage = join(dir, "garbage.txt");
    writeFileSync(garbage, "TOP-SECRET not json");
    const failure = await session.sign(garbage, "mcp-1").catch((e: Error) => e.message);
    expect(failure).not.toContain("TOP-SECRET");
    await expect(session.sign(keyFile, "bad kid!")).rejects.toThrow("key ID");
  });

  it("does not sign when the person declines, and says exactly what is signed when they agree (S10-9)", async () => {
    await expect(session.sign(keyFile, "mcp-1", async () => false)).rejects.toThrow("declined");
    expect(session.state().signed).toBe(false);
    let shown = "";
    const signed = await session.sign(keyFile, "mcp-1", async (summary) => ((shown = summary), true));
    expect(signed.asked).toBe(true);
    expect(shown).toContain("Publisher: example.org");
    expect(shown).toContain('1. "Read the docs" from 0:01.000 to 0:08.000 (Open a link): opens the link https://example.org/');
    expect(shown).toContain("Links a viewer could be sent to: https://example.org/");
    expect(shown).toContain('shows the information titled "About"');
    expect(signed.publicKey).toBe(publicKey);
    expect(JSON.stringify(signed)).not.toContain(secret);
    // A change after signing makes the signature stale.
    session.update("about", { label: "About this video" });
    expect(session.state().signed).toBe(false);
    await session.sign(keyFile, "mcp-1");
  });

  it("registers, exports, and the result is recovered from a trimmed, shrunken copy (S10-7)", async () => {
    await expect(session.register("http://registry.test", { file: tokenFile }, fetcher)).rejects.toThrow("https://");
    await expect(session.register("not an address", { file: tokenFile }, fetcher)).rejects.toThrow('Give "public"');
    await expect(session.register(ORIGIN, { env: "RIMP_TOKEN_NOT_SET_ANYWHERE" }, fetcher)).rejects.toThrow("must not be put in the conversation");
    const wrong = join(dir, "wrong-token");
    writeFileSync(wrong, "rimp_this_is_not_the_token_0000000000");
    const refused = await session.register(ORIGIN, { file: wrong }, fetcher).catch((e: Error) => e.message);
    expect(refused).toContain("refused (401)");
    expect(refused).toContain("arranged with its operator");
    expect(refused).not.toContain("rimp_this_is_not");

    const registered = await session.register(ORIGIN, { file: tokenFile }, fetcher);
    expect(registered).toMatchObject({ revision: 1, registry: ORIGIN });
    expect(JSON.stringify(registered)).not.toContain(w.token);

    const out = join(dir, "out");
    const exported = await session.export(out);
    expect(exported.files.map((f) => f.slice(out.length + 1)).sort()).toEqual(["trailer.rfp", "trailer.rimp.json", "trailer.rimp.jws"]);
    await expect(session.export(out)).rejects.toThrow("already exists");
    const entry = JSON.parse(exported.trustPolicy!) as { publishers: Record<string, { keys: { kid: string; publicKey: string }[]; registries: string[] }> };
    expect(entry.publishers["example.org"]).toEqual({ keys: [{ kid: "mcp-1", publicKey }], registries: [ORIGIN] });

    // The exported files are what a player would accept.
    const policy = parseTrustPolicy(entry);
    if (!policy.ok) throw new Error(policy.message);
    const envelope = readFileSync(join(out, "trailer.rimp.jws"), "utf8").trim();
    const verified = await verifyEnvelope(envelope, policy.policy, { requireFingerprint: true });
    expect(verified.ok && verified.manifest.interactions.map((i) => i.id)).toEqual(["read-the-docs", "about"]);
    expect(parseFingerprint(new Uint8Array(readFileSync(join(out, "trailer.rfp"))))).toHaveLength(48);

    // A player with nothing but a trimmed, shrunken copy: twelve of its frames.
    const info = await probe(TRIMMED);
    const frames: { timeMs: number; hash: Uint8Array }[] = [];
    for await (const f of gridFrames(TRIMMED, info, 500)) {
      if (f.timeMs >= info.durationMs) break;
      frames.push({ timeMs: f.timeMs, hash: describeFrame(lumaFrame(f.rgb, info.width, info.height, 3)).hash });
    }
    const samples = Array.from({ length: 12 }, (_, i) => frames[Math.floor(((i + 0.5) * frames.length) / 12)]!);
    w.clock.now = new Date();
    const result = await recover(samples, policy.policy, { fetch: fetcher });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.mediaId).toBe(registered.mediaId);
      expect(Math.abs(result.offsetMs - 3300)).toBeLessThanOrEqual(result.uncertaintyMs);
    }
  }, 120_000);

  it("continues from an envelope as the next revision (S10-10)", async () => {
    const again = new Session();
    await again.openVideo(TRAILER);
    await expect(again.openManifest(keyFile)).rejects.toThrow("not a manifest or an envelope");
    const opened = await again.openManifest(join(dir, "out", "trailer.rimp.jws"));
    expect(opened).toEqual({ revision: 2, interactions: 2, fromEnvelope: true });
    expect(again.state().mediaId).toBe(session.state().mediaId);
    again.update("read-the-docs", { action: { type: "open_url", url: "https://example.org/two" } });
    await again.sign(keyFile, "mcp-1");
    expect(await again.register(ORIGIN, { file: tokenFile }, fetcher)).toMatchObject({ revision: 2 });
    const latest = (await (await w.call(`/v1/manifests/${again.state().mediaId.slice(9)}`)).json()) as { latestRevision: number };
    expect(latest.latestRevision).toBe(2);
  }, 120_000);
});

describe.skipIf(!hasFfmpeg)("over the protocol", () => {
  /** A client and server joined in memory; `answer` is what the person says when asked to approve. */
  async function connect(answer: "accept" | "decline" | "none") {
    const server = createServer(new Session(), fetcher);
    const client = new Client({ name: "test", version: "0" }, { capabilities: answer === "none" ? {} : { elicitation: {} } });
    const asked: string[] = [];
    if (answer !== "none") {
      client.setRequestHandler(ElicitRequestSchema, async (request) => {
        asked.push(String(request.params.message));
        return answer === "accept" ? { action: "accept", content: { sign: true } } : { action: "decline" };
      });
    }
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };
      return { error: result.isError === true, text: result.content.map((c) => c.text ?? "").join("\n"), content: result.content };
    };
    return { client, call, asked };
  }

  it("lists its tools, marking which change things and which reach outside (S10-2, S10-9)", async () => {
    const { client } = await connect("none");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["add_interaction", "create_key", "export", "get_draft", "get_frame", "open_manifest", "open_video", "preview", "register", "remove_interaction", "set_manifest", "sign", "update_interaction"]);
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    for (const name of ["open_video", "get_frame", "get_draft", "preview"]) expect(by[name]?.readOnlyHint).toBe(true);
    for (const name of ["sign", "register"]) expect(by[name]).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(by.register?.openWorldHint).toBe(true);
    expect(client.getInstructions()).toContain("Never sign or register on your own initiative");
  });

  it("authors, asks the person, signs and registers, and no secret appears in anything returned (S10-8)", async () => {
    const { call, asked } = await connect("accept");
    const everything: string[] = [];
    const run = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await call(name, args);
      everything.push(JSON.stringify(r.content));
      return r;
    };
    expect((await run("get_frame", { timeMs: 0 })).error).toBe(true);
    const opened = await run("open_video", { path: TRAILER });
    expect(JSON.parse(opened.text).scenes).toHaveLength(3);
    const frame = await run("get_frame", { timeMs: 4000, grid: true });
    expect(frame.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(Buffer.from(frame.content[0]!.data!, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    // Input outside what a manifest allows is refused before it reaches the draft.
    expect((await run("add_interaction", { ...docs, region: { x: 0.5, y: 0.5, w: 2, h: 0.1 } })).error).toBe(true);
    expect(JSON.parse((await run("add_interaction", docs)).text)).toEqual({ id: "read-the-docs", problem: expect.stringContaining("publisher") });
    expect(JSON.parse((await run("set_manifest", { publisher: "example.org" })).text)).toEqual({ problem: null });
    expect((await run("preview", { timeMs: 5000 })).text).toContain("yellow");
    expect((await run("register", { registry: ORIGIN, tokenFile })).text).toContain("Nothing is signed");

    const signed = await run("sign", { keyFile, kid: "mcp-1" });
    expect(signed.error).toBe(false);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("opens the link https://example.org/");
    expect(signed.text).toContain("The person approved it when asked");
    expect((await run("register", { registry: ORIGIN, tokenFile })).error).toBe(false);
    expect(JSON.parse((await run("get_draft")).text)).toMatchObject({ signed: true, registeredWith: ORIGIN });
    expect((await run("export", { dir: join(dir, "protocol-out") })).error).toBe(false);
    await run("sign", { keyFile: tokenFile, kid: "mcp-1" });
    await run("open_manifest", { path: keyFile });

    const all = everything.join("\n") + asked.join("\n");
    expect(all).not.toContain(secret);
    expect(all).not.toContain(w.token);
  }, 120_000);

  it("publishes to the public registry by default, and to a self-hosted one by its address", async () => {
    const seen: string[] = [];
    const spy = ((input: RequestInfo | URL, init?: RequestInit) => (seen.push(String(input)), fetcher(new URL(new URL(String(input)).pathname, ORIGIN), init))) as typeof fetch;
    const server = createServer(new Session(), spy);
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] });
    await call("open_video", { path: TRAILER });
    await call("set_manifest", { publisher: "example.org" });
    await call("add_interaction", docs);
    await call("sign", { keyFile, kid: "mcp-1" });
    expect((await call("register", { tokenFile })).isError).toBeFalsy();
    expect(seen.at(-1)).toBe(`${PUBLIC_REGISTRY}/v1/media`);
    // The same revision again, to a registry of the publisher's own.
    await call("update_interaction", { id: "read-the-docs", label: "Docs" });
    await call("set_manifest", { revision: 2 });
    await call("sign", { keyFile, kid: "mcp-1" });
    expect((await call("register", { registry: "https://registry.my-own.example/", tokenFile })).isError).toBeFalsy();
    expect(seen.at(-1)).toBe("https://registry.my-own.example/v1/media");
    expect(JSON.parse((await call("get_draft")).content[0]!.text!).registeredWith).toBe("https://registry.my-own.example");
  }, 120_000);

  it("makes a key that signs, tells only its public half, and never overwrites", async () => {
    const { call } = await connect("none");
    const path = join(dir, "made.jwk");
    const made = await call("create_key", { path });
    expect(made.error).toBe(false);
    const jwk = JSON.parse(readFileSync(path, "utf8")) as { d: string; x: string };
    expect(made.text).toContain(jwk.x);
    expect(made.text).not.toContain(jwk.d);
    expect(statSync(path).mode & 0o077).toBe(0);
    const again = await call("create_key", { path });
    expect(again.error).toBe(true);
    expect(again.text).toContain("never overwritten");
    expect((JSON.parse(readFileSync(path, "utf8")) as { d: string }).d).toBe(jwk.d);
    await call("open_video", { path: TRAILER });
    await call("set_manifest", { publisher: "example.org" });
    await call("add_interaction", docs);
    const signed = await call("sign", { keyFile: path, kid: "new-1" });
    expect(signed.error).toBe(false);
    expect(signed.text).toContain(`Public key: ${jwk.x}`);
    expect(signed.text).not.toContain(jwk.d);
  }, 120_000);

  it("signs nothing when the person declines", async () => {
    const { call, asked } = await connect("decline");
    await call("open_video", { path: TRAILER });
    await call("set_manifest", { publisher: "example.org" });
    await call("add_interaction", docs);
    const signed = await call("sign", { keyFile, kid: "mcp-1" });
    expect(asked).toHaveLength(1);
    expect(signed.error).toBe(true);
    expect(signed.text).toContain("declined");
    expect(JSON.parse((await call("get_draft")).text).signed).toBe(false);
  }, 120_000);

  it("says so when the host gives it no way to ask the person", async () => {
    const { call } = await connect("none");
    await call("open_video", { path: TRAILER });
    await call("set_manifest", { publisher: "example.org" });
    await call("add_interaction", docs);
    const signed = await call("sign", { keyFile, kid: "mcp-1" });
    expect(signed.error).toBe(false);
    expect(signed.text).toContain("The person was not asked by this server");
  }, 120_000);
});

it("FFmpeg was available for these tests", () => {
  // Not a failure where it is missing, but it should never pass unnoticed.
  if (!hasFfmpeg) console.warn("FFmpeg not found: the MCP server's video tests were skipped.");
  expect(existsSync(TRAILER)).toBe(true);
});
