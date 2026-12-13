// A visible tab paces a growing reply; a hidden tab shows the whole reply at once, and a tab that comes back keeps
// what it showed and paces only what arrives after.
// Red: a pacer that keeps pacing while the page is hidden paints a partial reply there.
// @subject packages/ui/src/stream/use-smooth-text.ts
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty } from "@orb/testkit/iso";
import type { Page } from "@playwright/test";
import type { SmoothTextStory } from "./_smooth-text-stories.tsx";

const STORY = "tests/ui/stream/_smooth-text-stories/SmoothTextStory";
// The house default reveal rate: a reply of a few hundred characters ramps in over several paced paints.
const CPS = 80;
const REPLY = "The lantern swung once and settled. ".repeat(12);
const MORE = "Somewhere below, a door closed on its own. ".repeat(12);
const LENGTHS = "orbSmoothTextLengths";

// Page Visibility as the browser would report it; the event is what a real tab switch dispatches.
async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((next) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => next });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (next ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

// Every text length the paragraph paints from here on, in order.
async function recordLengths(page: Page): Promise<void> {
  await page.evaluate((key) => {
    const paragraph = document.querySelector("#root p");
    if (paragraph === null) {
      throw new Error("the story drew no paragraph");
    }
    const lengths: number[] = [];
    Reflect.set(globalThis, key, lengths);
    new MutationObserver(() => lengths.push(paragraph.textContent.length)).observe(paragraph, { childList: true, characterData: true, subtree: true });
  }, LENGTHS);
}

async function recordedLengths(page: Page): Promise<readonly number[]> {
  return await page.evaluate((key) => {
    const lengths: unknown = Reflect.get(globalThis, key);
    return Array.isArray(lengths) ? lengths.filter((length): length is number => typeof length === "number") : [];
  }, LENGTHS);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "no-preference", forcedColors: "none" });
});

test("a visible tab ramps a reply in over several paints", async ({ mount, page }) => {
  const root = await mount<typeof SmoothTextStory>(STORY, { target: "", cps: CPS });
  await recordLengths(page);
  await root.update({ target: REPLY, cps: CPS });
  await expect(root.getByText(REPLY.trim())).toBeVisible();
  const lengths = await recordedLengths(page);
  expect(lengths.some((length) => length > 0 && length < REPLY.length)).toBe(true);
});

test("a hidden tab shows the whole reply in its first paint", async ({ mount, page }) => {
  const root = await mount<typeof SmoothTextStory>(STORY, { target: "", cps: CPS });
  await setHidden(page, true);
  await recordLengths(page);
  await root.update({ target: REPLY, cps: CPS });
  await expect(root.getByText(REPLY.trim())).toBeVisible();
  expect(await recordedLengths(page)).toEqual([REPLY.length]);
});

test("a tab that comes back keeps what it showed and paces only what arrives after", async ({ mount, page }) => {
  const root = await mount<typeof SmoothTextStory>(STORY, { target: "", cps: CPS });
  await setHidden(page, true);
  await root.update({ target: REPLY, cps: CPS });
  await expect(root.getByText(REPLY.trim())).toBeVisible();
  await setHidden(page, false);
  await recordLengths(page);
  await root.update({ target: `${REPLY}${MORE}`, cps: CPS });
  await expect(root.getByText(`${REPLY}${MORE}`.trim())).toBeVisible();
  const lengths = await recordedLengths(page);
  expect(nonEmpty(lengths).every((length) => length >= REPLY.length)).toBe(true);
  expect(lengths.some((length) => length > REPLY.length && length < REPLY.length + MORE.length)).toBe(true);
});
