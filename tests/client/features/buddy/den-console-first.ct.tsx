// The Den leads with its work (UX review P1a-d) through the production section content over a real server root, on a
// desktop and on phones through the app root: Review lands on the approval screen in view and focused, above a build log
// held to its scroll height; a phone draws the view tabs before the perch; a hatch plays in view, holds the husk on screen
// while the Den loads and ends on the Den; and an open question, with the newest line, stays in view.
// Layer: CT, because the subject is where the composed layout puts things in a real browser's viewport. Red: Review that
// only switches the tab, an uncapped log, the perch above the tabs, a hatch that plays off screen or swaps to a
// skeleton, and choices below the fold.
// @subject packages/client/src/features/buddy/surfaces/den-surface.tsx
// @subject packages/client/src/features/buddy/components/workshop-panel.tsx
// @subject packages/client/src/features/buddy/components/den-console.tsx

import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { createShellAmbientReads, holdCorpusProcedure, routeOrbSocket, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_CHOICES_NAME,
  DEN_COMMANDS_NAME,
  DEN_DEFAULT_PET_NAME,
  DEN_HATCH_ACTION,
  DEN_LOG_NAME,
  DEN_NO_SESSION_TITLE,
  DEN_SECTION_LABEL,
  DEN_VIEW_LABEL,
  DEN_VIEW_TABS_NAME,
  denChoiceName,
  denReviewProposalName,
  HATCH_MODEL_LABEL,
  HATCH_SOUL_LABEL,
  WORKSHOP_LOG_EMPTY,
  WORKSHOP_LOG_NAME,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { YOU_TAB_LABEL } from "#client/lib/rail-names.ts";
import type { Caller, CorpusProviderCompletion } from "./_buddy-world.ts";
import { buddyCorpusHarness, buddyHarness, DEN_PROCEDURES, hatchedUser, runBuild, serveDenDoors, step, toolModelFor } from "./_buddy-world.ts";
import type { DenStory } from "./_den-stories.tsx";
import type { BuddyShellStory } from "./_shell-stories.tsx";

type CorpusPlayback = Parameters<typeof createShellAmbientReads>[0];

const DEN_STORY = "tests/client/features/buddy/_den-stories/DenStory";
const SHELL_STORY = "tests/client/features/buddy/_shell-stories/BuddyShellStory";
const PHONES = [360, 390, 430] as const;
const PHONE_HEIGHT = 740;
const DESKTOP = { width: 1280, height: 800 } as const;
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "no-preference" } as const;
const SESSION = "dice";
const ASK = "Make me a dice roller.";
const QUESTION = "Should it roll one die or several?";
const ONE = "One die";
const SEVERAL = "Several dice";
const MANIFEST = JSON.stringify(
  pluginManifestSchema.parse({
    id: "dice-roller",
    name: "Dice roller",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Rolls dice.",
    capabilities: [],
  }),
);
// A long session: each step writes a part and says so, so the console and the build log run far past one screen.
const PARTS = Array.from({ length: 18 }, (_, index) => index + 1);
const LONG_STEPS: readonly CorpusProviderCompletion[] = PARTS.map((part) =>
  step(
    [{ name: "write", args: { path: `src/part-${String(part)}.js`, content: `// part ${String(part)}\n` } }],
    `Wrote part ${String(part)} of the dice roller: the roll table, its odds and the face each throw lands on, checked against the manifest.`,
  ),
);
const PROPOSAL_STEPS = [
  ...LONG_STEPS,
  step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
  step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
  step([], "Here is your dice roller."),
];
const QUESTION_STEPS = [
  ...LONG_STEPS,
  step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
];
const SHELL_PROCEDURES = [
  ...SECTION_PROCEDURES,
  ...DEN_PROCEDURES,
  "notifications.list",
  "notifications.dismiss",
  "buddy.feed",
  "buddy.hatch",
  "buddy.hatchModels",
] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

async function serveShell(page: Page, corpus: CorpusPlayback, caller: Caller): Promise<void> {
  const viewer = await caller.sessions.me();
  await routeTrpc(page, { ...createShellAmbientReads(corpus, viewer.userId), ...serveCorpusProcedures(caller, SHELL_PROCEDURES), ...STREAM_ROUTES });
  await routeOrbSocket(page);
}

async function openDenOnPhone(page: Page): Promise<void> {
  await page.getByRole("button", { name: YOU_TAB_LABEL, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: DEN_SECTION_LABEL, exact: true }).click();
  await expect(page.locator('[data-slot="den"]')).toBeVisible();
}

const approvalOf = (page: Page): Locator => page.locator('[data-slot="workshop-approval"]');

// The section's top edge sits inside the viewport: the user sees where the decision starts.
async function topInViewport(target: Locator): Promise<boolean> {
  return await target.evaluate((node) => {
    const top = node.getBoundingClientRect().top;
    return top >= 0 && top < window.innerHeight;
  });
}

// Whether a log's lines run past its box, which is what a log held to a scroll height does with a long session.
async function scrollsItsLines(log: Locator): Promise<boolean> {
  return await log.evaluate((node) => node.scrollHeight > node.clientHeight);
}

// The frames drawn around a node, itself included: a pixel frame, or a box border.
async function framesAround(target: Locator): Promise<number> {
  return await target.evaluate((node) => {
    let frames = 0;
    for (let at: Element | null = node; at !== null; at = at.parentElement) {
      if (at.hasAttribute("data-pixel-shape") || Number.parseFloat(getComputedStyle(at).borderTopWidth) > 0) {
        frames += 1;
      }
    }
    return frames;
  });
}

test.describe("on a desktop", () => {
  test.use({ viewport: DESKTOP });

  test("the console's log and the familiar's name each sit inside one frame", async ({ mount, page }) => {
    await page.emulateMedia(MEDIA);
    using replies = finiteReplies("den-frames-desktop", QUESTION_STEPS);
    await using root = await buddyHarness(() => replies.take());
    const caller = await hatchedUser(root, "member");
    const session = await caller.buddy.startSession({ name: SESSION });
    await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
    await serveDenDoors(page, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(DEN_STORY, { width: DESKTOP.width });
    const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
    const { name: given } = await caller.buddy.companion();
    const name = page.locator('[data-slot="den-perch"]').getByRole("heading", { name: given ?? DEN_DEFAULT_PET_NAME, exact: true });
    await expect(log).toBeVisible();
    await expect(name).toBeVisible();
    // Exactly one, not at most one: the console panel and the dialogue box are each a frame the walk must find.
    expect(await framesAround(log)).toBe(1);
    expect(await framesAround(name)).toBe(1);
  });

  test("Review lands on the approval screen in view and focused, above a build log held to its scroll height", async ({ mount, page }) => {
    await page.emulateMedia(MEDIA);
    using replies = finiteReplies("den-review-desktop", PROPOSAL_STEPS);
    await using root = await buddyHarness(() => replies.take());
    const caller = await hatchedUser(root, "member");
    const session = await caller.buddy.startSession({ name: SESSION });
    await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
    await serveDenDoors(page, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(DEN_STORY, { width: DESKTOP.width });
    await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
    await expect(approvalOf(page)).toBeFocused();
    await expect.poll(() => topInViewport(approvalOf(page))).toBe(true);
    await expect.poll(() => scrollsItsLines(page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true }))).toBe(true);
    await page.screenshot({ path: test.info().outputPath("cb-den-review-desktop.png") });
  });

  test("with no build yet, the Workshop says so under the build log's own heading", async ({ mount, page }) => {
    await page.emulateMedia(MEDIA);
    await using root = await buddyHarness(() => {
      throw new Error("no build runs here");
    });
    const caller = await hatchedUser(root, "member");
    await caller.buddy.startSession({ name: SESSION });
    await serveDenDoors(page, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(DEN_STORY, { width: DESKTOP.width });
    await page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true }).click();
    const buildSection = page.locator("section").filter({ has: page.getByRole("heading", { name: WORKSHOP_LOG_NAME, exact: true }) });
    await expect(buildSection).toContainText(WORKSHOP_LOG_EMPTY);
  });

  test("an open question's choices and the newest line sit in the first screen of the Den", async ({ mount, page }) => {
    await page.emulateMedia(MEDIA);
    using replies = finiteReplies("den-question-desktop", QUESTION_STEPS);
    await using root = await buddyHarness(() => replies.take());
    const caller = await hatchedUser(root, "member");
    const session = await caller.buddy.startSession({ name: SESSION });
    await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
    await serveDenDoors(page, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(DEN_STORY, { width: DESKTOP.width });
    const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
    await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toBeVisible();
    await expect(choices).toBeInViewport({ ratio: 1 });
    // The log keeps its newest line, the question, in view inside its own scroll height.
    const newest = page.getByRole("log", { name: DEN_LOG_NAME, exact: true }).locator('[data-slot="log-viewer-line"]').last();
    await expect(newest).toContainText(QUESTION);
    await expect(newest).toBeInViewport();
    expect(await scrollsItsLines(page.getByRole("log", { name: DEN_LOG_NAME, exact: true }))).toBe(true);
    await page.screenshot({ path: test.info().outputPath("cb-den-question-desktop.png") });
  });
});

for (const width of PHONES) {
  test.describe(`on a ${String(width)}px phone`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width, height: PHONE_HEIGHT } });

    test("the view tabs come before the perch, and Review lands on the approval screen in view and focused", async ({ corpus, mount, page }) => {
      await page.emulateMedia(MEDIA);
      using replies = finiteReplies(`den-review-phone-${String(width)}`, PROPOSAL_STEPS);
      await using root = await buddyCorpusHarness(() => replies.take());
      const caller = await hatchedUser(root, "instanceOwner");
      const session = await caller.buddy.startSession({ name: SESSION });
      await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);

      const tabs = await page.getByRole("tablist", { name: DEN_VIEW_TABS_NAME, exact: true }).boundingBox();
      const perch = await page.locator('[data-slot="den-perch"]').boundingBox();
      const view = await page.getByRole("log", { name: DEN_LOG_NAME, exact: true }).boundingBox();
      expect(tabs?.y).toBeLessThan(perch?.y ?? Number.NEGATIVE_INFINITY);
      // The open view comes before the perch too, so a tab's switch changes what the first screen shows.
      expect(view?.y).toBeLessThan(perch?.y ?? Number.NEGATIVE_INFINITY);
      await page.screenshot({ path: test.info().outputPath(`cb-den-console-first-${String(width)}.png`) });

      await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
      await expect(approvalOf(page)).toBeFocused();
      await expect.poll(() => topInViewport(approvalOf(page))).toBe(true);
      await expect.poll(() => scrollsItsLines(page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true }))).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`cb-den-review-phone-${String(width)}.png`) });
    });

    test("an open question's choices ride the pinned prompt, in view however far the Den scrolls", async ({ corpus, mount, page }) => {
      await page.emulateMedia(MEDIA);
      using replies = finiteReplies(`den-question-phone-${String(width)}`, QUESTION_STEPS);
      await using root = await buddyCorpusHarness(() => replies.take());
      const caller = await hatchedUser(root, "instanceOwner");
      const session = await caller.buddy.startSession({ name: SESSION });
      await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);
      const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
      await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toBeVisible();
      await expect(choices).toBeInViewport({ ratio: 1 });
      // The log keeps its newest line, the question, in view inside its own scroll height.
      const newest = page.getByRole("log", { name: DEN_LOG_NAME, exact: true }).locator('[data-slot="log-viewer-line"]').last();
      await expect(newest).toContainText(QUESTION);
      await expect(newest).toBeInViewport();
      expect(await scrollsItsLines(page.getByRole("log", { name: DEN_LOG_NAME, exact: true }))).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`cb-den-question-phone-${String(width)}.png`) });
      // Scrolled to the Den's foot, the choices are still on screen with the prompt.
      await page.locator('[data-slot="den"]').evaluate((node) => node.scrollIntoView({ block: "end" }));
      await expect(page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true })).toBeInViewport({ ratio: 1 });
    });
  });
}

// Marks on the document root what a hatch looked like frame by frame: whether the hatching cocoon was ever on screen,
// and whether the Den ever went without a cocoon at all, which is a swap to a loading skeleton.
const HATCH_SEEN = "data-hatch-seen";
const DEN_EMPTIED = "data-den-emptied";
async function watchHatch(page: Page): Promise<void> {
  await page.evaluate(
    ([seen, emptied]) => {
      const root = document.documentElement;
      const frame = (): void => {
        const hatching = document.querySelector('[data-slot="hatch-habitat"] [data-scene-slot="cocoon"] [data-slot="sprite"][data-pose="hatch"]');
        // A suspended boundary hides what it showed rather than removing it, so a cocoon counts only while it is visible.
        if (![...document.querySelectorAll('[data-scene-slot="cocoon"]')].some((cocoon) => cocoon.checkVisibility())) {
          root.setAttribute(emptied, "");
        } else if (hatching !== null) {
          const box = hatching.getBoundingClientRect();
          if (box.top >= 0 && box.bottom <= window.innerHeight) {
            root.setAttribute(seen, "");
          }
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    [HATCH_SEEN, DEN_EMPTIED] as const,
  );
}

// The hatch form's own steps, then Hatch with the frame watcher armed.
async function hatchFromForm(page: Page, model: string): Promise<void> {
  await page.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true }).click();
  await page.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model }).click();
  await watchHatch(page);
  await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();
}

test.describe("hatching on a desktop", () => {
  test.use({ viewport: { width: 1100, height: 700 } });

  test("the hatch plays in view, the husk holds while the Den loads, and it ends on the Den", async ({ mount, page }) => {
    await page.emulateMedia(MEDIA);
    await using root = await buddyHarness(() => {
      throw new Error("a hatch with no soul never calls the model");
    });
    const caller = await root.internalCallerFor((await root.actor()).id);
    const model = await toolModelFor(caller);
    // The Den's first read waits, as a real network makes it, so a gate that swaps at once would show its skeleton.
    const sessions = holdCorpusProcedure(caller, "buddy.listSessions");
    const served = [...DEN_PROCEDURES.filter((path) => path !== "buddy.listSessions"), "buddy.feed", "buddy.hatch", "buddy.hatchModels"] as const;
    await routeTrpc(page, { ...serveCorpusProcedures(caller, served), ...sessions.routes });
    await mount<typeof DenStory>(DEN_STORY, { width: 1100 });
    await hatchFromForm(page, model);
    await sessions.requested;
    // Two painted frames with the read still held: the husk is on screen, never a frame without the cocoon.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator("html")).not.toHaveAttribute(DEN_EMPTIED, "");
    sessions.release();
    await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeInViewport();
    await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeInViewport();
    await expect(page.locator("html")).toHaveAttribute(HATCH_SEEN, "");
    await expect(page.locator("html")).not.toHaveAttribute(DEN_EMPTIED, "");
    await page.screenshot({ path: test.info().outputPath("cb-den-hatched-desktop.png") });
  });
});

for (const width of PHONES) {
  test.describe(`hatching on a ${String(width)}px phone`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width, height: PHONE_HEIGHT } });

    test("the hatch plays in view, the husk holds while the Den loads, and it ends on the Den", async ({ corpus, mount, page }) => {
      await page.emulateMedia(MEDIA);
      await using root = await buddyCorpusHarness(() => {
        throw new Error("a hatch with no soul never calls the model");
      });
      const caller = await root.internalCallerFor(root.ownerId);
      const model = await toolModelFor(caller);
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(SHELL_STORY, {});
      await openDenOnPhone(page);
      await hatchFromForm(page, model);
      await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeInViewport();
      await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeInViewport();
      await expect(page.locator("html")).toHaveAttribute(HATCH_SEEN, "");
      await expect(page.locator("html")).not.toHaveAttribute(DEN_EMPTIED, "");
      await page.screenshot({ path: test.info().outputPath(`cb-den-hatched-phone-${String(width)}.png`) });
    });
  });
}

test.describe("on the narrowest phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: PHONES[0], height: PHONE_HEIGHT } });

  test("the console's command chips keep one line that scrolls sideways, its far edge faded while chips hide past it", async ({ corpus, mount, page }) => {
    await page.emulateMedia(MEDIA);
    await using root = await buddyCorpusHarness(() => {
      throw new Error("no build runs here");
    });
    const caller = await hatchedUser(root, "instanceOwner");
    await caller.buddy.startSession({ name: SESSION });
    await serveShell(page, corpus, caller);
    await mount<typeof BuddyShellStory>(SHELL_STORY, {});
    await openDenOnPhone(page);
    const chips = page.getByRole("group", { name: DEN_COMMANDS_NAME, exact: true }).getByRole("button");
    await expect(chips.first()).toBeVisible();
    // The positive control: more than one chip, so one shared line is a claim about several.
    expect(await chips.count()).toBeGreaterThan(1);
    const tops = await chips.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    const last = chips.last();
    await expect(last).not.toBeInViewport({ ratio: 1 });
    // The fade is the scroller's own mark that a chip hides past its far edge.
    expect(await last.evaluate((node) => node.closest("[data-fade-end]") !== null)).toBe(true);
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
  });
});
