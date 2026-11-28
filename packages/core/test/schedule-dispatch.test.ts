import { describe, expect, it, vi } from "vitest";
import type { Action, Manifest } from "@rimp/spec";
import { activeInteractions, dispatchAction, isExpired, type ActionHandlers } from "../src/index.ts";

const manifest = (action: Action = { type: "seek", to: 0 }): Manifest => ({
  version: "0.2",
  mediaId: "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000",
  revision: 1,
  publisher: "example.org",
  reference: { width: 1920, height: 1080, durationMs: 28000 },
  expires: "2027-11-28T00:00:00Z",
  interactions: [
    { id: "a", start: 1000, end: 2000, region: { x: 0, y: 0, w: 0.5, h: 0.5 }, trigger: "paused", label: "A", action },
    { id: "b", start: 1500, end: 3000, region: { x: 0.5, y: 0, w: 0.5, h: 0.5 }, trigger: "paused", label: "B", action },
  ],
});

describe("activeInteractions (FR-4)", () => {
  const ids = (t: number) => activeInteractions(manifest(), t).map((i) => i.id);
  it("includes the start and excludes the end", () => {
    expect(ids(999)).toEqual([]);
    expect(ids(1000)).toEqual(["a"]);
    expect(ids(1999)).toEqual(["a", "b"]);
    expect(ids(2000)).toEqual(["b"]);
    expect(ids(3000)).toEqual([]);
  });
  it("returns nothing for a time that is not a number", () => expect(ids(NaN)).toEqual([]));
});

describe("isExpired", () => {
  const at = Date.parse("2027-11-28T00:00:00Z");
  it("is false before the expiry and true from it onward", () => {
    expect(isExpired(manifest(), at - 1)).toBe(false);
    expect(isExpired(manifest(), at)).toBe(true);
  });
});

describe("dispatchAction (FR-5, FR-6)", () => {
  const handlers = (confirm: boolean) =>
    ({
      confirm: vi.fn(async () => confirm),
      openUrl: vi.fn(),
      copyText: vi.fn(),
      showInfo: vi.fn(),
      seek: vi.fn(),
    }) satisfies ActionHandlers;
  const go = (action: Action, h: ActionHandlers, policy?: Parameters<typeof dispatchAction>[3]) => {
    const m = manifest(action);
    return dispatchAction(m, m.interactions[0]!, h, policy);
  };

  it("opens a link only after confirmation, showing the host and publisher", async () => {
    const h = handlers(true);
    expect(await go({ type: "open_url", url: "https://docs.example.org/a?b=c" }, h)).toEqual({ outcome: "done" });
    expect(h.confirm).toHaveBeenCalledWith({
      kind: "open_url", url: "https://docs.example.org/a?b=c", host: "docs.example.org", publisher: "example.org",
    });
    expect(h.openUrl).toHaveBeenCalledWith("https://docs.example.org/a?b=c");
  });

  it("does not open a link when the viewer declines", async () => {
    const h = handlers(false);
    expect(await go({ type: "open_url", url: "https://example.org/" }, h)).toEqual({ outcome: "cancelled" });
    expect(h.openUrl).not.toHaveBeenCalled();
  });

  it("copies only after confirmation, showing the complete text", async () => {
    const yes = handlers(true);
    await go({ type: "copy_text", text: "npm i x\n" }, yes);
    expect(yes.confirm).toHaveBeenCalledWith({ kind: "copy_text", text: "npm i x\n", publisher: "example.org" });
    expect(yes.copyText).toHaveBeenCalledWith("npm i x\n");
    const no = handlers(false);
    await go({ type: "copy_text", text: "npm i x\n" }, no);
    expect(no.copyText).not.toHaveBeenCalled();
  });

  it("shows information and seeks without confirmation", async () => {
    const h = handlers(false);
    await go({ type: "show_info", title: "T", body: "B" }, h);
    await go({ type: "seek", to: 5000 }, h);
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.showInfo).toHaveBeenCalledWith("T", "B", "example.org");
    expect(h.seek).toHaveBeenCalledWith(5000);
  });

  it("runs nothing, not even the confirmation, when the policy blocks the action", async () => {
    const h = handlers(true);
    const result = await go({ type: "open_url", url: "https://example.org/" }, h, () => ({ allowed: false, reason: "off-domain" }));
    expect(result).toEqual({ outcome: "blocked", reason: "off-domain" });
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.openUrl).not.toHaveBeenCalled();
  });
});
