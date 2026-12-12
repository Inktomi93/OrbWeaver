// E2E (SINGLE-USER, dev front door): the Den reads as a CONVERSATION while the familiar builds. A taped build runs in a
// routine run with no model at all: the rig hatches the buddy on a loopback provider tape (`support/tape-provider.ts`)
// instead of the engine, and the tape answers every step of one build that writes a tiny plugin.
//
// WHAT IS PROVEN, ALL FROM HOST FACTS AND RENDERED ROWS:
//  · the user's line and the familiar's reply render as messages, and the work between them is ONE disclosure row whose
//    collapsed line counts finished work in the production order and grows step by step while the build runs;
//  · opening that row shows a call's exact command, its whole stored output (past the console's preview cap) and the
//    failed call's own verdict;
//  · the review names where the plugin appears, and installing it lands its page under Plugin pages;
//  · no console error is raised across the journey, and the ring does record one when there is one to record.
//
// THE SAME CASE RUNS UNDER `--project=buddy-phone`: a phone folds the rail into the You sheet and opens the Den on its
// list, so the console is reached through the shell's own doors (`support/shell-nav.ts`) and every assertion reads the
// content region both regimes draw — the phone fold must not swallow the conversation.
//
// A TAPE IS RECORDED, NEVER HAND-WRITTEN. The build's step count is the model's to decide, so the journey declares its
// steps `"discovered"` and the tape's own steps rule the replay. The case SKIPS, naming the command, until the tape is
// committed:
//   E2E_TAPE_UPSTREAM_API_KEY=<key> pnpm e2e:tapes:record -g "a taped build reads as a conversation, and its plugin installs under Plugin pages"
// It then runs with the generation engine DOWN: nothing here needs one.
//
// NOTHING SCRIPTED IS ASSERTED. The reply is compared with the stored transcript, never read for meaning.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { buddyBashResultSchema } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import { jsonObjectOf, parseJsonText } from "@orb/kit/json";
import { PROVIDER_TAPE_DIR } from "@orb/testkit/node/helpers";
import type { Locator, Page } from "@playwright/test";
import {
  BUDDY_NAME,
  BUDDY_YOU,
  DEN_ACTIVITY_LIVE,
  DEN_CALL_SCRIPT,
  DEN_CALL_STATUS_WORDS,
  DEN_LOG_NAME,
  DEN_PROMPT_NAME,
  DEN_RESULT_PREVIEW_MAX,
  DEN_SEND_NAME,
  DEN_VIEW_WORDS,
} from "#client/features/buddy/lib/buddy-copy.ts";
import type { BuddyTranscriptEntry, DenEnding } from "#client/features/buddy/lib/den-model.ts";
import { buildState, isBuildActive } from "#client/features/buddy/lib/den-model.ts";
import type { DenActivityRow } from "#client/features/buddy/lib/den-transcript.ts";
import { denTranscript } from "#client/features/buddy/lib/den-transcript.ts";
import { BUDDY_INSTALL_ENABLE_NAME, BUDDY_SURFACES_HEADING, buddyProposalTitle, buddySurfaceLine } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import { EXTENSIONS_SECTION_LABEL } from "#client/features/plugin/lib/extensions-section-label.ts";
import { BUDDY_SCRATCH_PREFIX, buddyOutcome, buddyRig, denActivityLabels, latestBuddyBuild, openDenSession, startBuddySession } from "./support/buddy.ts";
import { expect, test } from "./support/corpus-test.ts";
import { bridgePresent, raiseConsoleError, readBridge } from "./support/dev-client.ts";
import { devClientProject, E2E_TAPE_RECORDING } from "./support/modes.ts";
import { openRailSection } from "./support/shell-nav.ts";
import { startTapeProvider } from "./support/tape-provider.ts";
import { CASE_BUDDY_BUILD_MS, slowPoll, WAIT_BUDDY_BUILD_MS, WAIT_SURFACE_MS } from "./support/timeouts.ts";
import type { TrpcClientOutput } from "./support/trpc.ts";
import { trpc } from "./support/trpc.ts";

// The two ends of the log a case scrolls to.
const SCROLL_ENDS = ["top", "bottom"] as const;
type ScrollEnd = (typeof SCROLL_ENDS)[number];

/** The committed tape this case replays: one build, recorded end to end. */
const BUILD_TAPE = "buddy-journey/build";
/** What a buddy that writes needs approved: its files, its checks and its test runs. */
const BUILD_GRANTS: readonly AgentAction[] = ["workspace-write", "build", "test-run"];

const PLUGIN_ID = `${BUDDY_SCRATCH_PREFIX}journey`;
const PAGE_TITLE = "Journey Note";
/** The line the user sends. Its steps are the recorded build's shape, so the tape holds the same calls on every replay. */
const BUILD_PROMPT = [
  `Build a tiny plugin with the id ${PLUGIN_ID}: one full page titled "${PAGE_TITLE}" that shows one short line of text.`,
  "Read /skills/getting-started.md, /skills/manifest.md and /skills/ui-surfaces.md first.",
  "Before anything else, run this exact bash command once: cat /work/does-not-exist.ts. It fails on purpose, and that failure is part of the test.",
  "Then run bash: cat /skills/ui-surfaces.md, so the whole guide is in the log.",
  `Write ${PLUGIN_MANIFEST_ENTRY} and main.ts in /work: the manifest declares the ui.surface capability and lists that page surface, and main.ts registers it as a static page surface.`,
  "Run the check command until it passes, then run the build command, then tell me it is ready. Keep it tiny and ask for no other capabilities.",
].join(" ");

/** The probe the console-error ring must record, so "no error" is a read of a working ring and not of a silent one. */
const CONSOLE_PROBE = "e2e buddy journey console probe";
/** The tool the drift probe sends. The tape was recorded with the buddy's own tools, so this set cannot match it. */
const DRIFT_TOOL = "tape-drift-probe";

const JOURNEY_TITLE = "a taped build reads as a conversation, and its plugin installs under Plugin pages";

// A count line and a running-status line are both labels; only a line with a number counts finished work.
const COUNTS_FINISHED_WORK = /\d/u;

/** Why this case cannot run yet, or `false` when the committed tape is there. A recording run writes it, so it is not
 *  needed to record. */
function missingTapeReason(): string | false {
  if (E2E_TAPE_RECORDING || existsSync(join(PROVIDER_TAPE_DIR, `${BUILD_TAPE}.json`))) {
    return false;
  }
  return `provider tape "${BUILD_TAPE}" is not recorded: run E2E_TAPE_UPSTREAM_API_KEY=<key> pnpm e2e:tapes:record -g "${JOURNEY_TITLE}", then commit the written tape`;
}

type ToolEntry = Extract<BuddyTranscriptEntry, { readonly kind: "tool" }>;
type AssistantEntry = Extract<BuddyTranscriptEntry, { readonly kind: "assistant" }>;
type BashAnswer = ReturnType<typeof buddyBashResultSchema.parse>;

function toolEntries(entries: readonly BuddyTranscriptEntry[]): readonly ToolEntry[] {
  return entries.flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
}

/** A bash call's answer, or `null` for a call that answered another shape (a write, an edit, a refusal). */
function bashAnswer(entry: ToolEntry): BashAnswer | null {
  const parsed = buddyBashResultSchema.safeParse(parseJsonText(entry.result));
  return parsed.success ? parsed.data : null;
}

/** The command a bash call ran, from its own stored arguments. */
function commandOf(entry: ToolEntry): string | null {
  const script = jsonObjectOf(parseJsonText(entry.arguments))?.["script"];
  return typeof script === "string" ? script : null;
}

/** The build's end, as the console derives it: the newest workload row plus what waits on the user. */
async function endingOf(sessionId: BuddyBranchId): Promise<DenEnding> {
  const build = await latestBuddyBuild(sessionId);
  return {
    state: buildState(build ?? null, { proposal: true, asking: false }),
    failedCheck: build?.result?.failedCheck ?? null,
    limitEstimate: build?.result?.limitEstimate ?? null,
    error: build?.error ?? null,
  };
}

/** The message a refusal body carries, or a throw naming the body it could not read. */
function refusalMessageOf(body: unknown): string {
  const error = typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
  const message = typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
  if (typeof message !== "string") {
    throw new Error(`the tape peer's refusal carried no message: ${JSON.stringify(body)}`);
  }
  return message;
}

/**
 * A drifted request must fail with the tape's OWN refusal rather than pass: a replay compares the tool set the tape
 * recorded with the one the request carries and names both. The probe needs the committed tape to know that set, so a
 * recording run leaves it out — the tape it would prove does not exist yet.
 */
async function expectDriftRefused(): Promise<void> {
  // biome-ignore lint/nursery/useDisposables: its disposal is the assertion below — the refusal it throws IS the proof, so it cannot ride `using`.
  const peer = await startTapeProvider(BUILD_TAPE, "discovered");
  const answer = await fetch(`${peer.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: peer.model,
      messages: [{ role: "user", content: "drift probe" }],
      tools: [{ type: "function", function: { name: DRIFT_TOOL, parameters: { type: "object", properties: {} } } }],
    }),
  });
  expect(answer.status, "the tape peer refuses a request whose tool set drifted").toBe(422);
  const refusal = refusalMessageOf(await answer.json());
  expect(refusal, "the refusal names the tool set the request sent, so it is the tape's own").toContain(DRIFT_TOOL);
  expect(refusal, "the refusal names the tape and the step it refused").toContain(BUILD_TAPE);
  // Disposal reports the same refusal the request got, so a drifted request can never be disposed of unnoticed.
  await expect(Promise.resolve(peer[Symbol.asyncDispose]())).rejects.toThrow(refusal);
}

/** The log is a virtualized scrollport: only the rows near the viewport are mounted, so an end is READ by scrolling to
 *  it. The scrollport is the `role="log"` node itself (the primitive sets `scrollTop` on the same element). */
function scrollLog(log: Locator, edge: ScrollEnd): Promise<void> {
  return log.evaluate((element, where): void => {
    element.scrollTop = where === "top" ? 0 : element.scrollHeight;
  }, edge);
}

/** What the built transcript proves a reader must be able to see: the longest answer whole, and a call that failed. */
interface OpenedWork {
  readonly command: string;
  readonly answer: string;
  readonly lastLine: string;
  readonly failedCommand: string;
  readonly failedError: string;
}

/** The calls the build left, read from the transcript the server stored — never from the tape or the model's prose. */
function openedWork(transcript: readonly BuddyTranscriptEntry[], outcome: string): OpenedWork {
  const answers = toolEntries(transcript).map((entry) => ({ entry, answer: bashAnswer(entry) }));
  const longest = answers
    .filter((candidate) => (candidate.answer?.stdout.length ?? 0) > DEN_RESULT_PREVIEW_MAX)
    .toSorted((a, b) => (b.answer?.stdout.length ?? 0) - (a.answer?.stdout.length ?? 0))
    .at(0);
  expect(longest, `no bash call answered with more than ${String(DEN_RESULT_PREVIEW_MAX)} characters; the build left: ${outcome}`).toBeDefined();
  const answer = longest?.answer?.stdout.trimEnd() ?? "";
  const lastLine = answer
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .at(-1);
  expect(lastLine, outcome).toBeDefined();
  const command = longest === undefined ? null : commandOf(longest.entry);
  expect(command, outcome).not.toBeNull();
  // A call that RAN and FAILED: its verdict is its own, not the build's.
  const failed = answers.find((candidate) => (candidate.answer?.exitCode ?? 0) !== 0);
  expect(failed, `no bash call failed; the build left: ${outcome}`).toBeDefined();
  const failedCommand = failed === undefined ? null : commandOf(failed.entry);
  const failedError = (failed?.answer?.stderr ?? "").trimEnd();
  expect(failedCommand, outcome).not.toBeNull();
  expect(failedError, outcome).not.toBe("");
  return { command: command ?? "", answer, lastLine: lastLine ?? "", failedCommand: failedCommand ?? "", failedError };
}

/** The opened row prints each call's exact command and its WHOLE stored answer, with the failed call's own verdict. */
async function expectOpenedWork(opened: Locator, work: OpenedWork): Promise<void> {
  // Several calls may print a command; every one of them is labelled with the same production word.
  await expect(opened.getByText(DEN_CALL_SCRIPT, { exact: true }).first()).toBeVisible();
  await expect(opened).toContainText(work.command);
  await expect(opened).toContainText(work.answer);
  await expect(opened).toContainText(work.lastLine);
  await expect(opened).toContainText(work.failedCommand);
  await expect(opened).toContainText(work.failedError);
  await expect(opened.getByText(DEN_CALL_STATUS_WORDS.failed, { exact: true })).toBeVisible();
}

/**
 * The review names where the manifest says its page appears, and installing the bundle lands that page under Plugin
 * pages: an enabled plugin, a registered page surface, and a row in the section a person looks in. Every fact is read
 * back from the host; the panel and the row are the only things read off the screen.
 */
async function expectInstalledPage(page: Page, den: Locator, sessionId: BuddyBranchId, outcome: string): Promise<void> {
  const { plugin } = await trpc.buddy.reviewSession.query({ sessionId });
  expect(plugin, outcome).not.toBeNull();
  const manifest = plugin?.review.manifest;
  const pageSurface = manifest?.surfaces?.find((surface) => surface.anchor === "page");
  expect(pageSurface, `the bundle declares no page surface; the build left: ${outcome}`).toBeDefined();
  const reviewTitle = buddyProposalTitle(manifest?.name ?? "", manifest?.version ?? "", plugin?.review.installed?.version ?? null);

  await den.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  const review = den.getByRole("group", { name: reviewTitle, exact: true });
  await expect(review).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(review.getByText(BUDDY_SURFACES_HEADING, { exact: true })).toBeVisible();
  await expect(review.getByText(buddySurfaceLine(pageSurface?.title ?? "", "page"), { exact: true })).toBeVisible();

  await review.getByRole("button", { name: BUDDY_INSTALL_ENABLE_NAME, exact: true }).click();
  const installedRow = async (): Promise<TrpcClientOutput<"plugin.list">[number] | undefined> =>
    (await trpc.plugin.list.query()).find((row) => row.slug === manifest?.id);
  await expect.poll(async () => (await installedRow())?.status, { timeout: WAIT_SURFACE_MS, intervals: slowPoll() }).toBe("enabled");
  const installed = await installedRow();
  expect(installed, `the plugin "${manifest?.id}" is not installed; the build left: ${outcome}`).toBeDefined();
  await expect
    .poll(async () => (await trpc.plugin.listSurfaces.query()).filter((surface) => surface.anchor === "page" && surface.pluginId === installed?.id).length, {
      timeout: WAIT_SURFACE_MS,
      intervals: slowPoll(),
    })
    .toBeGreaterThan(0);

  await openRailSection(page, EXTENSIONS_SECTION_LABEL);
  const pages = page.getByRole("region", { name: EXTENSIONS_SECTION_LABEL, exact: true });
  await expect(pages).toBeVisible({ timeout: WAIT_SURFACE_MS });
  const pageRow = pages.getByRole("button", { name: pageSurface?.title ?? "" });
  await expect(pageRow).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(pageRow).toHaveAccessibleName(new RegExp(RegExp.escape(manifest?.name ?? ""), "u"));
}

/** The dev build's console ring: the bridge is present, nothing was raised across the journey, and a raised error is
 *  recorded — the clean read first, the probe second, so a ring that silently drops everything cannot pass as clean. */
async function expectConsoleRing(page: Page): Promise<void> {
  expect(await bridgePresent(page), "a dev-client run installs the agent bridge").toBe(true);
  const clean = await readBridge(page);
  expect(clean.errorsCap, "the ring is a real ring").toBeGreaterThan(0);
  expect(clean.errorTexts, `the journey raised console errors: ${clean.errorTexts.join(" | ")}`).toEqual([]);
  await raiseConsoleError(page, CONSOLE_PROBE);
  await expect.poll(async () => (await readBridge(page)).errorTexts, { timeout: WAIT_SURFACE_MS, intervals: slowPoll() }).toContain(CONSOLE_PROBE);
}

test(JOURNEY_TITLE, async ({ page }, info) => {
  const tapeMissing = missingTapeReason();
  test.skip(tapeMissing !== false, tapeMissing === false ? "" : tapeMissing);
  const devClient = devClientProject(info.project.metadata);
  // A recording run captures the model's bytes and needs no dev front door; the ring is proved on the replay, which
  // `pnpm e2e:dev-client` runs with the dev client. Requiring it while recording would make the one-line recording
  // command a no-op that exits green with the case skipped and no tape written.
  test.skip(!(devClient || E2E_TAPE_RECORDING), "the console-error ring needs the client's dev build: run with pnpm e2e:dev-client");
  test.setTimeout(CASE_BUDDY_BUILD_MS);

  await using tape = await startTapeProvider(BUILD_TAPE, "discovered");
  await using _rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS, tape });
  const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}journey`);

  const den = await openDenSession(page, session.name);

  // Send from the Den's own prompt: the message, its build and the reply are one conversation, never a scripted seed.
  await den.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true }).fill(BUILD_PROMPT);
  await den.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();
  // The log is the transcript primitive, so a session that has said nothing yet draws no log at all: it exists from the
  // user's first line onward, which is where the rest of this case reads it.
  const log = den.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  await expect(log).toBeVisible({ timeout: WAIT_SURFACE_MS });

  // The collapsed line counts FINISHED work, so it changes as steps land. Two distinct counted lines is the on-screen
  // proof that the console grew while the build ran; one line that only ever painted once would say nothing grew.
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        for (const label of await denActivityLabels(log)) {
          seen.add(label);
        }
        return [...seen].filter((label) => COUNTS_FINISHED_WORK.test(label)).length;
      },
      { timeout: WAIT_BUDDY_BUILD_MS, intervals: [50, 100, 250, 500] },
    )
    .toBeGreaterThan(1);

  await expect
    .poll(
      async () => {
        const building = await latestBuddyBuild(session.id);
        return building !== undefined && !isBuildActive(building);
      },
      { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() },
    )
    .toBe(true);
  const outcome = await buddyOutcome(session.id);
  const built = await latestBuddyBuild(session.id);
  expect(built?.status, outcome).toBe("succeeded");
  expect(built?.result?.end, outcome).toBe("replied");
  // A plugin the familiar built waits for approval; that is what makes the review the next thing on screen.
  expect((await trpc.buddy.listProposals.query()).map((waiting) => waiting.id)).toContain(session.id);

  const transcript = await trpc.buddy.transcript.query({ sessionId: session.id });
  const rows = denTranscript(transcript, await endingOf(session.id));
  // ONE run of work between the message and the reply, and it is the production derivation that says so.
  const runs = rows.filter((row): row is DenActivityRow => row.kind === "activity");
  expect(runs, `the console holds one activity row per build; the build left: ${outcome}`).toHaveLength(1);
  const run = runs[0];
  if (run === undefined) {
    throw new Error("e2e: the console's activity row vanished between the derivation and this read");
  }
  const reply = transcript.findLast((entry): entry is AssistantEntry => entry.kind === "assistant" && entry.text !== "");
  expect(reply, outcome).toBeDefined();
  const replyLine =
    (reply?.text ?? "")
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? "";
  expect(replyLine, outcome).not.toBe("");

  // ONE disclosure row, named by the counted line production derives from the stored entries.
  await expect(log.getByRole("button")).toHaveCount(1);
  const activity = log.getByRole("button", { name: run.label, exact: true });
  await expect(activity, `the console's one activity row reads "${run.label}"`).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(log.getByText(DEN_ACTIVITY_LIVE, { exact: true })).toHaveCount(0);
  // The counts are the production order's: a build that writes a plugin ran commands and edits, and those words lead.
  expect(run.label, outcome).toContain("command");
  expect(run.label, outcome).toContain("edit");

  // OPENING IT shows a call's exact command and its WHOLE answer. The long answer is the guide it read with `cat` — longer
  // than the console's own preview cap, so a line truncated to its first part would fail here.
  const work = openedWork(transcript, outcome);
  await activity.click();
  await expect(activity).toHaveAttribute("aria-expanded", "true");
  // The row's root, found by the label it paints: `has` takes a page-rooted locator, and the row is the only one whose
  // text carries this label.
  const opened = log.locator('[data-slot="list-row-root"]').filter({ hasText: run.label });
  await expectOpenedWork(opened, work);

  // The user's line and the familiar's reply are MESSAGES: the two speakers' words frame the story. The log is a
  // virtualized scrollport, so each end is read by scrolling there — the row is mounted only near the viewport.
  await scrollLog(log, "top");
  await expect(log.getByText(BUDDY_YOU, { exact: true }).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(log.getByText(BUILD_PROMPT).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await scrollLog(log, "bottom");
  await expect(log.getByText(BUDDY_NAME, { exact: true }).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(log.getByText(replyLine).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });

  // THE REVIEW names where the bundle says its page appears, and installing it lands that page under Plugin pages.
  await expectInstalledPage(page, den, session.id, outcome);

  // NO CONSOLE ERROR ACROSS THE JOURNEY, and the ring is proven to record one: the clean read comes first, the raised
  // error second, so a ring that silently drops everything cannot pass as clean. The ring lives in the dev build, so a
  // recording run (which needs no dev front door) leaves this to the replay.
  if (devClient) {
    await expectConsoleRing(page);
  }

  if (!E2E_TAPE_RECORDING) {
    await expectDriftRefused();
  }
});
