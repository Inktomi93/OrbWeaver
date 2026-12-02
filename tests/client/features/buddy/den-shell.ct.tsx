// The Den on the shell's own panes, through the production app root over a corpus root (D362, D364): the list is the
// phone's screen until a subject is picked and sits beside the content on a desktop, the familiar's pane holds exactly
// its Familiar and Memories tabs, no Den view scrolls the page, the terminal is one frame, a Review lands on the
// session's Changes with the approval focused, and a long tool output folds while a long message never does.
// @subject packages/client/src/features/buddy/lib/den-section.tsx
// @subject packages/client/src/features/buddy/surfaces/den-content-surface.tsx
// @subject packages/ui/src/primitives/log-viewer/log-viewer.tsx

import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_RULE_PROPOSALS_DIR } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import { LOG_FOLD_LINES, LOG_FOLD_NAME, logUnfoldName } from "@orb/ui/log-viewer";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_CHAT_LOG_NAME,
  DEN_FAMILIAR_TAB,
  DEN_LOG_NAME,
  DEN_MEMORIES_TAB,
  DEN_PROMPT_NAME,
  DEN_RULE_FIRES_TAB,
  DEN_SECTION_LABEL,
  DEN_VIEW_WORDS,
  denReviewProposalName,
  WORKSHOP_LOG_NAME,
} from "#client/features/buddy/lib/buddy-copy.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const PHONES = [360, 390, 430] as const;
const DESKTOP = 1280;
const SESSION = "dice";
const ASK = "Make me a dice roller.";
const RULE = {
  name: "Count library edits",
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
};
const PROPOSAL_BUILD = [
  step([{ name: "write", args: { path: `${BUDDY_RULE_PROPOSALS_DIR}count.json`, content: JSON.stringify(RULE) } }]),
  step([], "Ready for you."),
];
// Twice the fold: a tool's output that long folds, and a reply that long stays whole.
const LONG_LINES = LOG_FOLD_LINES * 2;
const numbered = (word: string): readonly string[] => Array.from({ length: LONG_LINES }, (_unused, at) => `${word} ${String(at + 1)}`);

async function denWith(page: Page, corpus: CorpusPlayback, replies: readonly ReturnType<typeof step>[]): Promise<AsyncDisposable> {
  using scripted = finiteReplies("den-shell", replies);
  const root = await buddyCorpusHarness(() => scripted.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: SESSION });
  if (replies.length > 0) {
    await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  }
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  return root;
}

// The page never scrolls: every Den view scrolls inside its own panes.
async function pageScrolls(page: Page): Promise<boolean> {
  return await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight || document.body.scrollHeight > window.innerHeight);
}

const contextTabs = (page: Page): Locator => page.locator('[data-slot="context-bracket"]').getByRole("tab");

test("on a desktop the list, the terminal and the familiar's pane sit side by side, and the pane holds exactly Familiar, Memories and Rule fires", async ({
  corpus,
  mount,
  page,
}) => {
  await using _root = await denWith(page, corpus, []);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  const list = page.getByRole("region", { name: DEN_SECTION_LABEL, exact: true });
  const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
  await expect(list).toBeVisible();
  await expect(prompt).toBeVisible();
  await expect(contextTabs(page)).toHaveText([DEN_FAMILIAR_TAB, DEN_MEMORIES_TAB, DEN_RULE_FIRES_TAB]);
  const [listBox, promptBox] = await Promise.all([list.boundingBox(), prompt.boundingBox()]);
  expect(listBox !== null && promptBox !== null && listBox.x + listBox.width <= promptBox.x).toBe(true);
});

for (const width of PHONES) {
  test(`at ${String(width)}px the list is the screen until a session is picked, then its terminal is`, async ({ corpus, mount, page }) => {
    await using _root = await denWith(page, corpus, []);
    await denViewport(page, width);
    await mount<typeof DenStory>(STORY, {});
    const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
    const row = page.getByRole("button", { name: SESSION, exact: true });
    await expect(row).toBeVisible();
    await expect(prompt).toBeHidden();
    await row.click();
    await expect(prompt).toBeVisible();
    await expect(row).toBeHidden();
    expect(await pageScrolls(page)).toBe(false);
  });
}

for (const width of [PHONES[1], DESKTOP]) {
  test(`at ${String(width)}px no Den view scrolls the page, and the terminal draws no frame inside its pane`, async ({ corpus, mount, page }) => {
    await using _root = await denWith(page, corpus, [step([], numbered("reply").join("\n"))]);
    await denViewport(page, width);
    await mount<typeof DenStory>(STORY, {});
    if (width < DESKTOP) {
      await page.getByRole("button", { name: SESSION, exact: true }).click();
    }
    const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
    await expect(log).toBeVisible();
    expect(await pageScrolls(page)).toBe(false);
    // One frame: the pane's own surface. No card holds the log or the prompt.
    await expect(page.locator('[data-slot="den-console"] [data-slot="card"]')).toHaveCount(0);
    // The prompt is pinned at the foot of the pane, under the log, however long the log is.
    const [logBox, promptBox] = await Promise.all([log.boundingBox(), page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true }).boundingBox()]);
    expect(logBox !== null && promptBox !== null && promptBox.y >= logBox.y + logBox.height).toBe(true);
    expect(promptBox === null ? Number.POSITIVE_INFINITY : promptBox.y + promptBox.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);

    await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
    await expect(page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true })).toBeVisible();
    expect(await pageScrolls(page)).toBe(false);
    if (width < DESKTOP) {
      await page.goBack().catch(() => undefined);
    }
  });
}

test("the chat with the familiar is a terminal that does not scroll the page", async ({ corpus, mount, page }) => {
  await using _root = await denWith(page, corpus, []);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  await page.getByRole("button", { name: DEN_CHAT_LOG_NAME, exact: true }).click();
  await expect(page.locator('[data-slot="den-chat"]')).toBeVisible();
  await expect(page.locator('[data-slot="den-chat"] [data-slot="card"]')).toHaveCount(0);
  expect(await pageScrolls(page)).toBe(false);
});

for (const width of [PHONES[1], DESKTOP]) {
  test(`at ${String(width)}px a Review lands on the session's Changes with the approval in view and focused`, async ({ corpus, mount, page }) => {
    await using _root = await denWith(page, corpus, PROPOSAL_BUILD);
    await denViewport(page, width);
    await mount<typeof DenStory>(STORY, {});
    await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
    await expect(page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeChecked();
    const approval = page.locator('[data-slot="workshop-approval"]');
    await expect(approval).toBeFocused();
    await expect(approval).toBeInViewport();
  });
}

test("a long tool output and a long code block in a reply fold behind a control that shows the rest, while the reply's prose stays whole", async ({
  corpus,
  mount,
  page,
}) => {
  const printed = numbered("out");
  await using _root = await denWith(page, corpus, [
    step([{ name: "bash", args: { script: `printf '%s\\n' ${printed.map((line) => `'${line}'`).join(" ")}` } }]),
    step([], `${numbered("reply").join("\n\n")}\n\n\`\`\`\n${numbered("code").join("\n")}\n\`\`\``),
  ]);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});

  // The reply's prose shows whole; the code block the renderer draws in it folds like output does.
  const console = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  await expect(console).toContainText(`reply ${String(LONG_LINES)}`);
  await expect(console.locator('[data-slot="log-viewer-fold"]')).toHaveCount(0);
  await expect(console).toContainText(`code ${String(LOG_FOLD_LINES)}`);
  await expect(console).not.toContainText(`code ${String(LOG_FOLD_LINES + 1)}`);
  const unfoldCode = console.getByRole("button", { name: logUnfoldName(LONG_LINES), exact: true });
  await unfoldCode.click();
  await expect(console).toContainText(`code ${String(LONG_LINES)}`);

  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  const log = page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true });
  // The output's own line: the command line above it echoes every argument, so the fold is read off the output alone.
  const output = log.locator('[data-slot="log-viewer-line"]').filter({ has: page.locator('[data-slot="log-viewer-fold"]') });
  await expect(output).toContainText(`out ${String(LOG_FOLD_LINES)}`);
  await expect(output).not.toContainText(`out ${String(LOG_FOLD_LINES + 1)}`);
  const unfold = output.getByRole("button", { name: logUnfoldName(LONG_LINES), exact: true });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
  await unfold.click();
  await expect(output).toContainText(`out ${String(LONG_LINES)}`);
  await output.getByRole("button", { name: LOG_FOLD_NAME, exact: true }).click();
  await expect(output).not.toContainText(`out ${String(LOG_FOLD_LINES + 1)}`);
});
