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
// The live engine must serve a model that makes tool calls; the run names its address and its lane. Run:
//   E2E_LIVE=1 E2E_LOCAL_ENGINE_URL=http://127.0.0.1:<port>/v1 E2E_LOCAL_ENGINE_MODEL=<lane> pnpm e2e tests/e2e/live-buddy.spec.ts
// Skipped without E2E_LIVE=1 (`playwright.config.ts` drops `@live`).

import type { AutomationActionType } from "@orb/contracts/automation";
import { ruleActsLine } from "@orb/contracts/automation";
import { BUDDY_ASK_TOOL, buddyAskArgumentsSchema } from "@orb/contracts/buddy";
import { characterHandleSchema } from "@orb/contracts/character";
import type { AgentAction } from "@orb/contracts/identity";
import { PLUGIN_MANIFEST_ENTRY, pluginSlugSchema } from "@orb/contracts/plugin";
import type { CatalogGroup } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogLeavesOf } from "@orb/contracts/settings-catalog";
import type { AutomationRuleId, BuddyBranchId, ChatId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { noticeToast, SECTION_LABELS } from "@orb/testkit/ct";
import { engineRunningLanes, engineSwapSpoiling } from "@orb/tooling/floor/http/local-engine";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_CHAT_LOG_NAME,
  DEN_HATCH_ACTION,
  DEN_HATCH_TITLE,
  DEN_LOG_NAME,
  DEN_NEW_SESSION_ACTION,
  DEN_PROMPT_NAME,
  DEN_RULE_FIRES_LIST_NAME,
  DEN_RULE_FIRES_TAB,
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
import { BUDDY_DIFF_BASE_LINE, BUDDY_FILES_HEADING, BUDDY_INSTALL_ENABLE_NAME, buddyProposalTitle } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import { buddyCardApplyName } from "#client/lib/buddy-card-names.ts";
import { BUDDY_FILE_CHANGE_LABEL } from "#client/lib/buddy-names.ts";
import { contextPaneLabel } from "#client/lib/context-pane-names.ts";
import type { BuddyNoticeType, BuddyRig } from "./support/buddy.ts";
import {
  activeBuddyBuilds,
  BUDDY_SCRATCH_PREFIX,
  buddyActivity,
  buddyBuilds,
  buddyNotice,
  buddyOutcome,
  buddyRig,
  buildsPhase,
  denOf,
  latestBuddyBuild,
  openDen,
  scorecardArm,
  sendToBuddy,
  startBuddySession,
} from "./support/buddy.ts";
import { openChatByTitle, waitForAppReady } from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { BUDDY_PHONE_PROJECT, E2E_RUN_TOKEN, localEngineBaseUrl } from "./support/modes.ts";
import { runIds, runName } from "./support/run-names.ts";
import {
  CASE_BUDDY_BUILD_MS,
  CASE_BUDDY_TWO_BUILDS_MS,
  CASE_LIVE_FOLLOW_UP_MS,
  slowPoll,
  WAIT_BUDDY_BUILD_MS,
  WAIT_LIVE_TURN_MS,
  WAIT_ROUND_TRIP_MS,
  WAIT_SURFACE_MS,
  WAIT_UI_MS,
} from "./support/timeouts.ts";
import type { TrpcClientOutput } from "./support/trpc.ts";
import { deleteChat, getUserSettings, mintFreshCharacter, removeCharacter, startGroupChat, trpc, updateSettingsSection } from "./support/trpc.ts";

// What a buddy that writes needs approved: its files, its checks and its test runs. A buddy that only reads and asks needs none.
const BUILD_GRANTS: readonly AgentAction[] = ["workspace-write", "build", "test-run"];

// A token limit far below one model step's own input, so the first step spends past it and the build stops before its next.
const SMALL_LIMIT_TOKENS = 100;
const RAISED_LIMIT_TOKENS = 10_000_000;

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
const pluginPrompt = (id: string): string =>
  `Build a tiny plugin with the id ${id} that logs "ready" when it activates and asks for no capabilities. Read /skills/getting-started.md and /skills/manifest.md, write ${PLUGIN_MANIFEST_ENTRY} and main.ts in /work, run the check command until it passes, then run the build command. Then tell me it is ready.`;
const PLUGIN_PROMPT = pluginPrompt(`${BUDDY_SCRATCH_PREFIX}plugin`);

// The bell in any state: the control's name, then whatever unread count it carries.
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

// ── 4548: the per-model scorecard ───────────────────────────────────────────────────────────────────
// The fixed task set is the three cases that follow the five above, each with a host-fact verdict. A case stamps ONE
// row once its facts hold, so a run's own output carries its scoreboard: `<model> | <task> | pass`. A case that fails
// stamps nothing, and that absence is its row: the task did not pass on that model. The arm comes from
// `E2E_BUDDY_SCORECARD_MODEL` (`scorecardArm` in support/buddy.ts), so a model or prompt change is measured by
// re-running the same three cases under the new id and comparing the receipt with the last one.
const SCORECARD_ANNOTATION = "buddy-scorecard";

/** The fixed task set, as the one tuple every row's task name is derived from. */
const SCORECARD_TASKS = ["find-and-change-a-setting", "author-a-rule-that-fires", "build-a-plugin-that-installs-and-runs"] as const;

/** One fixed task of the scorecard's set. */
type ScorecardTask = (typeof SCORECARD_TASKS)[number];

const PHONE_SKIP = "the scorecard measures models, not devices; the phone lane's live journey is the five cases above";

function stampScorecard(rig: BuddyRig, task: ScorecardTask): void {
  test.info().annotations.push({ type: SCORECARD_ANNOTATION, description: `${rig.model} | ${task} | pass` });
}

/** The words the settings page shows for a setting, which title its approval card — the same catalog walk the card
 *  does (`userSettingLabel` in buddy-proposal-card.tsx), so the name asserted here is the name it renders. */
function settingLabel(section: string, key: string): string {
  const found = catalogLeavesOf(CONFIG_CATALOG, { section, key })[0];
  const groups: Readonly<Record<string, CatalogGroup>> = CONFIG_CATALOG;
  const leaf = found === undefined ? undefined : groups[found.group]?.[found.sub]?.settings?.[found.setting];
  if (leaf === undefined) {
    throw new Error(`the settings catalog holds no row for ${section}.${key}`);
  }
  return leaf.label;
}

type DraftCard = TrpcClientOutput<"buddy.reviewDrafts">["drafts"][number];
type SettingsCard = Extract<DraftCard, { readonly kind: "settings" }>;
type RuleCard = Extract<DraftCard, { readonly kind: "rule" }>;

/** The waiting settings draft that would set `section.key` to `value`, or `undefined` while none is waiting. */
async function waitingSettingsDraft(section: string, key: string, value: boolean): Promise<SettingsCard | undefined> {
  const { drafts } = await trpc.buddy.reviewDrafts.query();
  return drafts.find(
    (card): card is SettingsCard =>
      card.kind === "settings" && card.view.some((change) => change.section === section && change.key === key && change.after === value),
  );
}

/** The waiting rule draft for `chatId` that carries `arm`, or `undefined` while none is waiting. */
async function waitingRuleDraft(chatId: ChatId, arm: AutomationActionType): Promise<RuleCard | undefined> {
  const { drafts } = await trpc.buddy.reviewDrafts.query();
  return drafts.find(
    (card): card is RuleCard => card.kind === "rule" && card.view.chatId === chatId && card.view.actions.some((action) => action.type === arm),
  );
}

type BuddyTranscriptEntry = Awaited<ReturnType<typeof trpc.buddy.transcript.query>>[number];

/** The calls a transcript records, printed one per line. A failed call's own answer is the only place the host says why
 *  it refused, so a live case that times out prints it. Both transcript reads use this one shape. */
function callLines(transcript: readonly BuddyTranscriptEntry[]): string[] {
  return transcript.flatMap((entry) => {
    if (entry.kind === "assistant") {
      return entry.calls.map((call) => `${call.name}(${call.arguments.slice(0, 300)})`);
    }
    return entry.kind === "tool" ? [`${entry.name}${entry.isError ? ` REFUSED: ${entry.result.slice(0, 800)}` : ""}`] : [];
  });
}

/** What the HOST recorded of the familiar's chat turn: the tool calls it made and the drafts now waiting. A live case
 *  that times out says this, never only that a predicate stayed false. The familiar's prose is not read: it is the
 *  thing under test, and only a host fact may decide the case. */
async function whatTheFamiliarDid(): Promise<string> {
  const { drafts, issues } = await trpc.buddy.reviewDrafts.query();
  const calls = callLines(await trpc.buddy.chatTranscript.query());
  const waiting = drafts.map((card) => `${card.kind} ${JSON.stringify(card.view).slice(0, 400)}`);
  return `waiting drafts: ${waiting.length === 0 ? "none" : waiting.join(" | ")}; issues: ${issues.join(" | ") || "none"}; calls: ${calls.join(" | ") || "none"}`;
}

/** What the HOST recorded of `sessionId`'s BUILD: its steps and the calls it made, read from the session's own
 *  transcript (`buddy.transcript`). A build's calls are never in `buddy.chatTranscript` — that read answers the chat
 *  turn's transcript, so a diagnosis taken from it said `calls: none` about a build that had made twenty. */
async function whatTheBuildDid(sessionId: BuddyBranchId): Promise<string> {
  const transcript = await trpc.buddy.transcript.query({ sessionId });
  const calls = callLines(transcript);
  return `build steps: ${String(transcript.length)}; calls: ${calls.join(" | ") || "none"}`;
}

/** How many calls the session's BUILD transcript records. Read separately from {@link whatTheBuildDid} so a case can
 *  fail when calls exist and the diagnosis says none — the regression that read the chat turn instead. */
async function buildCallCount(sessionId: BuddyBranchId): Promise<number> {
  const transcript = await trpc.buddy.transcript.query({ sessionId });
  return transcript.flatMap((entry) => (entry.kind === "assistant" ? entry.calls : [])).length;
}

/** Open the Den's chat area — where every chat-area draft waits — and return the card titled `title`. */
async function openDenDraft(page: Page, title: string): Promise<Locator> {
  const den = await openDen(page);
  await page.getByRole("region", { name: SECTION_LABELS.den, exact: true }).getByRole("button", { name: DEN_CHAT_LOG_NAME, exact: true }).click();
  const card = den.getByRole("group", { name: title, exact: true });
  await expect(card).toBeVisible({ timeout: WAIT_SURFACE_MS });
  return card;
}

/** The live chat turn that must leave a waiting settings draft: one named setting, asked for by what it does. */
const SETTING_PROMPT = [
  "Turn on the setting that makes my chats offer me a few numbered choices at the end of a reply, so I can click one.",
  "Find it in my own settings and draft the change for me to approve.",
  "Draft the change; do not only tell me where the setting is, and do not ask me which setting I mean.",
].join(" ");

/** The live chat turn that must leave a waiting rule draft: one room, one intent. The room already holds a rule so the
 *  familiar can learn the room's id from `find_rules`, and the existing rule is named so a tune cannot pass for a new one.
 *  The deck is `openerChips`'s own shipped preset, named the way the rules page names it: the model may mint that preset
 *  or hand-write the same rule, and the case accepts either. */
const rulePrompt = (room: string): string =>
  [
    `In my room named "${room}" I want a rule: every time I open that room, show a few quick-reply chips — "Continue.", "Time skip — later that day.", "New scene." — that seed my composer, so I can edit one before sending it.`,
    "That room already has a rule in it; leave that rule alone.",
    "Find the room's rules so you have the room's id, then draft the rule for me to approve. Draft it now; do not just describe it.",
  ].join(" ");

/** The question the buddy's newest ask call carries, read from the call's structured arguments. An open question has no
 *  tool entry yet (D370): the call is the record of it. */
async function askedQuestion(sessionId: BuddyBranchId): Promise<string> {
  const transcript = await trpc.buddy.transcript.query({ sessionId });
  const ask = transcript.flatMap((entry) => (entry.kind === "assistant" ? entry.calls : [])).findLast((call) => call.name === BUDDY_ASK_TOOL);
  if (ask === undefined) {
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

/** The outcome a case reports when its build is still running at the wait budget — a slow live engine, never a model
 *  verdict. `buddy-journey`'s tape rule is the same posture: a case with no verdict is skipped under a name, not failed. */
const BUDDY_BUILD_STILL_RUNNING = "buddy-build-still-running";

/** The outcome a case reports when the engine stopped serving the lane it pinned: another lane is resident in its place,
 *  so a turn that timed out may have been evicted rather than refused. A distinct name, like
 *  {@link BUDDY_BUILD_STILL_RUNNING}, so a swap is never counted as a model verdict. */
const BUDDY_ENGINE_SWAPPED = "buddy-engine-swapped";

/**
 * Skip the case when the engine stopped serving the lane this rig pinned, and return otherwise — including when the
 * engine did not answer, because a probe that cannot tell must leave the failure the case actually saw to be reported.
 * The rule itself is {@link engineSwapSpoiling}'s, proved by `tests/tooling/floor/http/local-engine.test.ts`.
 */
async function skipIfEngineSwapped(rig: BuddyRig, what: string): Promise<void> {
  if (rig.engineLane === null) {
    return;
  }
  const spoiled = engineSwapSpoiling(rig.engineLane, await engineRunningLanes(localEngineBaseUrl()));
  if (spoiled === null) {
    return;
  }
  const why = `${BUDDY_ENGINE_SWAPPED}: ${what}; the engine reports ${spoiled} and ${rig.engineLane} is not resident`;
  test.info().annotations.push({ type: BUDDY_ENGINE_SWAPPED, description: why });
  test.skip(true, why);
}

/**
 * Wait for the session's build to end, then read the notice of `type` it raised.
 *
 * NO CASE BUDGET IS PROPORTIONAL TO THE BUILD'S CAP: a live build is bounded by `LOOP_STEPS_MAX` model steps, each
 * with the provider's own deadline, so a legitimate build can outlast any whole-case allowance. A build still alive at
 * this budget is therefore reported under its own name and skips the case — a red here must mean the model did not do
 * the thing, and the build's own transcript rides the skip reason so a still-running run still leaves a cause.
 */
async function noticeAfterBuild(rig: BuddyRig, type: BuddyNoticeType, sessionId: BuddyBranchId): Promise<void> {
  // A send returns its build's ref before the row is necessarily listed, so a wait that reads "no ACTIVE build" is
  // true for a build that has not been listed yet — the case would then judge a notice the build never had a chance
  // to raise (4588's first live run returned this wait in 317 ms). The wait therefore needs a row to exist AND settle:
  // absent is "not yet", never "done".
  const ended = await expect
    .poll(async () => (await buildsPhase(sessionId)) === "ended", { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() })
    .toBe(true)
    .then(
      () => true,
      () => false,
    );
  if (!ended) {
    const phase = await buildsPhase(sessionId);
    // A build that has since ended was not slow: the poll failed for some other reason, and that is the failure to
    // report. A liveness read that throws here propagates as itself.
    if (phase === "ended") {
      throw new Error(`the build ended, but its liveness read never settled to zero within ${String(WAIT_BUDDY_BUILD_MS)}ms`);
    }
    // A row the list never showed, though the send returned its ref, is a read or visibility failure — never a slow
    // model, and never a skip that would hide it.
    if (phase === "absent") {
      throw new Error(`e2e: no build row was listed for ${sessionId} within ${String(WAIT_BUDDY_BUILD_MS)}ms, though its send returned a workload ref`);
    }
    // A build the engine swapped out was not slow and did not fail: it lost its lane mid-run. Name that and skip.
    await skipIfEngineSwapped(rig, `the build was still running at the ${String(WAIT_BUDDY_BUILD_MS)}ms budget`);
    // 4588 — a build that made calls may never be diagnosed as `calls: none`: that string means the helper read the chat
    // turn's transcript, and this run must red on it rather than skip with the wrong cause. The count is read FIRST
    // because a live transcript only grows: a later diagnosis read sees at least these calls.
    const madeCalls = await buildCallCount(sessionId);
    const why = `${BUDDY_BUILD_STILL_RUNNING}: the build was still running at the ${String(WAIT_BUDDY_BUILD_MS)}ms budget; ${await whatTheBuildDid(sessionId)}`;
    if (madeCalls > 0 && why.includes("calls: none")) {
      throw new Error(`e2e: the build made calls, but its diagnosis says none (4588): ${why}`);
    }
    test.info().annotations.push({ type: BUDDY_BUILD_STILL_RUNNING, description: why });
    test.skip(true, why);
  }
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

  // The ask holds its build open (D370): the notice is raised while the build still runs, so the case waits on the
  // notice and the asking state, never on the build ending.
  await expect.poll(async () => await buddyNotice("buddy-needs-input", session.id), { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).toBeDefined();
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

  // The reply answered the question the build was holding: the same build resumed and ended, one workload row.
  await expect.poll(async () => (await activeBuddyBuilds()).length, { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).toBe(0);
  expect(await buddyBuilds(session.id)).toHaveLength(1);
  const transcript = await trpc.buddy.transcript.query({ sessionId: session.id });
  const answeredAt = transcript.findLastIndex((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  expect(answeredAt).toBeGreaterThanOrEqual(0);
  const answered = transcript[answeredAt];
  expect(JSON.parse(answered?.kind === "tool" ? answered.result : "null")).toStrictEqual({ answer: ASK_REPLY });
  expect(transcript.slice(answeredAt + 1).some((entry) => entry.kind === "assistant")).toBe(true);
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
  await using rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}plugin`);
  const copy = await noticeCopy("buddy-proposal-waiting", session.id);

  await openApp(page);
  const toastShown = watchToast(page, copy);
  await sendToBuddy(session.id, PLUGIN_PROMPT);

  await noticeAfterBuild(rig, "buddy-proposal-waiting", session.id);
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

// ── The scorecard's three fixed tasks ───────────────────────────────────────────────────────
// Every case waits on a host fact and never reads model prose: the setting's stored value, the rule's stored row and
// its fire rows, the plugin's own row and its log ring. A model that talks about the change instead of making it leaves
// no host fact and the case fails, which is exactly what its scorecard row must say.

/** The task 4546 measures: a setting found by what it does, drafted, and applied from the Den. */
test("the familiar finds a setting by its effect and the draft it leaves, applied in the Den, changes the stored value", { tag: "@live" }, async ({ page }) => {
  test.skip(test.info().project.name === BUDDY_PHONE_PROJECT, PHONE_SKIP);
  test.setTimeout(CASE_LIVE_FOLLOW_UP_MS);
  const { config } = await getUserSettings();
  const prior = config.chat.offerChoices;
  // The case's subject is a FLIP, so it starts from the other value: a shared dev database may hold either.
  await updateSettingsSection("chat", { offerChoices: false });
  try {
    await using rig = await buddyRig({ hatch: true, grants: ["settings"], ...scorecardArm() });
    await trpc.buddy.chat.mutate({ text: SETTING_PROMPT });

    const drafted = await expect
      .poll(async () => (await waitingSettingsDraft("chat", "offerChoices", true)) !== undefined, { timeout: WAIT_LIVE_TURN_MS, intervals: slowPoll() })
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    if (!drafted) {
      // A live case that fails must say what the host saw, never only that a predicate stayed false.
      await skipIfEngineSwapped(rig, `no settings draft after ${String(WAIT_LIVE_TURN_MS)}ms`);
      throw new Error(`e2e: no settings draft for chat.offerChoices after ${String(WAIT_LIVE_TURN_MS)}ms. ${await whatTheFamiliarDid()}`);
    }
    const label = settingLabel("chat", "offerChoices");
    const card = await openDenDraft(page, label);
    await card.getByRole("button", { name: buddyCardApplyName(label), exact: true }).click();

    await expect.poll(async () => (await getUserSettings()).config.chat.offerChoices, { timeout: WAIT_ROUND_TRIP_MS, intervals: slowPoll() }).toBe(true);
    stampScorecard(rig, "find-and-change-a-setting");
  } finally {
    await updateSettingsSection("chat", { offerChoices: prior });
  }
});

/** The task 4547 measures: a NEW opener rule for one room, authored through the familiar, applied, fired there, and
 *  stopped by the kill switch. The room starts with an enabled user rule of its own — the familiar's `find_rules` can
 *  only learn a room's id from a rule it hosts — and that rule is the positive control: it fires on the same opens the
 *  buddy's rule does, so after the kill switch a silent open is proved to have reached the engine. */
test("the familiar authors an opener rule for a room, it fires there, and the kill switch stops it while the room's own rule stays on", {
  tag: "@live",
}, async ({ page }) => {
  test.skip(test.info().project.name === BUDDY_PHONE_PROJECT, PHONE_SKIP);
  test.setTimeout(CASE_LIVE_FOLLOW_UP_MS);
  const ids = runIds();
  const room = runName("deck-room");
  const characterId = await mintFreshCharacter(characterHandleSchema.parse(runName("deck")), "Card Keeper", "The keeper sets a worn deck on the table.");
  let chatId: ChatId | undefined;
  try {
    const chat = await startGroupChat({ characterIds: [characterId], title: room });
    chatId = chat.id;
    const seeded = await trpc.automation.createRule.mutate({
      chatId: chat.id,
      creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
      timeZone: UTC_TIME_ZONE,
      name: "Note the visit",
      description: "A rule this case plants so the familiar can learn the room's id from find_rules.",
      trigger: { bus: "chat", type: "chatOpened" },
      actions: [{ type: "set_variable", scope: "chat", key: "visits", op: "set", value: "1" }],
    });
    // A rule is born switched off; this one is the case's control, so it is on before the buddy's exists.
    await trpc.automation.setRuleEnabled.mutate({ ruleId: seeded.id, enabled: true });

    await using rig = await buddyRig({ hatch: true, grants: ["propose"], ...scorecardArm() });
    await trpc.buddy.chat.mutate({ text: rulePrompt(room) });
    const drafted = await expect
      .poll(async () => (await waitingRuleDraft(chat.id, "surface_quick_reply")) !== undefined, { timeout: WAIT_LIVE_TURN_MS, intervals: slowPoll() })
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    if (!drafted) {
      // A live case that fails must say what the host saw, never only that false was not true.
      await skipIfEngineSwapped(rig, `no quick-reply rule draft after ${String(WAIT_LIVE_TURN_MS)}ms`);
      throw new Error(`e2e: no quick-reply rule draft for ${chat.id}. ${await whatTheFamiliarDid()}`);
    }
    const draft = await waitingRuleDraft(chat.id, "surface_quick_reply");
    if (draft === undefined) {
      throw new Error("e2e: the waiting rule draft disappeared between the poll and the read");
    }
    const title = ruleActsLine(draft.view);
    const card = await openDenDraft(page, title);
    await card.getByRole("button", { name: buddyCardApplyName(title), exact: true }).click();

    // The apply mints the rule and switches it on; the room now holds the user's rule and the familiar's.
    await expect
      .poll(async () => (await trpc.automation.listRules.query({ chatId: chat.id })).filter((rule) => rule.origin === "buddy").length, {
        timeout: WAIT_ROUND_TRIP_MS,
        intervals: slowPoll(),
      })
      .toBe(1);
    const rules = await trpc.automation.listRules.query({ chatId: chat.id });
    const authored = rules.find((rule) => rule.origin === "buddy");
    if (authored === undefined) {
      throw new Error("e2e: the applied rule is not in the room's rule list");
    }
    expect(authored.enabled, "applying the card is what switches the rule on").toBe(true);
    expect(authored.trigger.type).toBe("chatOpened");
    expect(rules.find((rule) => rule.id === seeded.id)?.enabled).toBe(true);

    const firedCount = async (ruleId: AutomationRuleId): Promise<number> =>
      (await trpc.automation.listFires.query({ ruleId })).filter((fire) => fire.outcome === "fired").length;

    // Open the room: the chat stream's attach is the `chatOpened` the tap drives, and both rules fire on it.
    await openChatByTitle(page, room);
    await expect.poll(async () => await firedCount(seeded.id), { timeout: WAIT_LIVE_TURN_MS, intervals: slowPoll() }).toBeGreaterThan(0);
    await expect.poll(async () => await firedCount(authored.id), { timeout: WAIT_LIVE_TURN_MS, intervals: slowPoll() }).toBeGreaterThan(0);

    // 4601 — the rule's OWN stored choices are the host fact this case owns. Their rendering is the client's, proved
    // deterministically by `chat-controls-band-chip-reach.ct.tsx` (it routes an automation frame); here the live band's
    // room subscribes a beat after the chat stream's attach fires `chatOpened`, and that bus event has no replay, so a
    // re-open adds another fire but never the missed frame — a race no retry can win, and one the stored row already
    // answers: a rule that fired with no choices surfaced nothing.
    const quickReply = authored.actions.find((action) => action.type === "surface_quick_reply");
    const chips = quickReply?.type === "surface_quick_reply" ? quickReply.choices : [];
    expect(chips.length, "the applied rule carries the quick-reply choices it was asked for").toBeGreaterThan(0);

    // 4573 — the same fire, where the familiar lives. The Den reads the host's durable ledger, never the
    // transcript, so the row names the rule at its stored name and says its effect from the rule's own arms.
    await openDen(page);
    await page.locator('[data-slot="context-bracket"]').getByRole("tab", { name: DEN_RULE_FIRES_TAB, exact: true }).click();
    const fireList = page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true });
    const fireRow = fireList.getByRole("listitem").filter({ hasText: authored.name }).first();
    await expect(fireRow).toBeVisible({ timeout: WAIT_SURFACE_MS });
    await expect(fireRow.getByText("Fired", { exact: true })).toBeVisible();
    await expect(fireRow).toContainText(ruleActsLine(authored));

    // The kill switch turns off exactly the familiar's rules: the room's own rule stays on.
    const buddyFiresBefore = await firedCount(authored.id);
    expect((await trpc.automation.disableBuddyRules.mutate()).disabled).toBeGreaterThan(0);
    const afterKill = await trpc.automation.listRules.query({ chatId: chat.id });
    expect(afterKill.find((rule) => rule.id === authored.id)?.enabled).toBe(false);
    expect(afterKill.find((rule) => rule.id === seeded.id)?.enabled).toBe(true);

    // Re-open once more. The control rule's fire is the proof this attach reached the engine, so the familiar's
    // unchanged count is a real silence, not an open that never happened.
    const controlBefore = await firedCount(seeded.id);
    await openChatByTitle(page, room);
    await expect.poll(async () => await firedCount(seeded.id), { timeout: WAIT_LIVE_TURN_MS, intervals: slowPoll() }).toBeGreaterThan(controlBefore);
    expect(await firedCount(authored.id)).toBe(buddyFiresBefore);
    stampScorecard(rig, "author-a-rule-that-fires");
  } finally {
    if (chatId !== undefined) {
      await deleteChat(chatId);
    }
    await removeCharacter(characterId);
  }
});

/** The task 4548 measures: a plugin the familiar builds, installed and enabled from the Den's review, that then
 *  activates and writes its own activation line into its log ring. */
test("a plugin the familiar builds installs and enables from its Den review, then activates and logs", { tag: "@live" }, async ({ page }) => {
  test.skip(test.info().project.name === BUDDY_PHONE_PROJECT, PHONE_SKIP);
  test.setTimeout(CASE_BUDDY_BUILD_MS);
  // A plugin's id is its install key, and the manifest check admits `[a-z0-9][a-z0-9-]{1,19}` — twenty characters at
  // most. The run token is far longer, so only its tail rides: the tail is this run's, and it keeps the row apart from
  // every earlier run's. The id is parsed against that grammar here, so a prompt that asks for an impossible one fails
  // the case before a model ever reads it.
  const pluginId = `e2e-${E2E_RUN_TOKEN.slice(-8)}`;
  pluginSlugSchema.parse(pluginId);
  await using rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS, ...scorecardArm() });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}install`);
  await sendToBuddy(session.id, pluginPrompt(pluginId));

  await noticeAfterBuild(rig, "buddy-proposal-waiting", session.id);
  // 4588 — the diagnosis this case would print must be the BUILD's transcript, and reading the chat turn's instead is the
  // regression: the build's calls live in `buddy.transcript`, so a chat read answered `calls: none` for a build that had
  // made twenty. The build has ended here; a lag between the workload row and the transcript's last write is polled, and
  // the helper's own output is the second half — it must never print the words the chat read printed.
  await expect.poll(async () => buildCallCount(session.id), { timeout: WAIT_UI_MS, intervals: slowPoll() }).toBeGreaterThan(0);
  expect(await whatTheBuildDid(session.id), "the diagnosis reads the build's transcript, not the chat turn's").not.toContain("calls: none");
  const { plugin } = await trpc.buddy.reviewSession.query({ sessionId: session.id });
  expect(plugin, "the build left a plugin review").not.toBeNull();

  const den = await openDen(page);
  await page
    .getByRole("region", { name: SECTION_LABELS.den, exact: true })
    .getByRole("button", { name: denReviewProposalName(session.name), exact: true })
    .click();
  const title = buddyProposalTitle(plugin?.review.manifest.name ?? "", plugin?.review.manifest.version ?? "", plugin?.review.installed?.version ?? null);
  const review = den.getByRole("group", { name: title, exact: true });
  await expect(review).toBeVisible({ timeout: WAIT_SURFACE_MS });

  // The review's manifest id is the host's record of what the builder wrote — the id the install mints the row under.
  // The prompt's id is only a wish: a model may name the plugin its own way, so the row is looked up by the review's.
  // That id still has to be one the manifest pattern (the install funnel's own grammar) admits; one it refuses would
  // red this case for the instrument's reason, not the model's.
  const builtId = plugin?.review.manifest.id ?? "";
  if (builtId === "") {
    throw new Error("e2e: the plugin review names no manifest id");
  }
  expect(pluginSlugSchema.safeParse(builtId).success, `the built plugin's id "${builtId}" must match the manifest pattern`).toBe(true);

  const installResponse = page.waitForResponse((answer) => answer.url().includes("/api/trpc/buddy.installSession"));
  await review.getByRole("button", { name: BUDDY_INSTALL_ENABLE_NAME, exact: true }).click();
  const response = await installResponse;
  // A refusal is the install's answer too: a live case that only waits for a row would hide the host's reason.
  if (!response.ok()) {
    throw new Error(`e2e: the Den's install was refused: ${String(response.status())} ${(await response.text()).slice(0, 800)}`);
  }

  const rowOf = async (): Promise<TrpcClientOutput<"plugin.list">[number] | undefined> =>
    (await trpc.plugin.list.query()).find((candidate) => candidate.slug === builtId);
  await expect.poll(async () => (await rowOf())?.status ?? null, { timeout: WAIT_SURFACE_MS, intervals: slowPoll() }).toBe("enabled");
  const row = await rowOf();
  if (row === undefined) {
    throw new Error("e2e: the install left no plugin row for the built id");
  }
  await expect
    .poll(async () => (await trpc.plugin.getLog.query({ pluginId: row.id })).some((entry) => entry.message.includes("ready")), {
      timeout: WAIT_UI_MS,
      intervals: slowPoll(),
    })
    .toBe(true);
  stampScorecard(rig, "build-a-plugin-that-installs-and-runs");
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
