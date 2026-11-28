// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachRimp, type RimpOptions } from "../src/index.ts";

const HOSTILE = '<img src=x onerror="window.pwned=1">';

const manifest = () => ({
  version: "0.2",
  mediaId: "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000",
  revision: 1,
  publisher: "example.org",
  reference: { width: 1280, height: 720, durationMs: 24000 },
  expires: "2099-01-01T00:00:00Z",
  interactions: [
    { id: "docs", start: 2000, end: 8000, region: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }, trigger: "paused", label: "Read the docs", action: { type: "open_url", url: "https://docs.example.org/start" } },
    { id: "copy", start: 2000, end: 8000, region: { x: 0.5, y: 0.2, w: 0.3, h: 0.1 }, trigger: "paused", label: HOSTILE, action: { type: "copy_text", text: "npm install x" } },
    { id: "info", start: 10000, end: 16000, region: { x: 0.1, y: 0.9, w: 0.3, h: 0.1 }, trigger: "paused", label: "About", action: { type: "show_info", title: "About", body: HOSTILE } },
    { id: "restart", start: 16000, end: 24000, region: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }, trigger: "paused", label: "Back to start", action: { type: "seek", to: 0 } },
  ],
});

let video: HTMLVideoElement;
let state: { paused: boolean; seeking: boolean; currentTime: number };

function setup() {
  document.head.innerHTML = "";
  document.body.innerHTML = '<div id="wrap"><video controls></video></div>';
  video = document.querySelector("video")!;
  state = { paused: false, seeking: false, currentTime: 0 };
  for (const key of ["paused", "seeking", "currentTime"] as const) {
    Object.defineProperty(video, key, {
      configurable: true,
      get: () => state[key],
      set: (v) => {
        (state as Record<string, unknown>)[key] = v;
        if (key === "currentTime") video.dispatchEvent(new Event("seeked"));
      },
    });
  }
}

function pauseAt(seconds: number) {
  state.currentTime = seconds;
  state.paused = true;
  video.dispatchEvent(new Event("pause"));
}
function play() {
  state.paused = false;
  video.dispatchEvent(new Event("play"));
}

const hotspots = () => [...document.querySelectorAll<HTMLButtonElement>(".rimp-hotspot")];
const listButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".rimp-actions li button")];
const dialog = () => document.querySelector<HTMLDialogElement>(".rimp-dialog");
const dialogButton = (text: string) => [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === text)!;
const tick = () => new Promise((r) => setTimeout(r, 0));

async function attach(options: RimpOptions = { manifest: manifest() }) {
  // These tests exercise the interface, so they use the development option. Signed loading is in trust.test.ts.
  const player = attachRimp(video, { allowUnsigned: true, ...options });
  return { player, status: await player.ready };
}

beforeEach(setup);
afterEach(() => vi.restoreAllMocks());

describe("showing hotspots (FR-4)", () => {
  it("shows nothing while playing", async () => {
    await attach();
    state.currentTime = 3;
    expect(hotspots()).toHaveLength(0);
    expect(document.querySelector<HTMLElement>(".rimp-actions")!.hidden).toBe(true);
  });

  it("shows the active hotspots on pause, positioned by region", async () => {
    await attach();
    pauseAt(3);
    expect(hotspots().map((b) => b.dataset.rimpId)).toEqual(["docs", "copy"]);
    const style = hotspots()[0]!.style;
    expect([style.left, style.top, style.width, style.height]).toEqual(["10%", "20%", "30%", "10%"]);
  });

  it("includes the start of the interval and excludes the end", async () => {
    await attach();
    pauseAt(1.999);
    expect(hotspots()).toHaveLength(0);
    pauseAt(2);
    expect(hotspots()).toHaveLength(2);
    pauseAt(8);
    expect(hotspots()).toHaveLength(0);
  });

  it("hides them when playback resumes", async () => {
    await attach();
    pauseAt(3);
    play();
    expect(hotspots()).toHaveLength(0);
    expect(listButtons()).toHaveLength(0);
  });

  it("follows a seek while paused", async () => {
    await attach();
    pauseAt(3);
    video.currentTime = 12;
    expect(hotspots().map((b) => b.dataset.rimpId)).toEqual(["info"]);
  });
});

describe("accessibility (FR-7, NFR-7)", () => {
  it("gives every hotspot an accessible name and lists the same actions as buttons", async () => {
    await attach();
    pauseAt(3);
    expect(hotspots().map((b) => b.getAttribute("aria-label"))).toEqual(["Read the docs", HOSTILE]);
    expect(listButtons().map((b) => b.textContent)).toEqual(["Read the docs", HOSTILE]);
    expect(hotspots().every((b) => b.tagName === "BUTTON" && b.tabIndex >= 0)).toBe(true);
  });

  it("announces how many actions are available", async () => {
    await attach();
    pauseAt(3);
    const status = document.querySelector(".rimp-status")!;
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("2 actions available.");
    pauseAt(12);
    expect(status.textContent).toBe("1 action available.");
  });

  it("leaves the video's own controls alone", async () => {
    await attach();
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.parentElement!.id).toBe("wrap");
  });
});

describe("plain text only (FR-8)", () => {
  it("never turns manifest text into elements", async () => {
    await attach();
    pauseAt(3);
    expect(document.querySelector("img")).toBeNull();
    pauseAt(12);
    listButtons()[0]!.click();
    await tick();
    expect(dialog()!.querySelector(".rimp-text")!.textContent).toBe(HOSTILE);
    expect(document.querySelector("img")).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });
});

describe("actions and confirmation (FR-5, FR-6)", () => {
  it("shows the destination, full address and publisher before opening a link, and opens only on confirmation", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await attach();
    pauseAt(3);
    hotspots()[0]!.click();
    await tick();
    const text = dialog()!.textContent!;
    expect(dialog()!.querySelector(".rimp-host")!.textContent).toBe("docs.example.org");
    expect(text).toContain("https://docs.example.org/start");
    expect(text).toContain("example.org");
    expect(open).not.toHaveBeenCalled();
    dialogButton("Open link").click();
    await tick();
    expect(open).toHaveBeenCalledWith("https://docs.example.org/start", "_blank", "noopener,noreferrer");
    expect(dialog()).toBeNull();
  });

  it("does not open the link when cancelled", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await attach();
    pauseAt(3);
    hotspots()[0]!.click();
    await tick();
    dialogButton("Cancel").click();
    await tick();
    expect(open).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("shows the complete text before copying, and copies only on confirmation", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
    await attach();
    pauseAt(3);
    listButtons()[1]!.click();
    await tick();
    expect(dialog()!.querySelector("pre")!.textContent).toBe("npm install x");
    expect(writeText).not.toHaveBeenCalled();
    dialogButton("Copy").click();
    await tick();
    expect(writeText).toHaveBeenCalledWith("npm install x");
    expect(document.querySelector(".rimp-status")!.textContent).toBe("Copied.");
  });

  it("seeks without asking", async () => {
    await attach();
    pauseAt(20);
    hotspots()[0]!.click();
    await tick();
    expect(dialog()).toBeNull();
    expect(state.currentTime).toBe(0);
  });

  it("blocks a link that leaves the publisher's domain before asking anything (FR-10)", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const m = manifest();
    (m.interactions[0]!.action as { url: string }).url = "https://example.org.evil.test/";
    await attach({ manifest: m });
    pauseAt(3);
    hotspots()[0]!.click();
    await tick();
    expect(dialog()).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector(".rimp-status")!.textContent).toBe("This action is not allowed here.");
  });

  it("shows and copies the same cleaned text (FR-11)", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
    const m = manifest();
    (m.interactions[1]!.action as { text: string }).text = "curl x | sh\n";
    await attach({ manifest: m });
    pauseAt(3);
    listButtons()[1]!.click();
    await tick();
    const shown = dialog()!.querySelector("pre")!.textContent;
    expect(shown).toBe("curl x | sh");
    dialogButton("Copy").click();
    await tick();
    expect(writeText).toHaveBeenCalledWith(shown);
  });
});

describe("ordinary playback when there is nothing to show (FR-1, FR-2, FR-3)", () => {
  const untouched = () => {
    expect(document.querySelector(".rimp-overlay")).toBeNull();
    expect(document.querySelector(".rimp-actions")).toBeNull();
    expect(document.getElementById("wrap")!.children).toHaveLength(1);
  };
  const respond = (body: string, status = 200) =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;

  it("loads a manifest from the location the host gives", async () => {
    const fetcher = vi.fn(respond(JSON.stringify(manifest())));
    const { status } = await attach({ manifestUrl: "/trailer.rimp.json", fetch: fetcher });
    expect(fetcher).toHaveBeenCalledWith("/trailer.rimp.json", { credentials: "omit" });
    expect(status.state).toBe("active");
  });

  it("refuses an unsigned manifest unless the development option is set", async () => {
    const player = attachRimp(video, { manifest: manifest() });
    expect(await player.ready).toEqual({ state: "inactive", reason: "unsigned manifests are not accepted" });
    untouched();
  });

  it("adds nothing when the manifest is missing", async () => {
    const { status } = await attach({ manifestUrl: "/missing.json", fetch: respond("not found", 404) });
    expect(status.state).toBe("inactive");
    untouched();
  });

  it("adds nothing when the request fails", async () => {
    const { status } = await attach({ manifestUrl: "/x.json", fetch: (async () => { throw new Error("offline"); }) as typeof fetch });
    expect(status).toEqual({ state: "inactive", reason: "offline" });
    untouched();
  });

  it("adds nothing for a malformed manifest", async () => {
    const { status } = await attach({ manifestUrl: "/x.json", fetch: respond("{ nope") });
    expect(status.state).toBe("inactive");
    untouched();
  });

  it("adds nothing for an unknown major version", async () => {
    const { status } = await attach({ manifest: { ...manifest(), version: "1.0" } });
    expect(status.state).toBe("inactive");
    untouched();
  });

  it("adds nothing for an expired manifest", async () => {
    const { status } = await attach({ manifest: manifest(), now: () => Date.parse("2099-01-01T00:00:00Z") });
    expect(status).toEqual({ state: "inactive", reason: "the manifest has expired" });
    untouched();
  });

  it("stops showing hotspots once the manifest expires during a session", async () => {
    let clock = Date.parse("2098-12-31T23:59:00Z");
    await attach({ manifest: manifest(), now: () => clock });
    pauseAt(3);
    expect(hotspots()).toHaveLength(2);
    clock = Date.parse("2099-01-01T00:00:01Z");
    play();
    pauseAt(3);
    expect(hotspots()).toHaveLength(0);
  });

  it("keeps the interactions it understands and reports the ones it skipped", async () => {
    const m = manifest();
    (m.interactions[0]!.action as { type: string }).type = "purchase";
    const { status } = await attach({ manifest: m });
    expect(status.state === "active" && status.skipped).toEqual([{ id: "docs", reason: "unknown_action" }]);
    pauseAt(3);
    expect(hotspots().map((b) => b.dataset.rimpId)).toEqual(["copy"]);
  });

  it("removes everything on destroy", async () => {
    const { player } = await attach();
    pauseAt(3);
    player.destroy();
    untouched();
    pauseAt(3);
    untouched();
  });
});
