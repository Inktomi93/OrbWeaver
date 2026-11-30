// The buddy's answer choices in the Den (D363, D364) through the composed section door over a real root: a build whose model
// ends its turn with an ask carrying choices leaves the question and its choices in the console. A tap sends the choice's
// label as the user's reply through the door the typed reply takes, and the choices go once a build holds the session. An
// ask with no choices shows none.
// @subject packages/client/src/features/buddy/components/den-console.tsx
// @subject packages/client/src/features/buddy/lib/den-model.ts

import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { holdCorpusProcedure } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import { BUILD_STATE_WORDS, DEN_CHOICES_NAME, DEN_LOG_NAME, DEN_PROMPT_NAME, denChoiceName } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const ASK = "Make me a dice roller.";
const QUESTION = "Should it roll one die or several?";
const ONE = "One die";
const SEVERAL = "Several dice";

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
