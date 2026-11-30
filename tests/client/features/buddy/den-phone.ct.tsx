// The Den on a phone (4364) through the production app root over a real server root, opened the way a phone opens it:
// the You tab, then the Den row. At 360 and 390 nothing spills sideways, pixel frames never nest, every control meets
// the touch floor, the scene's art pixels are whole, and the composer stays on screen with the pane scrolled to its top.
// The perch shows with no session too, and the cocoon in its corner plays its idle before the hatch, wiggles when
// tapped, and hatches once to the husk the Den keeps; under reduced motion it holds the sealed still, then the husk.
// Layer: CT, because the subject is the composed layout and the art's playback in a real browser. Red: a nested frame,
// an undersized control, a fractional unit, a composer scrolled off screen, a missing perch, a looping or skipped hatch.
// @subject packages/client/src/features/buddy/surfaces/den-content-surface.tsx
// @subject packages/client/src/features/buddy/components/den-cocoon.tsx

import { contextToggleLabel } from "@orb/client/lib";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { touchTargetFindings } from "@orb/testkit/browser/spec";
import { absenceWindow, SECTION_PROCEDURES } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_BOND_START_HINT,
  DEN_COCOON_NUDGE_NAME,
  DEN_DEFAULT_PET_NAME,
  DEN_FAMILIAR_TAB,
  DEN_HATCH_ACTION,
  DEN_LIST_HATCH_ACTION,
  DEN_LIST_NAME,
  DEN_LIST_UNHATCHED_TITLE,
  DEN_MEMORIES_TAB,
  DEN_NEW_SESSION_ACTION,
  DEN_NO_SESSION_TITLE,
  DEN_PROMPT_NAME,
  DEN_SECTION_LABEL,
  denReviewProposalName,
  HATCH_MODEL_LABEL,
  HATCH_SOUL_LABEL,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { COCOON_HUSK_FRAME, cocoonPlayMs } from "#client/features/buddy/lib/den-cocoon.ts";
import { YOU_TAB_LABEL } from "#client/lib/rail-names.ts";
import type { Caller, CorpusPlayback } from "./_buddy-world.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step, toolModelFor } from "./_buddy-world.ts";
import type { BuddyShellStory, DenStory } from "./_shell-stories.tsx";

const SHELL_STORY = "tests/client/features/buddy/_shell-stories/BuddyShellStory";
const SESSION = "dice";
const MANIFEST_VALUE = pluginManifestSchema.parse({
  id: "dice-roller",
  name: "Dice roller",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Rolls dice.",
  capabilities: [],
});
const MANIFEST = JSON.stringify(MANIFEST_VALUE);
const DEN_STORY = "tests/client/features/buddy/_shell-stories/DenStory";
// The two widths the phone layout is held to, and the large phone it is shot at.
const PHONES = [360, 390, 430] as const;
const PHONE_HEIGHT = 740;
const DESKTOP = 1280;
// The span a refused read needs to reach the screen as an error state.
const READS_SETTLE_MS = 1000;
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "no-preference" } as const;
const PROCEDURES = [
  ...SECTION_PROCEDURES,
  ...DEN_PROCEDURES,
  "notifications.list",
  "notifications.dismiss",
  "buddy.feed",
  "buddy.hatch",
  "buddy.hatchModels",
] as const;
async function serveShell(page: Page, corpus: CorpusPlayback, caller: Caller): Promise<void> {
  await serveDenDoors({ page, corpus }, caller, PROCEDURES);
}

// The page itself: on the shell's panes no Den view is a scroller of its own, so what fits is what the page holds.
const den = (page: Page): Locator => page.locator("body");

// Every frame a sprite moves to from now on, written onto the sprite itself so a later read sees what happened meanwhile.
const FRAMES_SEEN = "data-frames-seen";
async function watchFrames(sprite: Locator): Promise<void> {
  await sprite.evaluate((node, seen) => {
    node.removeAttribute(seen);
    new MutationObserver(() => node.setAttribute(seen, `${node.getAttribute(seen) ?? ""} ${node.getAttribute("data-frame") ?? ""}`.trim())).observe(node, {
      attributes: true,
      attributeFilter: ["data-frame"],
    });
  }, FRAMES_SEEN);
}
const cocoon = (page: Page): Locator => page.locator('[data-scene-slot="cocoon"] [data-slot="sprite"]');

// Each painted pixel-frame box inside another one, named as outer > inner. A frame is a box that draws the pixel frame layer.
// A pixel meter draws its track and its fill as one control's art, so neither is counted.
async function nestedFrames(page: Page): Promise<readonly string[]> {
  return await den(page).evaluate((host) => {
    const framed = [...host.querySelectorAll('[data-slot="pixel-frame"]')].flatMap((layer) =>
      layer.parentElement === null || !layer.parentElement.checkVisibility() || layer.parentElement.closest('[data-slot="meter-track"]')
        ? []
        : [layer.parentElement],
    );
    const named = (node: Element): string =>
      node.getAttribute("data-slot") ?? `${node.parentElement?.closest("[data-slot]")?.getAttribute("data-slot") ?? ""} ${node.tagName}`;
    return framed.flatMap((node) => framed.filter((other) => other !== node && other.contains(node)).map((outer) => `${named(outer)} > ${named(node)}`));
  });
}

// A phone reaches the Den through the You sheet, and lands on its list.
async function openDenOnPhone(page: Page): Promise<void> {
  await page.getByRole("button", { name: YOU_TAB_LABEL, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: DEN_SECTION_LABEL, exact: true }).click();
  await expect(page.getByRole("region", { name: DEN_LIST_NAME, exact: true })).toBeVisible();
}

// The familiar's pane is the phone's detail sheet, opened from the top bar.
async function openFamiliarSheet(page: Page): Promise<void> {
  await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
  await expect(page.locator('[data-slot="den-band"]')).toBeVisible();
}

for (const width of PHONES) {
  test.describe(`on a ${String(width)}px phone`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width, height: PHONE_HEIGHT } });

    test("the Den with a proposal fits: nothing spills sideways, frames never nest, every control meets the touch floor, the unit is whole and the composer stays on screen", async ({
      corpus,
      mount,
      page,
    }) => {
      await page.emulateMedia(MEDIA);
      // A build that leaves a plugin proposal, so the inbox holds a card on the phone.
      using replies = finiteReplies(`den-phone-${String(width)}`, [
        step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
        step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
        step([], "Here is your dice roller."),
      ]);
      await using root = await buddyCorpusHarness(() => replies.take());
      const caller = await hatchedUser(root, "instanceOwner");
      const session = await caller.buddy.startSession({ name: SESSION });
      await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: "Make me a dice roller." })).id);
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);
      // The waiting change leads the list, above the session it came from.
      const review = page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true });
      const row = page.getByRole("button", { name: SESSION, exact: true });
      await expect(review).toBeVisible();
      const [reviewBox, rowBox] = [await review.boundingBox(), await row.boundingBox()];
      expect(reviewBox?.y).toBeLessThan(rowBox?.y ?? Number.NEGATIVE_INFINITY);
      expect(await touchTargetFindings(page)).toEqual([]);
      await row.click();

      const composer = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
      await expect(composer).toBeVisible();
      const facts = await den(page).evaluate((host) => {
        const named = (node: Element): string =>
          node.getAttribute("data-slot") ?? `${node.parentElement?.closest("[data-slot]")?.getAttribute("data-slot") ?? ""} ${node.tagName}`;
        const scroller = document.scrollingElement;
        return {
          spill: scroller === null ? 0 : scroller.scrollWidth - scroller.clientWidth,
          denSpill: host.scrollWidth - host.clientWidth,
          // The innermost boxes that cross the pane's inline end: what to fix, not every box that holds it.
          past: (() => {
            const end = host.getBoundingClientRect().right;
            // A box inside a scroll or clip box below the pane is that box's content, held inside it: a scrolling row is
            // judged by the row itself.
            const held = (node: Element): boolean => {
              for (let box = node.parentElement; box !== null && box !== host; box = box.parentElement) {
                if (getComputedStyle(box).overflowX !== "visible") {
                  return true;
                }
              }
              return false;
            };
            const over = [...host.querySelectorAll("*")].filter(
              (node) => node.checkVisibility() && !held(node) && node.getBoundingClientRect().right > end + 1,
            );
            return over.filter((node) => !over.some((inner) => inner !== node && node.contains(inner))).map(named);
          })(),
        };
      });
      expect(await nestedFrames(page)).toEqual([]);
      // The kit measures each control's hit area, a glyph button's overflowing one included, against the live floor.
      expect(await touchTargetFindings(page)).toEqual([]);
      expect(facts.spill).toBe(0);
      expect(facts.past).toEqual([]);
      expect(facts.denSpill).toBe(0);

      // The composer is pinned in view under the log, and nothing covers it.
      await expect(composer).toBeInViewport({ ratio: 1 });
      expect(
        await composer.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return top === node || node.contains(top);
        }),
      ).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`cb-den-phone-${String(width)}.png`), fullPage: true });

      // The familiar's sheet: its scene at a whole pixel unit, and each tab keeps to one frame level.
      await openFamiliarSheet(page);
      await expect(page.locator('[data-slot="den-band"]').getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
      const unit = await page
        .locator('[data-slot="den-band"] [data-slot="pixel-scene-window"]')
        .evaluate((stage) => Number.parseFloat(getComputedStyle(stage).getPropertyValue("--pixel-unit")));
      expect(Number.isInteger(unit)).toBe(true);
      expect(unit).toBeGreaterThanOrEqual(1);
      for (const label of [DEN_FAMILIAR_TAB, DEN_MEMORIES_TAB]) {
        await page.getByRole("tab", { name: label, exact: true }).click();
        await expect(page.getByRole("tab", { name: label, exact: true })).toHaveAttribute("aria-selected", "true");
        expect(await nestedFrames(page)).toEqual([]);
      }
    });

    test("the hatch form on a phone keeps to one frame level and fits the pane", async ({ corpus, mount, page }) => {
      await page.emulateMedia(MEDIA);
      await using root = await buddyCorpusHarness(() => {
        throw new Error("a form that is not submitted never calls the model");
      });
      const caller = await root.internalCallerFor(root.ownerId);
      await toolModelFor(caller);
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);
      // Before the hatch the list holds only its teaching: the familiar's strip must not read a hatched familiar's data, whose
      // refusal would show as an error state beside it. The teaching is the positive control under the same wiring.
      await expect(page.getByText(DEN_LIST_UNHATCHED_TITLE, { exact: true })).toBeVisible();
      await absenceWindow(page, READS_SETTLE_MS);
      await expect(page.locator('[data-slot="den-band-compact"]')).toHaveCount(0);
      await expect(page.locator('[data-slot="query-error"]')).toHaveCount(0);
      await page.getByRole("button", { name: DEN_LIST_HATCH_ACTION, exact: true }).click();
      await expect(page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true })).toBeVisible();
      expect(await nestedFrames(page)).toEqual([]);
      expect(await den(page).evaluate((host) => host.scrollWidth - host.clientWidth)).toBe(0);
      await page.screenshot({ path: test.info().outputPath(`cb-den-phone-hatch-${String(width)}.png`), fullPage: true });
    });

    test("the phone's list leads with the familiar's scene and bond, so the Den shows it without the sheet", async ({ corpus, mount, page }) => {
      await page.emulateMedia(MEDIA);
      await using root = await buddyCorpusHarness(() => {
        throw new Error("the layout never calls the model");
      });
      const caller = await hatchedUser(root, "instanceOwner");
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);
      const band = page.locator('[data-slot="den-band-compact"]');
      await expect(band.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
      // A bond at zero says how to start it, in the one place the bond shows on the list.
      await expect(band.getByText(DEN_BOND_START_HINT, { exact: true })).toBeVisible();
      const unit = await band
        .locator('[data-slot="pixel-scene-window"]')
        .evaluate((stage) => Number.parseFloat(getComputedStyle(stage).getPropertyValue("--pixel-unit")));
      expect(Number.isInteger(unit)).toBe(true);
      expect(unit).toBeGreaterThanOrEqual(1);
      expect(await nestedFrames(page)).toEqual([]);
      expect(await touchTargetFindings(page)).toEqual([]);
      expect(await den(page).evaluate((host) => host.scrollWidth - host.clientWidth)).toBe(0);
      await page.screenshot({ path: test.info().outputPath(`cb-den-phone-list-${String(width)}.png`), fullPage: true });
    });

    test("with no session the familiar's sheet still draws the familiar and its husk", async ({ corpus, mount, page }) => {
      await page.emulateMedia(MEDIA);
      await using root = await buddyCorpusHarness(() => {
        throw new Error("the layout never calls the model");
      });
      const caller = await hatchedUser(root, "instanceOwner");
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);
      await openFamiliarSheet(page);
      const sheetScene = page.locator('[data-slot="den-band"]');
      await expect(sheetScene.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
      // The list under the sheet draws its own compact scene, so the husk is read from the sheet's.
      const sheetCocoon = sheetScene.locator('[data-scene-slot="cocoon"] [data-slot="sprite"]');
      await expect(sheetCocoon).toHaveAttribute("data-frame", String(COCOON_HUSK_FRAME));
      await page.screenshot({ path: test.info().outputPath(`cb-den-phone-nosession-hearth-${String(width)}.png`), fullPage: true });
      // The light seed in its own scheme, for the rendered review.
      await page.emulateMedia({ ...MEDIA, colorScheme: "light" });
      await page.evaluate(() => {
        document.documentElement.dataset["theme"] = "light";
      });
      await expect(sheetCocoon).toHaveAttribute("data-frame", String(COCOON_HUSK_FRAME));
      await page.screenshot({ path: test.info().outputPath(`cb-den-phone-nosession-light-${String(width)}.png`), fullPage: true });
    });
  });
}

test.describe("the cocoon", () => {
  test.use({ viewport: { width: 1100, height: 1400 } });

  async function hatchForm(
    shell: { readonly page: Page; readonly corpus: CorpusPlayback },
    reducedMotion: "reduce" | "no-preference",
  ): Promise<{ readonly caller: Caller; readonly model: string } & AsyncDisposable> {
    await shell.page.emulateMedia({ ...MEDIA, reducedMotion });
    const root = await buddyCorpusHarness(() => {
      throw new Error("a hatch with no soul never calls the model");
    });
    const caller = await root.internalCallerFor(root.ownerId);
    const model = await toolModelFor(caller);
    await serveShell(shell.page, shell.corpus, caller);
    return {
      caller,
      model,
      [Symbol.asyncDispose]: async (): Promise<void> => {
        await root[Symbol.asyncDispose]();
      },
    };
  }

  async function hatch(page: Page, model: string): Promise<void> {
    await page.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true }).click();
    await page.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
    await page.getByRole("option", { name: model }).click();
    await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();
  }

  test("before the hatch it breathes, a tap wiggles it once, and the hatch plays once to the husk the Den keeps", async ({ corpus, mount, page }) => {
    await using form = await hatchForm({ page, corpus }, "no-preference");
    await denViewport(page, DESKTOP);
    await mount<typeof DenStory>(DEN_STORY, {});
    await expect(cocoon(page)).toHaveAttribute("data-pose", "idle");
    // The idle plays: the frame watcher the husk check below relies on sees it move.
    await watchFrames(cocoon(page));
    await expect(cocoon(page)).toHaveAttribute(FRAMES_SEEN, /./u);

    await page.getByRole("button", { name: DEN_COCOON_NUDGE_NAME, exact: true }).click();
    await expect(cocoon(page)).toHaveAttribute("data-pose", "wiggle");
    await expect(cocoon(page)).toHaveAttribute("data-pose", "idle");

    // The husk also wears the hatch pose, so the pose alone cannot tell a played hatch from a skipped one. Every frame the
    // cocoon's slot shows in that pose is recorded across the Den's change of tree, and a played hatch shows frames
    // before the husk.
    await page.evaluate(
      ([hatchSprite, seen]) => {
        document.documentElement.setAttribute(seen, "");
        new MutationObserver((records) => {
          const frames = records.flatMap(({ target }) => (target instanceof Element && target.matches(hatchSprite) ? [target.getAttribute("data-frame")] : []));
          document.documentElement.setAttribute(seen, `${document.documentElement.getAttribute(seen) ?? ""} ${frames.join(" ")}`.trim());
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-frame"] });
      },
      ['[data-scene-slot="cocoon"] [data-slot="sprite"][data-pose="hatch"]', FRAMES_SEEN] as const,
    );
    await hatch(page, form.model);
    await expect(cocoon(page)).toHaveAttribute("data-pose", "hatch");
    // The Den opens only once the hatch has played, on the husk, and the familiar is there.
    await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
    await expect(cocoon(page)).toHaveAttribute("data-frame", String(COCOON_HUSK_FRAME));
    const played = ((await page.locator("html").getAttribute(FRAMES_SEEN)) ?? "").split(" ").map(Number);
    expect(played.filter((frame) => frame > 0 && frame < COCOON_HUSK_FRAME)).not.toEqual([]);
    await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
    // A husk is held, not looped: across a whole hatch's length the cocoon shows no other frame.
    await watchFrames(cocoon(page));
    await absenceWindow(page, cocoonPlayMs("hatch"));
    await expect(cocoon(page)).not.toHaveAttribute(FRAMES_SEEN, /./u);
  });

  test("the familiar fades in once per hatch: a perch mounted later stands there at once", async ({ corpus, mount, page }) => {
    await using form = await hatchForm({ page, corpus }, "no-preference");
    await denViewport(page, DESKTOP);
    await mount<typeof DenStory>(DEN_STORY, {});
    // Whether the familiar's slot holds an element that eases its position: the fade-in's arrival treatment (a stack's own
    // opacity ease is always there).
    const fadesIn = (): Promise<boolean> =>
      page
        .locator('[data-slot="den-band"] [data-scene-slot="familiar"]')
        .evaluate((slot) => [slot, ...slot.querySelectorAll("*")].some((node) => getComputedStyle(node).transitionProperty.split(", ").includes("translate")));
    await hatch(page, form.model);
    await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
    // The positive control: the familiar fresh out of its cocoon is the one that fades.
    expect(await fadesIn()).toBe(true);
    // Starting a session mounts the band again on that session, inside the same hatch.
    await page.getByRole("button", { name: DEN_NEW_SESSION_ACTION, exact: true }).first().click();
    await expect(page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
    expect(await fadesIn()).toBe(false);
  });

  test("under reduced motion it holds the sealed still, and the hatch goes straight to the husk", async ({ corpus, mount, page }) => {
    await using form = await hatchForm({ page, corpus }, "reduce");
    await denViewport(page, DESKTOP);
    await mount<typeof DenStory>(DEN_STORY, {});
    await expect(cocoon(page)).toHaveAttribute("data-pose", "idle");
    await expect(cocoon(page)).toHaveAttribute("data-frame", "0");
    await hatch(page, form.model);
    await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
    await expect(cocoon(page)).toHaveAttribute("data-frame", String(COCOON_HUSK_FRAME));
    expect(await form.caller.buddy.status()).toMatchObject({ hatched: true });
  });
});
