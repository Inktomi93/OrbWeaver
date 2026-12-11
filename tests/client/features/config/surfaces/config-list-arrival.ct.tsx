import { LAYOUT_SUBPIXEL_PX } from "@orb/testkit/browser/spec";
import { routeTrpc, serveCorpusProcedures, trpcHold } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusReadResponder } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { ConfigListStory, ConfigPanesStory } from "./_list-stories.tsx";

let root: Awaited<ReturnType<typeof createCorpusHarness>>;
test.beforeAll(async () => {
  root = await createCorpusHarness();
});

test.beforeEach(async ({ corpus, corpusViewer, mount, page }) => {
  const overridesHold = trpcHold<"settings.getAppSettingsWithOverrides">();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await routeTrpc(page, {
    "sessions.me": createCorpusReadResponder("sessions.me", corpusViewer.userId, corpus.reads["sessions.me"]),
    ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), ["buddy.status"]),
    "settings.getUserSettings": createCorpusReadResponder("settings.getUserSettings", corpusViewer.userId, corpus.reads["settings.getUserSettings"]),
    "settings.listThemes": createCorpusReadResponder("settings.listThemes", corpusViewer.userId, corpus.reads["settings.listThemes"]),
    "settings.getAppSettingsWithOverrides": () => overridesHold,
    ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), [
      "persona.list",
      "regex.countScripts",
      "regex.listScripts",
      "worldInfo.countBooks",
      "worldInfo.listBooksWithUsage",
      "rosterPreset.count",
      "rosterPreset.list",
      "wordLists.count",
      "plugin.list",
    ]),
  });
  await mount<typeof ConfigListStory>("tests/client/features/config/surfaces/_list-stories/ConfigListStory", {});
});

test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

const BANDS = '[data-slot="config-group"] button[aria-expanded]';

test("the arrival default opens the first group, and moving on folds it without a remembered disclosure", async ({ page }) => {
  const bands = page.locator(BANDS);
  const first = bands.nth(0);
  const second = bands.nth(1);
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await second.click();
  await expect(second).toHaveAttribute("aria-expanded", "true");
  await expect(first).toHaveAttribute("aria-expanded", "false");
});

test("a group the reader opened stays open after they move on", async ({ page }) => {
  const bands = page.locator(BANDS);
  const first = bands.nth(0);
  const second = bands.nth(1);
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await first.click();
  await second.click();
  await expect(second).toHaveAttribute("aria-expanded", "true");
  await expect(first).toHaveAttribute("aria-expanded", "true");
});

test("a late settings list preserves focus already owned by the content pane", async ({ mount, page }) => {
  const mounted = await mount<typeof ConfigPanesStory>("tests/client/features/config/surfaces/_list-stories/ConfigPanesStory", { showList: false });
  const content = page.locator('[data-slot="config-content"]');
  await expect(content).toBeVisible();
  await content.focus();
  await expect(content).toBeFocused();
  await mounted.update({ showList: true });
  await expect(page.locator(BANDS).first()).toBeVisible();
  await expect(content).toBeFocused();
});

test("a late settings list still takes arrival focus from navigation", async ({ mount, page }) => {
  const mounted = await mount<typeof ConfigPanesStory>("tests/client/features/config/surfaces/_list-stories/ConfigPanesStory", { showList: false });
  await page.getByRole("button", { name: "Navigation origin", exact: true }).focus();
  await mounted.update({ showList: true });
  await expect(page.locator(BANDS).first()).toBeFocused();
});

test("a late settings list preserves the actual control selected by a content deep link", async ({ mount, page }) => {
  const mounted = await mount<typeof ConfigPanesStory>("tests/client/features/config/surfaces/_list-stories/ConfigPanesStory", {
    showList: false,
    initialGroup: "appearance",
  });
  const first = page.locator('[data-slot="config-content"]').getByRole("button").first();
  await expect(first).toBeVisible();
  await first.focus();
  // Sections can still arrive above the focused control, so a positional locator would re-resolve to a node that was
  // never focused; the assertion holds the node the deep link actually focused.
  const control = await first.evaluateHandle((node) => node);
  const holdsFocus = (): Promise<boolean> => control.evaluate((node) => node.isConnected && node === node.ownerDocument.activeElement);
  expect(await holdsFocus()).toBe(true);
  await mounted.update({ showList: true, initialGroup: "appearance" });
  await expect(page.locator(BANDS).first()).toBeVisible();
  expect(await holdsFocus()).toBe(true);
});

test("no section row repeats the name of the group band it sits under", async ({ page }) => {
  const groups = page.locator('[data-slot="config-group"]').filter({ has: page.locator("button[aria-expanded]") });
  await expect(groups.first()).toBeVisible();
  const total = await groups.count();
  expect(total).toBeGreaterThan(1);
  for (let index = 0; index < total; index += 1) {
    const group = groups.nth(index);
    const band = group.locator("button[aria-expanded]");
    await band.click();
    await expect(band).toHaveAttribute("aria-expanded", "true");
    const rows = group.getByRole("group").first();
    // Positive control: the opened group lists at least one section row.
    await expect(rows.getByRole("button").first()).toBeVisible();
    const name = ((await band.textContent()) ?? "").trim();
    expect(name).not.toBe("");
    await expect(rows.getByRole("button", { name, exact: true }), `a row under the ${name} band carries the band's name`).toHaveCount(0);
    // The row labels are whole: no box in a row holds more text than it paints.
    for (const row of await rows.getByRole("button").all()) {
      // A screen-reader-only twin of the label is a one-pixel clip box; only a box that paints can cut a name.
      const clipped = await row.evaluate(
        (node: Element, tolerance: number) =>
          [node, ...node.querySelectorAll("*")]
            .filter((part) => part.clientWidth > tolerance && part.scrollWidth > part.clientWidth + tolerance)
            .map((part) => part.tagName.toLowerCase()),
        LAYOUT_SUBPIXEL_PX,
      );
      expect({ row: await row.textContent(), clipped }).toEqual({ row: await row.textContent(), clipped: [] });
    }
  }
});
