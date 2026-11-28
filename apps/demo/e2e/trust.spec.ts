import { expect, test, type Page } from "@playwright/test";
import type { Scenario } from "./harness.ts";

/** A throwaway Ed25519 key pair, made in Node and handed to the page. */
async function makeKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { signer: jwk, pinned: jwk.x! };
}

async function run(page: Page, scenario: Scenario) {
  await page.goto("/e2e/harness.html");
  await page.locator("body[data-ready]").waitFor();
  return page.evaluate((s) => (window as unknown as { run(s: Scenario): Promise<{ state: string; reason?: string }> }).run(s), scenario);
}

const hotspots = (page: Page) => page.locator(".rimp-hotspot");
const added = (page: Page) => page.locator("#wrap > *");

test("the browser verifies Ed25519 and activates a manifest signed by the pinned key (FR-9)", async ({ page }) => {
  const key = await makeKey();
  expect((await run(page, key)).state).toBe("active");
  await expect(hotspots(page)).toHaveCount(1); // the video starts paused at 0 s
});

test("a payload changed after signing activates nothing (FR-9)", async ({ page }) => {
  const key = await makeKey();
  expect(await run(page, { ...key, tamper: true })).toEqual({ state: "inactive", reason: "the signature does not verify" });
  await expect(added(page)).toHaveCount(1);
});

test("a signature from a key that is not pinned activates nothing (FR-9)", async ({ page }) => {
  const [pinned, stranger] = [await makeKey(), await makeKey()];
  const status = await run(page, { signer: stranger.signer, pinned: pinned.pinned });
  expect(status).toEqual({ state: "inactive", reason: "the signature does not verify" });
  await expect(added(page)).toHaveCount(1);
});

test("a publisher outside the trust policy is never activated (FR-9)", async ({ page }) => {
  const key = await makeKey();
  const status = await run(page, { ...key, publisher: "other.test" });
  expect(status).toEqual({ state: "inactive", reason: "the publisher is not in the trust policy" });
});

test("with no trust policy nothing is activated (FR-14)", async ({ page }) => {
  const key = await makeKey();
  expect(await run(page, { signer: key.signer, pinned: null })).toEqual({ state: "inactive", reason: "no trust policy was supplied" });
  await expect(added(page)).toHaveCount(1);
});

test("a lower revision is refused after a higher one, across page loads (FR-12)", async ({ page }) => {
  const key = await makeKey();
  expect((await run(page, { ...key, revision: 2 })).state).toBe("active");
  // run() navigates again, so this is a fresh page with only IndexedDB carried over.
  expect(await run(page, { ...key, revision: 1 })).toEqual({
    state: "inactive",
    reason: "a newer revision of this manifest has already been accepted",
  });
  await expect(added(page)).toHaveCount(1);
  expect((await run(page, { ...key, revision: 2 })).state).toBe("active");
});

test("a higher revision with no interactions withdraws the earlier ones (FR-12)", async ({ page }) => {
  const key = await makeKey();
  expect((await run(page, { ...key, revision: 1 })).state).toBe("active");
  expect((await run(page, { ...key, revision: 2, interactions: false })).state).toBe("active");
  await expect(hotspots(page)).toHaveCount(0);
  expect((await run(page, { ...key, revision: 1 })).state).toBe("inactive");
});
