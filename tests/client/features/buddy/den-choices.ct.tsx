// The buddy's answer choices in the Den (D363, D364) through the composed section door over a real root: a build whose model
// ends its turn with an ask carrying choices leaves the question and its choices in the console. A tap sends the choice's
// label as the user's reply through the door the typed reply takes, and the choices go once a build holds the session. An
// ask with no choices shows none. A server waiting on an answer whose step is not stored yet says so in words, and a build
// stopped at its question keeps the question while its choices go (4508), so no tap becomes a bare prompt.
// An offered answer is a full-width block whose label breaks anywhere, so the longest
// label the contract allows — a sentence or one unbroken run — stays inside the pane at a phone and a desktop width.
// @subject packages/client/src/features/buddy/components/den-console.tsx
// @subject packages/client/src/features/buddy/lib/den-model.ts

import { BUDDY_ASK_CHOICE_MAX, BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { densityFindings, formatDensityFindings } from "@orb/testkit/browser/spec";
import { holdCorpusProcedure, trpcError, trpcHold } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import type { Locator } from "@playwright/test";
import {
  DEN_ACTIVITY_LIVE,
  DEN_ACTIVITY_WAITING,
  DEN_ANSWER_WAITED_LINE,
  DEN_ASK_CLOSED_LINE,
  DEN_BUSY_NOTE,
  DEN_CHOICES_NAME,
  DEN_LOG_NAME,
  DEN_PROMPT_NAME,
  DEN_RUNNING_TOOL,
  DEN_SEND_NAME,
  DEN_WAITING_ANSWER,
  denChoiceName,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { answerAndFinish, buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, questionOpen, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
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
// The step an answer resumes: an ask holds its turn open (D370), so a script that asks carries the reply after it.
const DONE = step([], "Done.");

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
    DONE,
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  // An ask holds its turn (D370), so the run stays open until the tap answers it.
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(QUESTION);
  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  await expect(choices.getByRole("button")).toHaveCount(2);
  await testInfo.attach("cb-ui-b-answer-choices-desktop", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await expect(choices.getByRole("button", { name: denChoiceName(ONE, false), exact: true })).toBeVisible();
  await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toBeVisible();

  // The notice is raised once the ask is open, so the answer that follows lands in that ask, never in a second build.
  await questionOpen(caller, session.id);
  await choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true }).click();

  // The pressed button leaves with the question, so focus lands on the question's own row, never the document body.
  await expect(page.locator('[data-slot="message-list-row"]:focus')).toContainText(QUESTION);
  await expect(choices).toHaveCount(0);
  await running;
  // The tap answered the question the build was holding: the same workload row finished, and its ask carries the picked
  // label as the answer. No second build was queued.
  const rows = (await caller.workloads.list({ kind: "buddy-build" })).flatMap((row) =>
    row.kind === "buddy-build" && row.params?.sessionId === session.id ? [row] : [],
  );
  expect(rows).toMatchObject([{ id: build.id, status: "succeeded" }]);
  const answered = (await caller.buddy.transcript({ sessionId: session.id })).findLast((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  expect(JSON.parse(answered?.kind === "tool" ? answered.result : "null")).toStrictEqual({ answer: SEVERAL });
});

test("an answered ask's row waits on the user, then finishes the call the moment the answer lands", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-ask-finishes", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
    DONE,
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  await expect(log).toContainText(QUESTION);
  // The row holding the question waits on the user: it says so, and it never reads as the generic running-tool arm.
  await expect(log).toContainText(DEN_WAITING_ANSWER);
  await expect(log).toContainText(DEN_ACTIVITY_WAITING);
  await expect(log).not.toContainText(DEN_RUNNING_TOOL);
  await expect(log).not.toContainText(DEN_ACTIVITY_LIVE);

  await questionOpen(caller, session.id);
  await page
    .getByRole("group", { name: DEN_CHOICES_NAME, exact: true })
    .getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })
    .click();

  // The answer lands in the call, so the wait ends the moment it lands and the row counts the finished ask.
  await expect(log).not.toContainText(DEN_WAITING_ANSWER);
  await expect(log).toContainText("1 tool");
  await expect(log).not.toContainText(DEN_ACTIVITY_LIVE);
  await running;
});

test("an offered answer stays inside its desktop pane", async ({ corpus, mount, page }) => {
  const longest = LONGEST_LABEL;
  using replies = finiteReplies("den-choices-wrap-desktop", [THREE_CHOICES, DONE]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  await expect(choices.getByRole("button", { name: denChoiceName(longest, true), exact: true })).toBeVisible();
  await expectAnswersFitPane(choices);
  await questionOpen(caller, session.id);
  await answerAndFinish(caller, session.id, running, longest);
});

test.describe("on a 390px phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 740 } });

  test("an offered answer stays inside its phone pane", async ({ corpus, mount, page }) => {
    const longest = LONGEST_LABEL;
    using replies = finiteReplies("den-choices-wrap-phone", [THREE_CHOICES, DONE]);
    await using root = await buddyCorpusHarness(() => replies.take());
    const caller = await hatchedUser(root, "instanceOwner");
    const session = await caller.buddy.startSession({ name: "dice" });
    const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
    const running = runBuild(root, build.id);
    await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(STORY, {});

    // On a phone the Den's list is the screen; its session row opens the console.
    await page.getByRole("button", { name: "dice", exact: true }).click();
    const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
    await expect(choices.getByRole("button", { name: denChoiceName(longest, true), exact: true })).toBeVisible();
    await expectAnswersFitPane(choices);
    await questionOpen(caller, session.id);
    await answerAndFinish(caller, session.id, running, longest);
  });
});

test("an open ask leaves the recommended answer as the pane's only primary", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-choices-primaries", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
    DONE,
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const choices = page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true });
  await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toBeVisible();
  expect(formatDensityFindings(await densityFindings(page))).toBe("");
  // Send draws no focal lift, so the recommended answer is the pane's one primary.
  await expect(page.getByRole("button", { name: DEN_SEND_NAME, exact: true })).not.toHaveAttribute("data-cta", "");
  await expect(choices.getByRole("button", { name: denChoiceName(SEVERAL, true), exact: true })).toHaveAttribute("data-cta", "");
  await questionOpen(caller, session.id);
  await answerAndFinish(caller, session.id, running, SEVERAL);
});

test("an ask that offers no choices shows none, and the prompt stays the way to answer", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-no-choices", [step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION } }]), DONE]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(QUESTION);
  await expect(page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true })).toHaveCount(0);
  const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
  await expect(prompt).toBeEnabled();
  // The typed reply is the answer, and it resumes the build the question is holding.
  await questionOpen(caller, session.id);
  await prompt.fill(ONE);
  await page.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();
  await expect(prompt).toHaveValue("");
  await running;
});

test("a server waiting on an answer with no stored step says so in words, and the prompt takes the answer", async ({ corpus, mount, page }) => {
  // The agent-sdk wire stores a step at its turn's end (D370), so the session reads asking while the console has no
  // question to print. The door answers each read from the session's own record with this turn's step withheld — the
  // reads that wire serves, never a made-up transcript — and the typed reply still lands in the live ask.
  using replies = finiteReplies("den-answer-waited", [step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION } }]), DONE]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await questionOpen(caller, session.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES, {
    "buddy.transcript": (input) => {
      const held = trpcHold<"buddy.transcript">();
      caller.buddy.transcript(input).then(
        (entries) => held.release(entries.filter((entry) => entry.kind !== "assistant" && !(entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL))),
        (error: unknown) => held.release(trpcError({ code: "INTERNAL_SERVER_ERROR", message: String(error) })),
      );
      return held;
    },
  });
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  // No question can print, so the console says the familiar waits and the prompt is the answer — never the busy note that
  // says sending waits (4508).
  await expect(page.getByText(DEN_ANSWER_WAITED_LINE, { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByText(DEN_BUSY_NOTE, { exact: true })).toHaveCount(0);
  const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
  await expect(prompt).toBeEnabled();
  await expect(prompt).toHaveAccessibleDescription(DEN_ANSWER_WAITED_LINE);

  // The typed reply answers the live ask, and the worded wait goes once the session stops asking.
  await prompt.fill(ONE);
  await page.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();
  await expect(page.getByText(DEN_ANSWER_WAITED_LINE, { exact: true })).toHaveCount(0);
  await running;
  expect((await caller.buddy.listSessions()).find((listed) => listed.id === session.id)?.asking).toBe(false);
});

test("a build stopped at its question keeps the question and drops its choices, and the prompt starts the next build", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-ask-lapsed", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
    DONE,
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
  await questionOpen(caller, session.id);
  // The user stops the build while its question is open: no answer ever lands, so the record keeps the ask and the server
  // still reads the session as asking (4508).
  await caller.workloads.cancel({ id: build.id });
  await running;
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  // The question stays for the person to read, and it is no wait: the row never says a running tool is coming to finish it.
  await expect(log).toContainText(QUESTION);
  await expect(log).not.toContainText(DEN_WAITING_ANSWER);
  await expect(log).not.toContainText(DEN_ACTIVITY_WAITING);
  // No choice comes back, so no tap can send a dead build's label as a bare prompt.
  await expect(page.getByRole("group", { name: DEN_CHOICES_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByText(DEN_ASK_CLOSED_LINE, { exact: true })).toBeVisible();

  // The prompt starts the next build, and the server takes the message as a message, never as an answer the dead build
  // never waited for.
  const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
  await expect(prompt).toBeEnabled();
  await prompt.fill(ONE);
  await page.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();
  await expect
    .poll(
      async () =>
        (await caller.workloads.list({ kind: "buddy-build" })).filter((row) => row.kind === "buddy-build" && row.params?.sessionId === session.id).length,
    )
    .toBe(2);
  const next = (await caller.workloads.list({ kind: "buddy-build" })).find(
    (row) => row.kind === "buddy-build" && row.params?.sessionId === session.id && row.id !== build.id,
  );
  if (next === undefined) {
    throw new Error("the message queued no second build");
  }
  await runBuild(root, next.id);
  const after = await caller.buddy.transcript({ sessionId: session.id });
  // The typed words are a user line, never the dead ask's answer: an answer would have stored the words on the ask and
  // added no user entry at all.
  expect(after.filter((entry) => entry.kind === "user").map((entry) => entry.text)).toStrictEqual([ASK, ONE]);
});

test("while a tapped choice's reply is on its way every choice is disabled, so one ask is answered once", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-choices-pending", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices: [{ label: ONE }, { label: SEVERAL, recommended: true }] } }]),
    DONE,
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  const running = runBuild(root, build.id);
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

  await questionOpen(caller, session.id);
  await several.click();
  await held.requested;

  await expect(one).toBeDisabled();
  await expect(several).toBeDisabled();
  held.release();
  await expect(choices).toHaveCount(0);
  await running;
  // The held reply answered the one ask: one row, the same one, and the picked label is its answer.
  const rows = (await caller.workloads.list({ kind: "buddy-build" })).flatMap((row) =>
    row.kind === "buddy-build" && row.params?.sessionId === session.id ? [row] : [],
  );
  expect(rows).toMatchObject([{ id: build.id, status: "succeeded" }]);
});
