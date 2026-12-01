// Platform checks on the production shell, run on Chromium and on the opt-in `webkit-iphone` project
// (playwright-ct.config.ts). Playwright's WebKit on Linux is not Safari and reports 0 for every safe-area inset,
// so the paid-inset arm is proved on Chromium with an inset override and WebKit records what it reports.

import { PRIMARY_NAV_NAME } from "../../../packages/client/src/lib/rail-names.ts";
import { nonEmpty } from "../iso/non-empty.ts";
import { channelName } from "../node/appearance-channel-name.ts";
import { createCorpusHarness } from "../node/corpus.ts";
import { test as corpusTest, expect } from "../node/ct-corpus.ts";
import { createShellMountReads } from "../node/ct-shell-reads.ts";
import { routeTrpc } from "../node/route-trpc.ts";
import type { ShellAmbientStory } from "./ct-shell-reads-stories.tsx";
import { setRootFontScale } from "./root-property.ts";

const STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const PHONE_PORTRAIT = { width: 390, height: 844 } as const;
const PHONE_LANDSCAPE = { width: 844, height: 390 } as const;
const DESKTOP = { width: 1440, height: 900 } as const;
// A landscape phone with its on-screen keyboard open: the layout viewport shrinks under resizes-content.
const PHONE_LANDSCAPE_KEYBOARD = { width: 844, height: 190 } as const;
// The MDN text-scale note asks a page to survive 200% to 300%; 200% is the floor claim here.
const TEXT_SCALE_200 = 2;
// The registered property the appearance writer sets for the font-scale setting, read from the manifest.
const FONT_SCALE_PROPERTY = channelName("fontScale");
const NOTCH_INSET = 47;
const HOME_INDICATOR_INSET = 34;
const CLEAN_MEDIA = { media: "screen", reducedMotion: "no-preference", colorScheme: "no-preference", forcedColors: "none", contrast: "no-preference" } as const;

const test = corpusTest.extend<{ readonly shellReads: undefined }>({
  shellReads: [
    async ({ corpus, corpusViewer, page }, use) => {
      await using root = await createCorpusHarness();
      const caller = await root.internalCallerFor(corpusViewer.userId);
      await routeTrpc(page, createShellMountReads(corpus, corpusViewer.userId, caller));
      await use(undefined);
    },
    { auto: true },
  ],
});

test.afterEach(async ({ page }) => {
  // The page is reused across tests in a worker, and emulation survives it: state the whole media state, never one feature.
  await page.emulateMedia(CLEAN_MEDIA);
});

for (const viewport of [PHONE_PORTRAIT, PHONE_LANDSCAPE]) {
  const label = `${String(viewport.width)}x${String(viewport.height)}`;

  test(`env(safe-area-inset-*) parses to lengths at ${label}`, async ({ mount, page }, testInfo) => {
    await page.setViewportSize(viewport);
    await mount<typeof ShellAmbientStory>(STORY, {});
    const reported = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
      document.body.append(probe);
      const probed = getComputedStyle(probe);
      const insets = { top: probed.paddingTop, right: probed.paddingRight, bottom: probed.paddingBottom, left: probed.paddingLeft };
      probe.remove();
      return insets;
    });
    testInfo.annotations.push({ type: "safe-area", description: JSON.stringify(reported) });
    expect(nonEmpty(Object.values(reported)).every((side) => /^\d+(\.\d+)?px$/u.test(side))).toBe(true);
  });

  test(`the grid fills the dynamic viewport and the document neither scrolls nor chains at ${label}`, async ({ mount, page }) => {
    await page.setViewportSize(viewport);
    await mount<typeof ShellAmbientStory>(STORY, {});
    await expect(page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true })).toBeVisible();
    const frame = await page.locator(".shell-grid").evaluate((grid) => ({
      grid: grid.getBoundingClientRect().height,
      viewport: innerHeight,
      overscroll: getComputedStyle(document.documentElement).overscrollBehaviorY,
      overflow: getComputedStyle(document.documentElement).overflowY,
    }));
    expect(frame).toEqual({ grid: frame.viewport, viewport: viewport.height, overscroll: "none", overflow: "clip" });
  });

  test(`the grid pays the top and side insets at ${label}`, async ({ browserName, mount, page }) => {
    test.skip(browserName !== "chromium", "only Chromium can be given safe-area insets");
    await page.setViewportSize(viewport);
    const sideInset = viewport.width > viewport.height ? NOTCH_INSET : 0;
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setSafeAreaInsetsOverride", {
        insets: { top: NOTCH_INSET, bottom: HOME_INDICATOR_INSET, left: sideInset, right: sideInset },
      });
      await mount<typeof ShellAmbientStory>(STORY, {});
      await expect(page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true })).toBeVisible();
      const paid = await page.locator(".shell-grid").evaluate((element) => {
        const grid = getComputedStyle(element);
        return { top: grid.paddingTop, right: grid.paddingRight, left: grid.paddingLeft, overflowX: document.documentElement.scrollWidth - innerWidth };
      });
      // The bottom edge is not asserted: the grid reads the static `safe-area-max-inset-bottom`, which the Chromium
      // override leaves at 0. A device reports it; only the dynamic insets can be given here.
      expect(paid).toEqual({ top: `${String(NOTCH_INSET)}px`, right: `${String(sideInset)}px`, left: `${String(sideInset)}px`, overflowX: 0 });
    } finally {
      // The page is reused by the next test in the worker: an unset override leaves every inset undefined, and the session stays open.
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
      await cdp.detach();
    }
  });
}

for (const viewport of [PHONE_PORTRAIT, DESKTOP]) {
  test(`the shell holds at 200% text scale at ${String(viewport.width)}px wide`, async ({ mount, page }) => {
    await page.setViewportSize(viewport);
    await mount<typeof ShellAmbientStory>(STORY, {});
    // !important: the appearance writer owns the inline value and rewrites it after boot.
    await setRootFontScale(page, FONT_SCALE_PROPERTY, TEXT_SCALE_200);
    await expect(page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true })).toBeVisible();
    const main = page.locator(".shell-main");
    const mainInline = await main.evaluate((element) => element.getBoundingClientRect().width);
    const fit = await page.locator("nav[aria-label=Primary]").evaluate((rail, mainWidth) => {
      const railBox = rail.getBoundingClientRect();
      return {
        rootPx: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
        overflowX: document.documentElement.scrollWidth - innerWidth,
        railInside: railBox.right <= innerWidth && railBox.bottom <= innerHeight,
        railClips: rail.scrollWidth - rail.clientWidth,
        mainInline: mainWidth,
      };
    }, mainInline);
    expect(fit.rootPx).toBeGreaterThanOrEqual(32);
    expect(fit.overflowX).toBeLessThanOrEqual(0);
    expect(fit.railInside).toBe(true);
    // scrollWidth rounds a fractional width up, so WebKit reads one pixel over a rail that fits.
    expect(fit.railClips).toBeLessThanOrEqual(1);
    expect(fit.mainInline).toBeGreaterThan(0);
  });
}

// The room's hooks are the public slot names; a bare probe wearing them in the room's own nesting (surface, body, the
// transcript's box, its flank row), inside the content column whose height the rule queries, reads the shell sheet's
// rule without mounting a chat room. The short room is the cq-28 height step (UI-Architecture-and-Layout.md §4b axis 4),
// so a landscape phone floors the transcript with or without its keyboard; a portrait phone is tall.
for (const [viewport, short] of [
  [PHONE_LANDSCAPE_KEYBOARD, true],
  [PHONE_LANDSCAPE, true],
  [PHONE_PORTRAIT, false],
] as const) {
  test(`shell-short ${short ? "floors the transcript" : "leaves the transcript alone"} at ${String(viewport.width)}x${String(viewport.height)}`, async ({
    mount,
    page,
  }) => {
    await page.setViewportSize(viewport);
    await mount<typeof ShellAmbientStory>(STORY, {});
    const probed = await page.evaluate(() => {
      const surface = document.createElement("div");
      surface.dataset["slot"] = "chat-room-surface";
      const body = document.createElement("div");
      body.dataset["slot"] = "chat-room-body";
      const anchor = document.createElement("div");
      const row = document.createElement("div");
      row.dataset["slot"] = "chat-room-flank-row";
      anchor.append(row);
      body.append(anchor);
      surface.append(body);
      document.querySelector(".shell-main")?.append(surface);
      const floor = getComputedStyle(anchor).minBlockSize;
      surface.remove();
      return floor;
    });
    const floorPx = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 10);
    expect(probed).toBe(short ? `${String(floorPx)}px` : "0px");
  });
}

test("a printed page drops the chrome, stops clipping the grid and uses the light palette", async ({ mount, page }) => {
  await page.emulateMedia({ ...CLEAN_MEDIA, media: "print" });
  await mount<typeof ShellAmbientStory>(STORY, {});
  await expect(page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true })).toBeHidden();
  const printed = await page.locator(".shell-grid").evaluate((grid) => ({
    gridOverflow: getComputedStyle(grid).overflowY,
    gridDisplay: getComputedStyle(grid).display,
    scheme: getComputedStyle(document.documentElement).colorScheme,
  }));
  expect(printed).toEqual({ gridOverflow: "visible", gridDisplay: "block", scheme: "light" });
});
