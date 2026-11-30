// A familiar's session read as a git log (D365), through the production Changes view over a real root: the versions newest
// first with what made each and its files, a version opening to its files as a line diff against the one before it, a
// restore that adds a version on top and keeps the log, a refusal said in the confirm, and the log paged by the server.
// Layer: CT, because the subject is what the view shows and what its controls do against the real doors.
// Red: a log in the wrong order, a diff of the wrong files, a restore that offers itself on the newest version or leaves
// the log unchanged, a refusal that closes the confirm, or an older page the view never asks for.
// @subject packages/client/src/features/buddy/components/den-history.tsx

import { DIALOG_VERBS } from "@orb/client/lib";
import { BUDDY_HISTORY_PAGE_MAX } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty, present } from "@orb/testkit/iso";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import {
  HISTORY_BINARY_LINE,
  HISTORY_KIND_WORDS,
  HISTORY_LIST_NAME,
  HISTORY_LOAD_MORE,
  HISTORY_RESTORE,
  HISTORY_RESTORE_TITLE,
  historyFilesLine,
} from "#client/features/buddy/lib/history-copy.ts";
import type { Caller, Harness } from "./_buddy-world.ts";
import { buddyHarness, hatchedAs } from "./_buddy-world.ts";
import type { DenHistoryStory } from "./_history-stories.tsx";

const STORY = "tests/client/features/buddy/_history-stories/DenHistoryStory";
const PROCEDURES = ["buddy.sessionHistory", "buddy.snapshotDiff", "buddy.restoreSnapshot"] as const;
const WIDTH = 720;
const FIRST = "printf 'one\\n' > notes.txt";
const SECOND = "printf 'two\\n' > notes.txt && printf 'extra\\n' > more.txt && printf '/+4=' | base64 -d > pic.bin";
const RESTORE_NAME = new RegExp(`^${HISTORY_RESTORE}`, "u");

test.use({ viewport: { width: 1280, height: 900 } });

function noModelCall(): never {
  throw new Error("a history view calls no model");
}

interface Session {
  readonly id: BuddyBranchId;
  readonly caller: Caller;
}

/** A hatched user's session with its root and two runs of its own. */
async function sessionWithRuns(root: Harness): Promise<Session> {
  const account = await root.actor();
  const { caller, principal } = await hatchedAs(root, account.id);
  const { id } = await caller.buddy.startSession({ name: "history" });
  for (const script of [FIRST, SECOND]) {
    const result = await root.services.buddy.runWorkbench({ principal, sessionId: id, script });
    if (result.kind !== "finished") {
      throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
    }
  }
  return { id, caller };
}

async function mountLog(
  { page, mount }: { readonly page: Page; readonly mount: PlaywrightTestArgs["mount"] },
  session: Session,
  overrides: Parameters<typeof routeTrpc>[1] = {},
): Promise<void> {
  await routeTrpc(page, { ...serveCorpusProcedures(session.caller, PROCEDURES), ...overrides });
  await mount<typeof DenHistoryStory>(STORY, { sessionId: session.id, width: WIDTH });
}

const versions = (page: Page): ReturnType<Page["getByRole"]> => page.getByRole("list", { name: HISTORY_LIST_NAME, exact: true });

test("the log lists the versions newest first with what made each and its files", async ({ mount, page }) => {
  await using root = await buddyHarness(noModelCall);
  const session = await sessionWithRuns(root);
  await mountLog({ page, mount }, session);

  const rows = versions(page).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  const history = await session.caller.buddy.sessionHistory({ sessionId: session.id });
  for (const [index, entry] of history.entries.entries()) {
    await expect(rows.nth(index)).toContainText(HISTORY_KIND_WORDS[entry.kind]);
    await expect(rows.nth(index)).toContainText(historyFilesLine(entry.files));
  }
});

test("opening a version shows its files as a line diff against the one before, and the newest offers no restore", async ({ mount, page }) => {
  await using root = await buddyHarness(noModelCall);
  const session = await sessionWithRuns(root);
  await mountLog({ page, mount }, session);

  const newest = nonEmpty((await session.caller.buddy.sessionHistory({ sessionId: session.id })).entries)[0];
  const row = versions(page).getByRole("listitem").nth(0);
  await row.getByRole("button", { name: newest.message, expanded: false }).click();
  await expect(row.getByRole("heading", { name: "notes.txt", exact: true })).toBeVisible();
  await expect(row.locator('[data-diff="removed"]', { hasText: "one" })).toBeVisible();
  await expect(row.locator('[data-diff="added"]', { hasText: "two" })).toBeVisible();
  await expect(row.getByRole("heading", { name: "more.txt", exact: true })).toBeVisible();
  await expect(row.getByRole("heading", { name: "pic.bin", exact: true })).toBeVisible();
  await expect(row.getByText(HISTORY_BINARY_LINE, { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: RESTORE_NAME })).toHaveCount(0);
});

test("a restore asks first, then adds a version on top that holds the chosen files and keeps every other", async ({ mount, page }) => {
  await using root = await buddyHarness(noModelCall);
  const session = await sessionWithRuns(root);
  await mountLog({ page, mount }, session);
  const before = (await session.caller.buddy.sessionHistory({ sessionId: session.id })).entries;
  const middle = present(before[1]);
  const restoreMiddle = (): ReturnType<Page["getByRole"]> => versions(page).getByRole("listitem").nth(1).getByRole("button", { name: RESTORE_NAME });
  await versions(page).getByRole("listitem").nth(1).getByRole("button", { name: middle.message, expanded: false }).click();

  await restoreMiddle().click();
  const dialog = page.getByRole("alertdialog", { name: HISTORY_RESTORE_TITLE, exact: true });
  // Cancelling writes nothing.
  await dialog.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await session.caller.buddy.sessionHistory({ sessionId: session.id })).entries).toHaveLength(before.length);

  await restoreMiddle().click();
  await dialog.getByRole("button", { name: HISTORY_RESTORE, exact: true }).click();

  const rows = versions(page).getByRole("listitem");
  await expect(rows).toHaveCount(before.length + 1);
  await expect(rows.nth(0)).toContainText(HISTORY_KIND_WORDS.restore);
  const after = (await session.caller.buddy.sessionHistory({ sessionId: session.id })).entries;
  expect(after.slice(1).map((entry) => entry.id)).toEqual(before.map((entry) => entry.id));
});

test("a restore the server refuses is said in the confirm, which stays open to try again", async ({ mount, page }) => {
  await using root = await buddyHarness(noModelCall);
  const session = await sessionWithRuns(root);
  const reason = "the server's reason for this refusal";
  await mountLog({ page, mount }, session, { "buddy.restoreSnapshot": () => trpcError({ code: "CONFLICT", message: reason }) });

  const middle = present((await session.caller.buddy.sessionHistory({ sessionId: session.id })).entries[1]);
  const row = versions(page).getByRole("listitem").nth(1);
  await row.getByRole("button", { name: middle.message, expanded: false }).click();
  await row.getByRole("button", { name: RESTORE_NAME }).click();
  const dialog = page.getByRole("alertdialog", { name: HISTORY_RESTORE_TITLE, exact: true });
  await dialog.getByRole("button", { name: HISTORY_RESTORE, exact: true }).click();

  await expect(dialog.getByRole("alert")).toContainText(reason);
  await expect(dialog).toBeVisible();
});

test("the log asks for older versions a page at a time", async ({ mount, page }) => {
  await using root = await buddyHarness(noModelCall);
  const session = await sessionWithRuns(root);
  const entries = (await session.caller.buddy.sessionHistory({ sessionId: session.id })).entries;
  const middle = present(entries[1]);
  const start = present(entries[2]);
  // A restore writes a version without a shell, so alternating the two earliest fills the log past one page.
  const total = BUDDY_HISTORY_PAGE_MAX + 4;
  for (let step = 3; step < total; step += 1) {
    await session.caller.buddy.restoreSnapshot({ sessionId: session.id, snapshotId: step % 2 === 0 ? middle.id : start.id });
  }
  await mountLog({ page, mount }, session);

  const rows = versions(page).getByRole("listitem");
  await expect(rows).toHaveCount(BUDDY_HISTORY_PAGE_MAX);
  await page.getByRole("button", { name: HISTORY_LOAD_MORE, exact: true }).click();
  await expect(rows).toHaveCount(total);
  await expect(page.getByRole("button", { name: HISTORY_LOAD_MORE, exact: true })).toHaveCount(0);
});
