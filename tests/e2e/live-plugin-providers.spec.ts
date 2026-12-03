// E2E (@live): one cell per provider route this box can reach, each on the provider's current medium-cost model. A
// cell proves the buddy authored a plugin, the review's install+enable minted an enabled row, and that plugin's own
// activation wrote its log ring — host facts, never a toast. Run:
//   E2E_LIVE=1 E2E_LOCAL_ENGINE_URL=<your engine's base URL, /v1 included> E2E_LOCAL_ENGINE_MODEL=qwen3.8-flash-next \
//     pnpm e2e tests/e2e/live-plugin-providers.spec.ts --project=single-user
// A build still running at the wait ladder's budget is this box's instrument outcome, named by its annotation and not
// retried as a model verdict. A provider whose operator key is absent or dead is unmeasurable and says why.

import type { AgentAction } from "@orb/contracts/identity";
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

/** The annotation a cell records its outcome under; the lane report reads it back from the run's JSON report. */
const MATRIX_CELL = "provider-matrix-cell";

/** A build that outlived the wait ladder's budget is an instrument outcome, never a model verdict. */
const BUDDY_BUILD_STILL_RUNNING = "buddy-build-still-running";

// A fresh schedule per poll: Playwright drains the array it is given.
const slowPoll = (): number[] => [500, 1000, 2000];

interface MatrixCell {
  readonly provider: "anthropic" | "google" | "openai" | "deepseek";
  readonly route: "direct" | "openrouter";
  /** The builtin provider row the connection is authored under. */
  readonly providerId: string;
  /** The live id this cell measures, checked against the provider's own list on 2026-12-02. */
  readonly model: string;
}

/**
 * The ids the providers' live lists carried on 2026-12-02:
 * - Anthropic carries both `claude-sonnet-5-5` and `claude-sonnet-5`; the 5.5 row is the current medium one, and its
 *   OpenRouter slug spells the version with a dot (`anthropic/claude-sonnet-5.5`).
 * - Google carries `gemini-3.5-flash`, the named medium row.
 * - OpenAI carries `gpt-5.5`; its OpenRouter slug keeps that id. The direct cell probes its own key at run time.
 * - DeepSeek's direct list carries `deepseek-flash` and `deepseek-v4-pro`, not the named `deepseek-v4-flash`; that id
 *   exists as an OpenRouter slug (`deepseek/deepseek-v4-flash`), so the OpenRouter cell keeps the exact name.
 */
const CELLS: readonly MatrixCell[] = [
  { provider: "anthropic", route: "direct", providerId: "anthropic", model: "claude-sonnet-5-5" },
  { provider: "anthropic", route: "openrouter", providerId: "openrouter", model: "anthropic/claude-sonnet-5.5" },
  { provider: "google", route: "direct", providerId: "google", model: "gemini-3.5-flash" },
  { provider: "google", route: "openrouter", providerId: "openrouter", model: "google/gemini-3.5-flash" },
  { provider: "openai", route: "direct", providerId: "openai", model: "gpt-5.5" },
  { provider: "openai", route: "openrouter", providerId: "openrouter", model: "openai/gpt-5.5" },
  { provider: "deepseek", route: "direct", providerId: "deepseek", model: "deepseek-flash" },
  { provider: "deepseek", route: "openrouter", providerId: "openrouter", model: "deepseek/deepseek-v4-flash" },
];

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
 * The refusal a dead OpenAI operator key answers, or `null` when it works. The direct OpenAI cell is the one cell whose
 * key was found expired on 2026-12-02 (401 `expired_secret_key`); a matrix reports that as unmeasurable rather than
 * charging a hatch to a key the provider will refuse.
 */
async function openaiKeyRefusal(key: string): Promise<string | null> {
  const response = await fetch("https://api.openai.com/v1/models", {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.ok) {
    return null;
  }
  return `GET https://api.openai.com/v1/models -> ${String(response.status)} ${(await response.text()).slice(0, 400)}`;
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
 * Take the ended build's plugin through the review, install+enable, the enabled row and its activation line, and return
 * what the row says. Every refusal names its reason and carries the build's transcript.
 */
async function installFromReview(cellName: string, sessionId: BuddyBranchId): Promise<{ readonly builtId: string; readonly status: string }> {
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
  const builtId = plugin.review.manifest.id;
  expect(builtId, "the review names the manifest id the install mints the row under").not.toBe("");

  const installed = await trpc.buddy.installSession.mutate({ sessionId, pin: plugin.pin, enable: true });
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
    throw new Error(`${cellName}: the install left "${builtId}" at ${(await rowOf())?.status ?? "absent"}`);
  }
  const row = await rowOf();
  if (row === undefined) {
    throw new Error(`${cellName}: the install left no row for "${builtId}"`);
  }

  // The activation line is the plugin's own run, fired by the host's enable — the run half of the cell.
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
    throw new Error(
      `${cellName}: "${builtId}" is enabled but wrote no activation line; log=${JSON.stringify(await trpc.plugin.getLog.query({ pluginId: row.id }))}`,
    );
  }
  return { builtId, status: row.status };
}

for (const [index, cell] of CELLS.entries()) {
  const cellName = `${cell.provider}/${cell.route}`;

  test(`provider matrix: ${cellName} authors, installs, enables and runs a plugin on ${cell.model}`, { tag: "@live" }, async () => {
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

    if (cell.provider === "openai" && cell.route === "direct") {
      const refusal = await openaiKeyRefusal(arm.key);
      if (refusal !== null) {
        recordOutcome(cell, "unmeasurable", refusal);
        test.skip(true, `unmeasurable: ${refusal}`);
        return;
      }
    }

    await using rig = await buddyRig({ hatch: true, grants: BUILD_GRANTS, hosted: arm });
    const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}matrix-${String(index)}`);
    await sendToBuddy(session.id, pluginPrompt(cellSlug(index)));

    await awaitBuildEnd(cell, cellName, session.id);
    expect(await latestBuddyBuild(session.id), "the send left a build row").toBeDefined();
    const { builtId, status } = await installFromReview(cellName, session.id);
    recordOutcome(cell, "built+installed+enabled+ran", `manifestId=${builtId} status=${status} routeModel=${rig.model}`);
  });
}
