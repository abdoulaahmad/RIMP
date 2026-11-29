import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// Recovery of real phone recordings in a real browser (S5-6). The recordings
// and the demo signing key are not in Git, so this runs only where they exist.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const REGISTRY = "http://localhost:8797";
const TOKEN = "rimp_local_development_token_only_0000";
const here = (p: string) => `${root}${p}`;
const available = existsSync(here("keys/demo-private.jwk")) && existsSync(here("spike/clips/originals")) && existsSync(here("spike/out/platform-results.json"));
const publicKey = (JSON.parse(readFileSync(here("apps/demo/src/trust-policy.json"), "utf8")) as { publishers: Record<string, { keys: { publicKey: string }[] }> }).publishers["example.org"]!.keys[0]!.publicKey;

// Time of the first original frame at or after each trim point, written by the benchmark (tools/benchmark).
const firstFrame: Record<string, number> = existsSync(here("spike/out/trim-starts.json")) ? (JSON.parse(readFileSync(here("spike/out/trim-starts.json"), "utf8")) as Record<string, number>) : {};

interface Status {
  state: string;
  reason?: string;
  manifest?: { mediaId: string };
  recovered?: {
    offsetMs: number;
    uncertaintyMs: number;
    support: number;
    samples: number;
    look: string;
    method: string;
    timing: { sampleMs: number; totalMs: number };
    secondLookReads?: number;
    refined?: { changes: number; reads: number; fromOffsetMs: number; fromUncertaintyMs: number; ms: number };
  };
}

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.skip(!available, "the spike recordings or the demo key are not on this machine");

// One recording with little motion and one that scrolls throughout.
const CLIPS = ["pdfutil", "quran__scroll"];
const registered = new Map<string, string>();

test.beforeAll(() => {
  for (const clip of CLIPS) {
    const out = execFileSync("node", ["tools/register-clip.mjs", `spike/clips/originals/${clip}.mp4`, REGISTRY], {
      cwd: root,
      env: { ...process.env, RIMP_TOKEN: TOKEN, NODE_NO_WARNINGS: "1" },
      encoding: "utf8",
    });
    registered.set(clip, (JSON.parse(out.trim().split("\n").at(-1)!) as { mediaId: string }).mediaId);
  }
});

const pairs = available ? (JSON.parse(readFileSync(here("spike/out/platform-results.json"), "utf8")) as { file: string; platform: string; by_duration: string }[]) : [];
const copiesOf = (clip: string): [string, string, number][] => {
  const out: [string, string, number][] = [];
  const whatsapp = pairs.find((p) => p.by_duration === clip);
  if (whatsapp) out.push(["WhatsApp copy", `spike/clips/platform/${whatsapp.platform}/${whatsapp.file}`, 0]);
  if (existsSync(here("spike/out/variants")) && readdirSync(here("spike/out/variants")).includes(`${clip}@trim3.3.mp4`)) out.push(["trimmed 3.3 s", `spike/out/variants/${clip}@trim3.3.mp4`, 3300]);
  return out;
};

for (const clip of CLIPS) {
  for (const [name, path, trueOffset] of copiesOf(clip)) {
    test(`${clip}, ${name}: recovered in the browser, or refused, never wrong`, async ({ page, browserName }) => {
      await page.goto("/e2e/harness.html");
      await page.locator("body[data-ready]").waitFor();
      // The development server can serve any file in the repository by its full path.
      const src = `/@fs${encodeURI(here(path))}`;
      type Harness = { recoverInto(s: string, r: string, k: string, c?: string, m?: string, d?: number): Promise<{ status: Status; refined: Status }> };
      // For comparison: the same recovery with a single decoder, as in sprint 5.
      const single = await page.evaluate(([s, r, k]) => (window as unknown as Harness).recoverInto(s, r, k, undefined, "seek", 1), [src, REGISTRY, publicKey] as const);
      await page.goto("/e2e/harness.html");
      await page.locator("body[data-ready]").waitFor();
      const { status, refined } = await page.evaluate(([s, r, k]) => (window as unknown as Harness).recoverInto(s, r, k), [src, REGISTRY, publicKey] as const);
      const fine = refined.recovered?.refined;
      const before = single.status.recovered ? `${Math.round(single.status.recovered.timing.totalMs)} ms` : "refused";
      const r = status.recovered;
      console.log(
        `[measure] ${browserName} ${clip}, ${name}: ` +
          (status.state === "active" && r
            ? `recovered by ${r.method} on the ${r.look} look, offset ${r.offsetMs} ms (true ${trueOffset}), ±${r.uncertaintyMs} ms, ${r.support}/${r.samples} frames; reading frames ${Math.round(r.timing.sampleMs)} ms, total ${Math.round(r.timing.totalMs)} ms (one decoder: ${before})` +
              (r.secondLookReads === undefined ? "" : `; second look read ${r.secondLookReads} frames`) +
              (fine ? `; then narrowed to offset ${refined.recovered!.offsetMs} ms ±${refined.recovered!.uncertaintyMs} ms from ${fine.changes} scene changes, ${fine.reads} frames, ${Math.round(fine.ms)} ms more` : "; not narrowed")
            : `refused: ${status.reason}`),
      );
      if (status.state === "active") {
        // Whatever is accepted must be the right video at the right place.
        expect(status.manifest!.mediaId).toBe(registered.get(clip));
        // Browsers disagree about a trimmed copy's timeline. These recordings have gaps
        // between frames, so the copy's first frame can come some way after the trim
        // point: Chrome and WebKit keep that delay, Firefox shows the first frame at
        // time zero. Either reading is a true offset in the browser that holds it.
        const truths = [trueOffset, firstFrame[`${clip}@${trueOffset}`] ?? trueOffset];
        const within = (offsetMs: number, uncertaintyMs: number) => truths.some((t) => Math.abs(offsetMs - t) <= uncertaintyMs);
        expect(within(r!.offsetMs, r!.uncertaintyMs)).toBe(true);
        // Narrowing must stay honest: the true offset lies within what it states.
        expect(within(refined.recovered!.offsetMs, refined.recovered!.uncertaintyMs)).toBe(true);
        expect(refined.recovered!.uncertaintyMs).toBeLessThanOrEqual(r!.uncertaintyMs);
      }
    });
  }
}
