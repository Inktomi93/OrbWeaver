// E2E (@live): the buddy against a real model, end to end through the Den. Each case sets its own buddy up through the
// API (the instance switch on as the admin, a tool-calling connection to the live engine, a hatch with the grants the
// case needs), drives the product, and asserts what the browser shows against what the host owns: the status, the
// notice rows, the workload rows and the stored transcript.
//
// NOTHING IS SCRIPTED, AND NO MODEL PROSE IS READ. A case prompts the live model to do a thing and then waits on a host
// fact that proves it did (`asking`, a stopped build, a waiting proposal). The browser is compared with that fact, never
// with what the model said. A model that will not do the thing leaves the case waiting on that fact until its budget ends,
// which is the red it should be.
//
// The live engine (ENGINE_PORTS.generate) must serve a model that makes tool calls. Run:
//   E2E_LIVE=1 pnpm e2e tests/e2e/live-buddy.spec.ts
// Skipped without E2E_LIVE=1 (`playwright.config.ts` drops `@live`).

import { BUDDY_ASK_TOOL, buddyAskArgumentsSchema } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { BuddyBranchId } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import { noticeToast, SECTION_LABELS } from "@orb/testkit/ct";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_HATCH_ACTION,
  DEN_HATCH_TITLE,
  DEN_LOG_NAME,
  DEN_NEW_SESSION_ACTION,
  DEN_PROMPT_NAME,
  DEN_RAIL_NAMES,
  DEN_RAIL_STATE_PREFIX,
  DEN_SEND_NAME,
  DEN_VIEW_WORDS,
  denReviewProposalName,
  HATCH_CONFIRM_ACTION,
  HATCH_MODEL_LABEL,
  HATCH_MORE_CHOICES_ACTION,
  HATCH_POPUP_TITLE,
  HATCH_PROMPT_HATCH,
  HATCH_SOUL_LABEL,
  WORKSHOP_BUDGET_HEADING,
  WORKSHOP_LIMIT_SAVE,
  WORKSHOP_LIMIT_TOKENS_NAME,
  workshopCappedStatus,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { rowCopy } from "#client/features/notifications/lib/notification-row-copy.ts";
import { ANSWER_BUDDY_QUESTION_NAME, NOTIFICATIONS_BELL_NAME } from "#client/features/notifications/lib/notifications-copy.ts";
import { BUDDY_DIFF_BASE_LINE, BUDDY_FILES_HEADING, buddyProposalTitle } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import { BUDDY_FILE_CHANGE_LABEL } from "#client/lib/buddy-names.ts";
import { contentRegionName, contextPaneLabel } from "#client/lib/context-pane-names.ts";
import { PRIMARY_NAV_NAME } from "#client/lib/rail-names.ts";
import type { BuddyNoticeType } from "./support/buddy.ts";
import {
  activeBuddyBuilds,
  BUDDY_SCRATCH_PREFIX,
  buddyActivity,
  buddyBuilds,
  buddyNotice,
  buddyOutcome,
  buddyRig,
  latestBuddyBuild,
  sendToBuddy,
  startBuddySession,
} from "./support/buddy.ts";
import { waitForAppReady } from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { CASE_BUDDY_BUILD_MS, CASE_BUDDY_TWO_BUILDS_MS, WAIT_BUDDY_BUILD_MS, WAIT_LIVE_TURN_MS, WAIT_SURFACE_MS, WAIT_UI_MS } from "./support/timeouts.ts";
import { trpc } from "./support/trpc.ts";

// What a buddy that writes needs approved: its files, its checks and its test runs. A buddy that only reads and asks needs none.
const BUILD_GRANTS: readonly AgentAction[] = ["workspace-write", "build", "test-run"];

// A token limit far below one model step's own input, so the first step spends past it and the build stops before its next.
const SMALL_LIMIT_TOKENS = 100;
const RAISED_LIMIT_TOKENS = 10_000_000;

// A fresh schedule per poll: Playwright drains the array it is given.
const slowPoll = (): number[] => [500, 1000, 2000];

// The model answers a request to "ask me" with a plain reply unless it is told to use the tool that ends a turn on a question.
const ASK_PROMPT = `I want a plugin, but I am not going to tell you what it should do yet. Do not guess and do not start building. Call the ${BUDDY_ASK_TOOL} tool to ask me what the plugin should do. Use the tool; do not write the question as your reply.`;
const ASK_REPLY = "Make it a plugin that shows a random compliment. Keep it tiny.";
const LOOKUP_PROMPT = "Run `ls /skills` in bash, then run `ls /examples` in bash as a second call, and then tell me what you found.";
// A build ends on failed checks only after the check command fails three times in a row, so the prompt asks for exactly
// that: one planted type error, three unchanged runs, and no repair in between.
const FAILING_CHECK_PROMPT = [
  "This is a test of the check command's failure report, so follow it literally.",
  'Step 1: write /work/main.ts containing exactly this one line: const count: number = "three";',
  "Step 2: run the check command. It will report a type error. That error is the point of the test: never edit main.ts after step 1 and never fix the error.",
  "Step 3: run the check command a second time, unchanged. Step 4: run it a third time, unchanged.",
  "Do not stop after the first or second run, and do not reply until the third has run.",
].join(" ");
// A plugin waits for approval only once its build output is current. Every write and every run that changes /work is
// already a snapshot, so the steps end on `build`; a `git commit` there would only answer "nothing to commit".
const PLUGIN_PROMPT = `Build a tiny plugin with the id ${BUDDY_SCRATCH_PREFIX}plugin that logs "ready" when it activates and asks for no capabilities. Read /skills/getting-started.md and /skills/manifest.md, write ${PLUGIN_MANIFEST_ENTRY} and main.ts in /work, run the check command until it passes, then run the build command. Then tell me it is ready.`;

// The rail entry in any state: the bare label, or the label and a state (what it is doing, or the count waiting).
const DEN_RAIL_NAME = new RegExp(`^(?:${RegExp.escape(DEN_RAIL_NAMES.idle)}|${RegExp.escape(DEN_RAIL_STATE_PREFIX)}.+)$`, "u");
const BELL_NAME = new RegExp(`^${RegExp.escape(NOTIFICATIONS_BELL_NAME)}`, "u");

/** The words the inbox row and the toast of a buddy notice about `sessionId` print, from the production mapper. */
async function noticeCopy(type: BuddyNoticeType, sessionId: BuddyBranchId): Promise<string> {
  const { userId } = await trpc.sessions.me.query();
  return rowCopy({ type, recipientUserId: userId, sessionId });
}

async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await waitForAppReady(page);
}

function denOf(page: Page): Locator {
  return page.getByRole("main", { name: contentRegionName(SECTION_LABELS.den), exact: true });
}

/** Open the Den through its rail entry, whatever the buddy is doing, and wait for its surface. */
async function openDen(page: Page): Promise<Locator> {
  await openApp(page);
  await page.getByRole("navigation", { name: PRIMARY_NAV_NAME }).getByRole("button", { name: DEN_RAIL_NAME }).click();
  const den = denOf(page);
  await expect(den).toBeVisible({ timeout: WAIT_SURFACE_MS });
  return den;
}

/** The question the buddy's last ask carries, read from the stored call's structured arguments. */
async function askedQuestion(sessionId: BuddyBranchId): Promise<string> {
  const transcript = await trpc.buddy.transcript.query({ sessionId });
  const ask = transcript.findLast((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  if (ask?.kind !== "tool") {
    throw new Error("e2e: the session holds no ask_user call");
  }
  return buddyAskArgumentsSchema.parse(parseJsonText(ask.arguments)).question;
}

/**
 * Watches for the toast of a notice from now on. It resolves true when the toast shows and false when it never does within
 * a build's budget, and it never rejects: a toast lives a few seconds, so the watch starts before the build, while the case
 * asserts the durable rows first and reads the answer last.
 */
function watchToast(page: Page, copy: string): Promise<boolean> {
  return noticeToast(page, { title: copy })
    .waitFor({ state: "visible", timeout: WAIT_BUDDY_BUILD_MS })
    .then(
      () => true,
      () => false,
    );
}

/** Wait for the session's build to end, then read the notice of `type` it raised. A build that ended another way fails with what it did. */
async function noticeAfterBuild(type: BuddyNoticeType, sessionId: BuddyBranchId): Promise<void> {
  await expect.poll(async () => (await activeBuddyBuilds()).length, { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).toBe(0);
  expect(await buddyNotice(type, sessionId), `no ${type} notice; the build left: ${await buddyOutcome(sessionId)}`).toBeDefined();
}

test("a build that ends on a question raises the notice, the notice opens the Den on the question, and a reply from the Den continues the session", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_BUDDY_TWO_BUILDS_MS);
  await using _rig = await buddyRig({ hatch: true });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}ask`);
  const copy = await noticeCopy("buddy-needs-input", session.id);

  await openApp(page);
  const toastShown = watchToast(page, copy);
  await sendToBuddy(session.id, ASK_PROMPT);

  await noticeAfterBuild("buddy-needs-input", session.id);
  await expect.poll(buddyActivity, { timeout: WAIT_UI_MS, intervals: slowPoll() }).toBe("asking");
  const question = await askedQuestion(session.id);
  expect(await toastShown, "the question raised a toast").toBe(true);

  await page.getByRole("button", { name: BELL_NAME }).click();
  const row = page.getByRole("dialog", { name: NOTIFICATIONS_BELL_NAME, exact: true }).getByRole("group", { name: copy, exact: true });
  await expect(row).toBeVisible({ timeout: WAIT_UI_MS });
  await row.getByRole("button", { name: ANSWER_BUDDY_QUESTION_NAME, exact: true }).click();

  const den = denOf(page);
  await expect(den.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(question, { timeout: WAIT_SURFACE_MS });

  await den.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true }).fill(ASK_REPLY);
  await den.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();
  await expect.poll(buddyActivity, { timeout: WAIT_UI_MS, intervals: slowPoll() }).not.toBe("asking");

  // The reply started the next build; its end is the proof the session went on rather than stopped on the question.
  await expect.poll(async () => (await activeBuddyBuilds()).length, { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).toBe(0);
  const transcript = await trpc.buddy.transcript.query({ sessionId: session.id });
  const askAt = transcript.findIndex((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  const replyAt = transcript.findLastIndex((entry) => entry.kind === "user" && entry.text === ASK_REPLY);
  expect(askAt).toBeGreaterThanOrEqual(0);
  expect(replyAt).toBeGreaterThan(askAt);
  expect(transcript.slice(replyAt + 1).some((entry) => entry.kind === "assistant")).toBe(true);
});

test("a build that spends its limit stops, the Den says so, and raising the limit in the Den resumes the same build", { tag: "@live" }, async ({ page }) => {
  test.setTimeout(CASE_BUDDY_TWO_BUILDS_MS);
  await using _rig = await buddyRig({ hatch: true });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}limit`);
  await trpc.buddy.setLimit.mutate({ sessionId: session.id, limit: { tokens: SMALL_LIMIT_TOKENS, usd: null } });
  await sendToBuddy(session.id, LOOKUP_PROMPT);

  await expect.poll(async () => (await trpc.buddy.companion.query()).stopped, { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).not.toBeNull();
  expect((await trpc.buddy.companion.query()).stopped).toEqual({ sessionId: session.id, kind: "reached" });
  const stoppedBuild = (await trpc.buddy.budget.query({ sessionId: session.id })).build;
  expect(stoppedBuild).not.toBeNull();
  const transcriptBefore = (await trpc.buddy.transcript.query({ sessionId: session.id })).length;

  const den = await openDen(page);
  await den.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  // Changes states the stop and, when the build weighed one, the estimate, exactly as the Workshop composes it; the
  // chip word for the state lives on the session's list row, not in the content.
  const stoppedEstimate = (await latestBuddyBuild(session.id))?.result?.limitEstimate ?? null;
  const cappedLine = den.getByText(workshopCappedStatus(stoppedEstimate), { exact: true });
  await expect(cappedLine).toBeVisible({ timeout: WAIT_SURFACE_MS });

  // The number field's input is a text box (it takes a formatted number, so it is no spinbutton); the form is named.
  const limit = den.getByRole("form", { name: WORKSHOP_BUDGET_HEADING, exact: true });
  const tokens = limit.getByRole("textbox", { name: WORKSHOP_LIMIT_TOKENS_NAME, exact: true });
  await tokens.fill(String(RAISED_LIMIT_TOKENS));
  await tokens.blur();
  await limit.getByRole("button", { name: WORKSHOP_LIMIT_SAVE, exact: true }).click();

  // The raise queued a second workload that continues the first build, so the build is the same one and its record grows.
  // Counted per session: a build's row outlives its buddy's delete, so the earlier cases' builds are still listed.
  await expect.poll(async () => (await buddyBuilds(session.id)).length, { timeout: WAIT_UI_MS, intervals: slowPoll() }).toBe(2);
  expect((await latestBuddyBuild(session.id))?.params.resumes).toBe(stoppedBuild?.workloadId);
  await expect.poll(async () => (await activeBuddyBuilds()).length, { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).toBe(0);
  expect((await trpc.buddy.budget.query({ sessionId: session.id })).build?.workloadId).toBe(stoppedBuild?.workloadId);
  expect((await trpc.buddy.transcript.query({ sessionId: session.id })).length).toBeGreaterThan(transcriptBefore);

  expect((await trpc.buddy.companion.query()).stopped).toBeNull();
  await expect(cappedLine).toHaveCount(0);
});

// A build that ends `failed-checks` has an empty reply, so the console closes on the checker's own output. The case
// proves the host ended the build on a failed check first, so a model that never fails one fails it for the right reason.
test("a build that ends on failed checks shows the checker's output in the Den", { tag: "@live" }, async ({ page }) => {
  test.setTimeout(CASE_BUDDY_BUILD_MS);
  await using _rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}checks`);
  await sendToBuddy(session.id, FAILING_CHECK_PROMPT);

  await expect
    .poll(async () => (await latestBuddyBuild(session.id))?.result?.end, { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() })
    .toBe("failed-checks");
  const output = (await latestBuddyBuild(session.id))?.result?.failedCheck?.output;
  expect(output).toBeTruthy();

  const den = await openDen(page);
  await expect(den.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(output ?? "", { timeout: WAIT_SURFACE_MS });
});

test("a build that writes a plugin raises the waiting notice, lands in the Den inbox, and its review shows the diff", { tag: "@live" }, async ({ page }) => {
  test.setTimeout(CASE_BUDDY_BUILD_MS);
  await using _rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}plugin`);
  const copy = await noticeCopy("buddy-proposal-waiting", session.id);

  await openApp(page);
  const toastShown = watchToast(page, copy);
  await sendToBuddy(session.id, PLUGIN_PROMPT);

  await noticeAfterBuild("buddy-proposal-waiting", session.id);
  expect((await trpc.buddy.listProposals.query()).map((waiting) => waiting.id)).toContain(session.id);
  const { plugin } = await trpc.buddy.reviewSession.query({ sessionId: session.id });
  expect(plugin).not.toBeNull();
  expect(await toastShown, "the waiting change raised a toast").toBe(true);

  const den = await openDen(page);
  // The waiting change is a row in the Den's LIST panel; picking it opens that session's Changes with the approval in view.
  await page
    .getByRole("region", { name: SECTION_LABELS.den, exact: true })
    .getByRole("button", { name: denReviewProposalName(session.name), exact: true })
    .click();

  const title = buddyProposalTitle(plugin?.review.manifest.name ?? "", plugin?.review.manifest.version ?? "", plugin?.review.installed?.version ?? null);
  const review = den.getByRole("group", { name: title, exact: true });
  await expect(review).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(review.getByText(BUDDY_FILES_HEADING, { exact: true })).toBeVisible();
  await expect(review.getByText(BUDDY_DIFF_BASE_LINE[plugin?.diffBase ?? "empty"], { exact: true })).toBeVisible();
  const files = plugin?.files ?? [];
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    await expect(review.getByText(`${file.path} · ${BUDDY_FILE_CHANGE_LABEL[file.change]}`, { exact: true })).toBeVisible();
  }
  // The diff itself: the first line of a file the plugin added appears as a line of the review, read from the stored file.
  const added = files.find((file) => file.change === "added" && file.after !== null && file.after.trim() !== "");
  expect(added).toBeDefined();
  const firstLine = added?.after?.split("\n").find((line) => line.trim() !== "") ?? "";
  await expect(review).toContainText(firstLine.trim());
});

test("hatching through the Den's hatch popup with the soul switch on gives the buddy a name the Den shows", { tag: "@live" }, async ({ page }) => {
  test.setTimeout(CASE_BUDDY_BUILD_MS);
  await using rig = await buddyRig({ hatch: false });

  // The hatch prompt is the product's first door to the Den form: it covers the app until it is answered.
  await openApp(page);
  const meet = page.getByRole("dialog", { name: CONFIG_CATALOG.buddy.meet.label, exact: true });
  await expect(meet).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await meet.getByRole("button", { name: HATCH_PROMPT_HATCH, exact: true }).click();
  const den = denOf(page);
  await expect(den.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible({ timeout: WAIT_SURFACE_MS });
  // The Den offers one Hatch control; the hatch is chosen in the popup it opens.
  await den.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();
  const popup = page.getByRole("dialog", { name: HATCH_POPUP_TITLE, exact: true });
  await expect(popup).toBeVisible({ timeout: WAIT_SURFACE_MS });

  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  const listbox = page.getByRole("listbox");
  await expect(listbox).toBeVisible();
  await listbox.getByRole("option", { name: new RegExp(RegExp.escape(rig.connectionLabel), "u") }).click();
  await expect(listbox).toBeHidden();
  // The soul switch is one of the popup's folded choices: a hatch is a surprise unless the user asks to choose.
  await popup.getByRole("button", { name: HATCH_MORE_CHOICES_ACTION, exact: true }).click();
  await expect(popup.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true })).toBeChecked();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();

  // The popup closes before the hatch is sent, so the cocoon plays in the Den, in view, rather than behind the form.
  await expect(popup).toHaveCount(0);
  const cocoon = den.locator('[data-slot="sprite"][data-pose="hatch"]');
  await expect(cocoon).toBeVisible({ timeout: WAIT_UI_MS });
  await expect(cocoon).toBeInViewport({ timeout: WAIT_UI_MS });

  // The hatch left the name empty, so the only way the buddy holds one is that its model wrote it at the hatch.
  await expect
    .poll(async () => (await trpc.buddy.companion.query().catch(() => null))?.name ?? null, { timeout: WAIT_LIVE_TURN_MS, intervals: slowPoll() })
    .not.toBeNull();
  const { name } = await trpc.buddy.companion.query();
  expect(name).toBeTruthy();

  // The familiar's name plate lives in the Den's details pane; a fresh hatch has no session, so the content shows its
  // empty state until one starts.
  await den.getByRole("button", { name: DEN_NEW_SESSION_ACTION, exact: true }).click();
  const details = page.getByRole("complementary", { name: contextPaneLabel(SECTION_LABELS.den), exact: true });
  await expect(details.getByRole("heading", { level: 2, name: name ?? "", exact: true })).toBeVisible({ timeout: WAIT_SURFACE_MS });
});
