import { expect, test, type Page } from "@playwright/test";

const hotspots = (page: Page) => page.locator(".rimp-hotspot");

/**
 * The key that moves focus to the next control. Safari skips buttons on a
 * plain Tab unless the user has turned on "Press Tab to highlight each item";
 * Option+Tab always reaches them.
 */
const tabKey = (browserName: string) => (browserName === "webkit" ? "Alt+Tab" : "Tab");
const dialog = (page: Page) => page.locator("dialog.rimp-dialog");

async function open(page: Page) {
  await page.goto("/");
  await expect(page.locator("#status")).toHaveAttribute("data-state", "active");
  await page.waitForFunction(() => document.querySelector("video")!.readyState >= 1);
}

/** Move the paused video to a time, in seconds, and wait for the seek to finish. */
async function pausedAt(page: Page, seconds: number) {
  await page.evaluate(async (t) => {
    const v = document.querySelector("video")!;
    v.pause();
    await new Promise<void>((done) => {
      v.addEventListener("seeked", () => done(), { once: true });
      v.currentTime = t;
    });
  }, seconds);
}

test("the trailer plays as an ordinary video (FR-1)", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const v = document.querySelector("video")!;
    v.muted = true;
    return v.play();
  });
  await page.waitForFunction(() => document.querySelector("video")!.currentTime > 0.5);
  await expect(hotspots(page)).toHaveCount(0);
  await expect(page.locator("video")).toHaveAttribute("controls", "");
});

test("hotspots appear on pause over the drawn buttons, and go on play (FR-2, FR-4)", async ({ page }) => {
  await open(page);
  await pausedAt(page, 4);
  await expect(hotspots(page)).toHaveCount(1);

  // The hotspot must sit where the manifest says: region 0.36, 0.60, 0.28, 0.12 of the picture.
  const video = (await page.locator("video").boundingBox())!;
  const spot = (await hotspots(page).boundingBox())!;
  expect(Math.abs(spot.x - (video.x + 0.36 * video.width))).toBeLessThan(1.5);
  expect(Math.abs(spot.y - (video.y + 0.6 * video.height))).toBeLessThan(1.5);
  expect(Math.abs(spot.width - 0.28 * video.width)).toBeLessThan(1.5);
  expect(Math.abs(spot.height - 0.12 * video.height)).toBeLessThan(1.5);

  await pausedAt(page, 20);
  await expect(hotspots(page)).toHaveCount(2);

  await page.evaluate(() => {
    const v = document.querySelector("video")!;
    v.muted = true;
    return v.play();
  });
  await expect(hotspots(page)).toHaveCount(0);
});

test("hotspots stay on the picture when the page is resized (FR-4)", async ({ page }) => {
  await open(page);
  await pausedAt(page, 4);
  await page.setViewportSize({ width: 520, height: 800 });
  await expect(async () => {
    const video = (await page.locator("video").boundingBox())!;
    const spot = (await hotspots(page).boundingBox())!;
    expect(Math.abs(spot.x - (video.x + 0.36 * video.width))).toBeLessThan(1.5);
    expect(Math.abs(spot.width - 0.28 * video.width)).toBeLessThan(1.5);
  }).toPass();
});

test("a link shows its destination and opens only when confirmed (FR-5, FR-6)", async ({ page, context }) => {
  await context.route("https://example.org/**", (route) => route.fulfill({ body: "<title>stub</title>", contentType: "text/html" }));
  await open(page);
  await pausedAt(page, 4);

  await hotspots(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator(".rimp-host")).toHaveText("example.org");
  await expect(dialog(page)).toContainText("https://example.org/");
  await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);

  await hotspots(page).click();
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    dialog(page).getByRole("button", { name: "Open link" }).click(),
  ]);
  expect(popup.url()).toBe("https://example.org/");
});

test("text is shown in full and copied only when confirmed (FR-5, FR-6)", async ({ page, context, browserName }) => {
  // Chrome lets a test read the real clipboard. Firefox and WebKit do not, so
  // there the page's clipboard is replaced with one that records what was written.
  const real = browserName === "chromium";
  if (real) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  else {
    await page.addInitScript(() => {
      let held = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (t: string) => void (held = t), readText: async () => held },
      });
    });
  }
  await open(page);
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await pausedAt(page, 10);

  await hotspots(page).click();
  await expect(dialog(page).locator("pre")).toHaveText("npm install @rimp/web");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("before");

  await hotspots(page).click();
  await dialog(page).getByRole("button", { name: "Copy" }).click();
  await expect(page.locator(".rimp-status")).toHaveText("Copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("npm install @rimp/web");
});

test("information is shown, and seek jumps without asking (FR-5)", async ({ page }) => {
  await open(page);
  await pausedAt(page, 20);

  await page.locator('.rimp-hotspot[data-rimp-id="about"]').click();
  await expect(dialog(page)).toContainText("This trailer is an ordinary MP4 file.");
  await dialog(page).getByRole("button", { name: "Close" }).click();

  await page.locator('.rimp-hotspot[data-rimp-id="watch-again"]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.querySelector("video")!.currentTime)).toBe(0);
  // At 0 s no interaction is active (the first starts at 1 s).
  await expect(hotspots(page)).toHaveCount(0);
});

test("every action can be reached and run with the keyboard alone (FR-7, NFR-7)", async ({ page, browserName }) => {
  await open(page);
  await pausedAt(page, 20);

  const names = await page.locator(".rimp-actions li button").allTextContents();
  expect(names).toEqual(["About this demo", "Watch again"]);
  await expect(page.locator(".rimp-status")).toHaveText("2 actions available.");

  await page.locator("video").focus();
  const reached: string[] = [];
  for (let i = 0; i < 8 && reached.length < 4; i++) {
    await page.keyboard.press(tabKey(browserName));
    const info = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return a?.dataset.rimpId ? `${a.className || "list"}:${a.dataset.rimpId}` : null;
    });
    if (info) reached.push(info);
  }
  expect(reached).toEqual(["rimp-hotspot:about", "rimp-hotspot:watch-again", "list:about", "list:watch-again"]);

  // Focus is now on "Watch again" in the list. Go back one and press Enter.
  await page.keyboard.press(`Shift+${tabKey(browserName)}`);
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("This trailer is an ordinary MP4 file.");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  // Focus returns to the button that opened the dialog.
  await expect(page.locator('.rimp-actions button[data-rimp-id="about"]')).toBeFocused();
});

test("a focused hotspot has a visible outline (NFR-7)", async ({ page, browserName }) => {
  await open(page);
  await pausedAt(page, 4);
  await page.locator("video").focus();
  // The video's own controls take the first few Tab stops.
  await expect(async () => {
    await page.keyboard.press(tabKey(browserName));
    await expect(hotspots(page)).toBeFocused({ timeout: 200 });
  }).toPass({ timeout: 5000 });
  const outline = await hotspots(page).evaluate((el) => getComputedStyle(el).outlineWidth);
  expect(parseFloat(outline)).toBeGreaterThanOrEqual(3);
});

test("with no manifest the video is untouched (FR-1)", async ({ page }) => {
  await page.route("**/trailer.rimp.jws", (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto("/");
  await expect(page.locator("#status")).toHaveAttribute("data-state", "inactive");
  await expect(page.locator(".rimp-overlay")).toHaveCount(0);
  await page.evaluate(() => {
    const v = document.querySelector("video")!;
    v.muted = true;
    return v.play();
  });
  await page.waitForFunction(() => document.querySelector("video")!.currentTime > 0.3);
});
