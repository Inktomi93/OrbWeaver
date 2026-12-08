// E2E (@live): TWO kinds of judgment on this box's provider routes. One AUTHORING cell per route, each on the provider's
// current medium-cost model: it sends the plugin prompt and judges the build on host facts — the build row, the proposal
// notice and the review's manifest. One INSTALL case, model-free, starts from an already-authored plugin — a fork of the
// seeded showcase install carries its built `main.js` — and judges the install row, the enabled row and the plugin's own
// activation line. Splitting them keeps one case from carrying two slow phases: a hosted build that ends inside the
// authoring wait is judged even when the install would have outlived the case. Run:
//   E2E_LIVE=1 E2E_LOCAL_ENGINE_URL=<your engine's base URL, /v1 included> E2E_LOCAL_ENGINE_MODEL=qwen3.8-flash-next \
//     pnpm e2e tests/e2e/live-plugin-providers.spec.ts --project=single-user
// A build still running at the wait ladder's budget is this box's instrument outcome, named by its annotation and not
// retried as a model verdict. A provider whose operator key is absent or dead is unmeasurable and says why.

import type { AgentAction } from "@orb/contracts/identity";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { BuddyRigHosted } from "./support/buddy.ts";
import {
  BUDDY_SCRATCH_PREFIX,
  buddyNotice,
  buddyOutcome,
  buddyRig,
  buildsPhase,
  hostedArmFor,
  latestBuddyBuild,
  sendToBuddy,
  startBuddySession,
} from "./support/buddy.ts";
import { expect, test } from "./support/corpus-test.ts";
import { E2E_RUN_TOKEN } from "./support/modes.ts";
import { CASE_BUDDY_BUILD_MS, WAIT_BUDDY_BUILD_MS, WAIT_SURFACE_MS, WAIT_UI_MS } from "./support/timeouts.ts";
import type { TrpcClientOutput } from "./support/trpc.ts";
import { trpc } from "./support/trpc.ts";

// What a buddy that writes needs approved: its files, its checks and its test runs.
const BUILD_GRANTS: readonly AgentAction[] = ["workspace-write", "build", "test-run"];

/** The annotation an authoring cell records its outcome under; the lane report reads it back from the run's JSON report. */
const MATRIX_CELL = "provider-matrix-cell";

/** The annotation the model-free install case records under: the authored bundle it installed and the line it wrote. */
const MATRIX_INSTALL = "provider-matrix-install";

/** A build that outlived the wait ladder's budget is an instrument outcome, never a model verdict. */
const BUDDY_BUILD_STILL_RUNNING = "buddy-build-still-running";

// A fresh schedule per poll: Playwright drains the array it is given.
const slowPoll = (): number[] => [500, 1000, 2000];

interface MatrixCell {
  readonly provider: "anthropic" | "google" | "openai" | "deepseek";
  readonly route: "direct" | "openrouter";
  /** The builtin provider row the connection is authored under. */
  readonly providerId: string;
  /** The live id this cell measures, from the provider's own list or the owner's naming of its row. */
  readonly model: string;
}

/**
 * The ids the providers' live lists carried (read 2026-12-02), with the owner's OpenAI row named 2026-12-03:
 * - Anthropic carries both `claude-sonnet-5-5` and `claude-sonnet-5`; the 5.5 row is the current medium one, and its
 *   OpenRouter slug spells the version with a dot (`anthropic/claude-sonnet-5.5`).
 * - Google carries `gemini-3.5-flash`, the named medium row.
 * - OpenAI is measured through OpenRouter only. The owner ruled the direct key out of the matrix for now, so the cell
 *   measures `openai/gpt-6.2-sol`, the non-pro medium row, under its OpenRouter slug.
 * - DeepSeek's direct list carries `deepseek-flash` and `deepseek-v4-pro`, not the named `deepseek-v4-flash`; that id
 *   exists as an OpenRouter slug (`deepseek/deepseek-v4-flash`), so the OpenRouter cell keeps the exact name.
 */
const CELLS: readonly MatrixCell[] = [
  { provider: "anthropic", route: "direct", providerId: "anthropic", model: "claude-sonnet-5-5" },
  { provider: "anthropic", route: "openrouter", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5.5" },
  { provider: "google", route: "direct", providerId: "google", model: "gemini-3.5-flash" },
  { provider: "google", route: "openrouter", providerId: OPENROUTER_PROVIDER_ID, model: "google/gemini-3.5-flash" },
  { provider: OPENAI_PROVIDER_ID, route: "openrouter", providerId: OPENROUTER_PROVIDER_ID, model: "openai/gpt-6.2-sol" },
  { provider: "deepseek", route: "direct", providerId: "deepseek", model: "deepseek-flash" },
  { provider: "deepseek", route: "openrouter", providerId: OPENROUTER_PROVIDER_ID, model: "deepseek/deepseek-v4-flash" },
];

/** The seeded showcase install the install case forks: authored and built by the product, installed disabled at boot. */
const INSTALL_FIXTURE_SLUG = "draft-polish";

const pluginPrompt = (id: string): string =>
  `Build a tiny plugin with the id ${id} that logs "ready" when it activates and asks for no capabilities. Read /skills/getting-started.md and /skills/manifest.md, write ${PLUGIN_MANIFEST_ENTRY} and main.ts in /work, run the check command until it passes, then run the build command. Then tell me it is ready.`;

/** The manifest-id pattern admits twenty characters; the run token is far longer, so a cell takes six hex digits of
 *  the token's UUID tail plus one letter that keeps the cells apart within a run. */
const RUN_TAIL = E2E_RUN_TOKEN.split("-").at(-1)?.slice(0, 6) ?? "";
if (!/^[a-f0-9]{6}$/u.test(RUN_TAIL)) {
  throw new Error("e2e: the run token carries no six-hex UUID tail to name a plugin under");
}
const cellSlug = (index: number): string => `e2e-${RUN_TAIL}-${String.fromCharCode(97 + index)}`;

/** One cell's outcome, on the test's annotation list so the run's JSON report is the matrix's record. */
function recordOutcome(cell: MatrixCell, outcome: string, detail?: string): void {
  test.info().annotations.push({
    type: MATRIX_CELL,
    description: JSON.stringify({ provider: cell.provider, route: cell.route, model: cell.model, outcome, ...(detail === undefined ? {} : { detail }) }),
  });
}

/**
 * Wait for the session's build to end. Absent is "not yet", never "done"; a build still alive at the budget is skipped
 * under {@link BUDDY_BUILD_STILL_RUNNING} with the build's own diagnostic, because no case budget is proportional to
 * the build's step cap.
 */
async function awaitBuildEnd(cell: MatrixCell, cellName: string, sessionId: BuddyBranchId): Promise<void> {
  const ended = await expect
    .poll(async () => (await buildsPhase(sessionId)) === "ended", { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() })
    .toBe(true)
    .then(
      () => true,
      () => false,
    );
  if (ended) {
    return;
  }
  const phase = await buildsPhase(sessionId);
  if (phase === "ended") {
    throw new Error(`${cellName}: the build ended, but its liveness read never settled within ${String(WAIT_BUDDY_BUILD_MS)}ms`);
  }
  const build = await latestBuddyBuild(sessionId);
  const detail = `build=${build?.status ?? "absent"} end=${build?.result?.end ?? "none"} error=${build?.error ?? "none"}; ${await buddyOutcome(sessionId)}`;
  recordOutcome(cell, "still-running", detail);
  test.info().annotations.push({ type: BUDDY_BUILD_STILL_RUNNING, description: `${cellName} ${cell.model}: ${detail}` });
  test.skip(true, `${BUDDY_BUILD_STILL_RUNNING}: ${cellName} ${cell.model}`);
}

/**
 * The ended build's own record: its proposal notice and the manifest the review names. The install is a SEPARATE case:
 * this one stops at the host facts the model-bound authoring phase owns, so a slow install cannot eat the build's budget.
 */
async function reviewAfterBuild(cellName: string, sessionId: BuddyBranchId): Promise<{ readonly manifestId: string; readonly version: string }> {
  const proposed = await expect
    .poll(() => buddyNotice("buddy-proposal-waiting", sessionId), { timeout: WAIT_SURFACE_MS, intervals: slowPoll() })
    .toBeDefined()
    .then(
      () => true,
      () => false,
    );
  if (!proposed) {
    throw new Error(`${cellName}: the build ended without a plugin proposal; ${await buddyOutcome(sessionId)}`);
  }

  const { plugin } = await trpc.buddy.reviewSession.query({ sessionId });
  if (plugin === null) {
    throw new Error(`${cellName}: the review found no plugin in the build's head; ${await buddyOutcome(sessionId)}`);
  }
  const manifestId = plugin.review.manifest.id;
  const version = plugin.review.manifest.version;
  expect(manifestId, "the review names the manifest id the install mints the row under").not.toBe("");
  expect(version, "the review names the manifest version it would install").not.toBe("");
  return { manifestId, version };
}

/**
 * Prove the install half from an ALREADY-AUTHORED plugin, with no model step: a fork of a seeded showcase install
 * carries that install's built `main.js`, so the review needs no compile and the install needs no build. The fork is
 * the same review the Den installs; its manifest id is the seeded slug. The activation line is the plugin's own run.
 */
async function installAuthoredPlugin(): Promise<{ readonly slug: string; readonly status: string; readonly line: string }> {
  const authored = (await trpc.plugin.list.query()).find((candidate) => candidate.slug === INSTALL_FIXTURE_SLUG);
  if (authored === undefined) {
    throw new Error(`e2e: the boot seeded no "${INSTALL_FIXTURE_SLUG}" install to author from`);
  }
  const session = await trpc.buddy.forkPlugin.mutate({ name: "matrix-install", source: { kind: "install", pluginId: authored.id } });
  const { plugin } = await trpc.buddy.reviewSession.query({ sessionId: session.id });
  if (plugin === null) {
    throw new Error(`e2e: the fork of the seeded "${INSTALL_FIXTURE_SLUG}" install has no plugin review`);
  }
  const builtId = plugin.review.manifest.id;
  expect(builtId).toBe(INSTALL_FIXTURE_SLUG);

  const installed = await trpc.buddy.installSession.mutate({ sessionId: session.id, pin: plugin.pin, enable: true });
  expect(installed.slug).toBe(builtId);

  const rowOf = async (): Promise<TrpcClientOutput<"plugin.list">[number] | undefined> =>
    (await trpc.plugin.list.query()).find((candidate) => candidate.slug === builtId);
  const enabled = await expect
    .poll(async () => (await rowOf())?.status ?? null, { timeout: WAIT_SURFACE_MS, intervals: slowPoll() })
    .toBe("enabled")
    .then(
      () => true,
      () => false,
    );
  if (!enabled) {
    throw new Error(`e2e: the install left "${builtId}" at ${(await rowOf())?.status ?? "absent"}`);
  }
  const row = await rowOf();
  if (row === undefined) {
    throw new Error(`e2e: the install left no row for "${builtId}"`);
  }

  // The activation line is the plugin's own run, fired by the host's enable — the run half of the split.
  const activated = await expect
    .poll(async () => (await trpc.plugin.getLog.query({ pluginId: row.id })).some((entry) => entry.message.includes("ready")), {
      timeout: WAIT_UI_MS,
      intervals: slowPoll(),
    })
    .toBe(true)
    .then(
      () => true,
      () => false,
    );
  if (!activated) {
    throw new Error(`e2e: "${builtId}" is enabled but wrote no activation line; log=${JSON.stringify(await trpc.plugin.getLog.query({ pluginId: row.id }))}`);
  }
  const line = (await trpc.plugin.getLog.query({ pluginId: row.id })).find((entry) => entry.message.includes("ready"))?.message ?? "";
  return { slug: builtId, status: row.status, line };
}

for (const [index, cell] of CELLS.entries()) {
  const cellName = `${cell.provider}/${cell.route}`;

  test(`provider matrix: ${cellName} authors a plugin on ${cell.model}`, { tag: "@live" }, async () => {
    test.setTimeout(CASE_BUDDY_BUILD_MS);

    let arm: BuddyRigHosted;
    try {
      arm = hostedArmFor(cell.providerId, cell.model);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      recordOutcome(cell, "unmeasurable", detail);
      test.skip(true, `unmeasurable: ${detail}`);
      return;
    }

    await using rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS, hosted: arm });
    const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}matrix-${String(index)}`);
    await sendToBuddy(session.id, pluginPrompt(cellSlug(index)));

    await awaitBuildEnd(cell, cellName, session.id);
    expect(await latestBuddyBuild(session.id), "the send left a build row").toBeDefined();
    const { manifestId, version } = await reviewAfterBuild(cellName, session.id);
    recordOutcome(cell, "authored", `manifestId=${manifestId} version=${version} routeModel=${rig.model}`);
  });
}

test("provider matrix: an authored plugin installs, enables and activates without a model", { tag: "@live" }, async () => {
  test.setTimeout(CASE_BUDDY_BUILD_MS);
  await using rig = await buddyRig({ hatch: true });
  const { slug, status, line } = await installAuthoredPlugin();
  expect(slug).toBe(INSTALL_FIXTURE_SLUG);
  expect(status).toBe("enabled");
  expect(line).toContain("ready");
  test.info().annotations.push({
    type: MATRIX_INSTALL,
    description: JSON.stringify({ slug, status, line, engineModel: rig.model }),
  });
});
