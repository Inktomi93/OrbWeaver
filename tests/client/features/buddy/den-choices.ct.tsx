// The buddy's answer choices in the Den (D363, D364) through the composed section door over a real root: a build whose model
// ends its turn with an ask carrying choices leaves the question and its choices in the console. A tap sends the choice's
// label as the user's reply through the door the typed reply takes, and the choices go once a build holds the session. An
// ask with no choices shows none. An offered answer is a full-width block whose label breaks anywhere, so the longest
// label the contract allows — a sentence or one unbroken run — stays inside the pane at a phone and a desktop width.
// @subject packages/client/src/features/buddy/components/den-console.tsx
// @subject packages/client/src/features/buddy/lib/den-model.ts

import { BUDDY_ASK_CHOICE_MAX, BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { densityFindings, formatDensityFindings } from "@orb/testkit/browser/spec";
import { holdCorpusProcedure } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import type { Locator } from "@playwright/test";
import {
  BUILD_STATE_WORDS,
  DEN_ACTIVITY_LIVE,
  DEN_BUSY_NOTE,
  DEN_CHOICES_NAME,
  DEN_LOG_NAME,
  DEN_PROMPT_NAME,
  DEN_SEND_NAME,
  denChoiceName,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const ASK = "Make me a dice roller.";
const QUESTION = "Should it roll one die or several?";
const ONE = "One die";
const SEVERAL = "Several dice";
// The contract's longest label (an 80-char sentence), and one unbroken 80-char run — a URL or a path a model can offer,
// which a label that only wraps at spaces cannot keep in its box.
const LONGEST_LABEL = "Several dice, each roll kept in the session log so you can review it later on.".slice(0, BUDDY_ASK_CHOICE_MAX).trimEnd();
const UNBROKEN = "a".repeat(BUDDY_ASK_CHOICE_MAX);
const THREE_CHOICES = step([
  { name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: UNBROKEN }, { label: LONGEST_LABEL, recommended: true }] } },
]);

// How an answer's label sits in its pane: the line boxes it draws and the box it draws in. A `wrap` answer breaks its
// label anywhere, so the longest label the contract allows stays inside the pane.
interface AnswerShape {
  readonly text: string | null;
  readonly lines: number;
  readonly width: number;
  readonly pane: number;
  /** The right edge of the furthest line fragment, measured from the group's own left edge. */
  readonly reach: number;
}

function answerShapes(choices: Locator): Promise<readonly AnswerShape[]> {
  return choices.evaluate((group) => {
    const left = group.getBoundingClientRect().left;
    const pane = group.clientWidth;
    return [...group.querySelectorAll("button")].map((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const fragments = [...range.getClientRects()];
      return {
        text: button.textContent,
        lines: fragments.length,
        width: Math.round(button.getBoundingClientRect().width),
        pane,
        reach: Math.round(Math.max(...fragments.map((fragment) => fragment.right)) - left),
      };
    });
  });
}

// No answer draws past its pane, and the unbroken run is the one a label that only wraps at spaces cannot keep in its box.
async function expectAnswersFitPane(choices: Locator): Promise<void> {
  const shapes = await answerShapes(choices);
  expect(shapes).toHaveLength(3);
  for (const shape of shapes) {
    expect(shape.width).toBeLessThanOrEqual(shape.pane);
    expect(shape.reach).toBeLessThanOrEqual(shape.pane);
  }
  expect(shapes.find((shape) => shape.text === UNBROKEN)?.lines).toBeGreaterThan(1);
}

test("an open ask's choices are buttons with the recommended one marked, and a tap sends its label as the reply", async ({ corpus, mount, page }, testInfo) => {
  using replies = finiteReplies("den-choices", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(QUESTION);
  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  await expect(choices.getByRole("button")).toHaveCount(2);
  await testInfo.attach("cb-ui-b-answer-choices-desktop", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await expect(choices.getByRole("button", { name: denChoiceName(ONE, false), exact: true })).toBeVisible();
  await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toBeVisible();

  await choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true }).click();

  await expect(page.getByText(BUILD_STATE_WORDS.queued, { exact: true })).toBeVisible();
  await expect(choices).toHaveCount(0);
  const queued = (await caller.workloads.list({ kind: "buddy-build" })).find((row) => row.status === "queued");
  expect(queued).toMatchObject({ params: { sessionId: session.id, text: SEVERAL } });
});

test("an answered ask's row is not left working while the next build holds the session", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-ask-finishes", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  await expect(log).toContainText(QUESTION);
  // The ask's call ends when its entry lands, so the row names the finished count and never the raw tool id or a live mark.
  await expect(log).toContainText("1 tool");
  await expect(log).not.toContainText("Running ask_user");
  await expect(log).not.toContainText(DEN_ACTIVITY_LIVE);

  await page
    .getByRole("group", { name: DEN_CHOICES_NAME, exact: true })
    .getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })
    .click();

  // The answered ask still does not claim to be working while the next build holds the session.
  await expect(page.getByText(BUILD_STATE_WORDS.queued, { exact: true })).toBeVisible();
  await expect(page.getByText(DEN_BUSY_NOTE, { exact: true })).toBeVisible();
  await expect(log).not.toContainText(DEN_ACTIVITY_LIVE);
  await expect(log).not.toContainText("Running ask_user");
});

test("an offered answer stays inside its desktop pane", async ({ corpus, mount, page }) => {
  const longest = LONGEST_LABEL;
  using replies = finiteReplies("den-choices-wrap-desktop", [THREE_CHOICES]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  await expect(choices.getByRole("button", { name: denChoiceName(longest, true), exact: true })).toBeVisible();
  await expectAnswersFitPane(choices);
});

test.describe("on a 390px phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 740 } });

  test("an offered answer stays inside its phone pane", async ({ corpus, mount, page }) => {
    const longest = LONGEST_LABEL;
    using replies = finiteReplies("den-choices-wrap-phone", [THREE_CHOICES]);
    await using root = await buddyCorpusHarness(() => replies.take());
    const caller = await hatchedUser(root, "instanceOwner");
    const session = await caller.buddy.startSession({ name: "dice" });
    await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
    await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(STORY, {});

    // On a phone the Den's list is the screen; its session row opens the console.
    await page.getByRole("button", { name: "dice", exact: true }).click();
    const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
    await expect(choices.getByRole("button", { name: denChoiceName(longest, true), exact: true })).toBeVisible();
    await expectAnswersFitPane(choices);
  });
});

test("an open ask leaves the recommended answer as the pane's only primary", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-choices-primaries", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toBeVisible();
  expect(formatDensityFindings(await densityFindings(page))).toBe("");
  // Send draws no focal lift, so the recommended answer is the pane's one primary.
  await expect(page.getByRole("button", { name: DEN_SEND_NAME, exact: true })).not.toHaveAttribute("data-cta", "");
  await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toHaveAttribute("data-cta", "");
});

test("an ask that offers no choices shows none, and the prompt stays the way to answer", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-no-choices", [step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION } }])]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(QUESTION);
  await expect(page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true })).toBeEnabled();
});

test("while a tapped choice's reply is on its way every choice is disabled, so one ask is answered once", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-choices-pending", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  const held = holdCorpusProcedure(caller, "buddy.send");
  await serveDenDoors(
    { page, corpus },
    caller,
    DEN_PROCEDURES.filter((path) => path !== "buddy.send"),
    held.routes,
  );
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  const one = choices.getByRole("button", { name: denChoiceName(ONE, false), exact: true });
  const several = choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true });
  await expect(one).toBeEnabled();

  await several.click();
  await held.requested;

  await expect(one).toBeDisabled();
  await expect(several).toBeDisabled();
  held.release();
  await expect(choices).toHaveCount(0);
  const queued = (await caller.workloads.list({ kind: "buddy-build" })).filter((row) => row.status === "queued");
  expect(queued).toMatchObject([{ params: { sessionId: session.id, text: SEVERAL } }]);
});
