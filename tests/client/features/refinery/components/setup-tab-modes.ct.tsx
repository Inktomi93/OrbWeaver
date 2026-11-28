// The Setup tab lets the host choose the rewrite and analyze modes the session runs: each member of each mode tuple can be
// picked, the pick reaches the session's stage config, and a stage on a saved schema, which has no mode, offers no picker.
// @subject packages/client/src/features/refinery/components/context-tabs.tsx
// @subject packages/client/src/features/refinery/components/refinery-context-tabs.tsx

import { DEFAULT_REFINERY_STAGE_CONFIG, REFINERY_ANALYZE_MODES, REFINERY_REWRITE_MODES, REFINERY_SCORE_MODES } from "@orb/contracts/refinery";
import type { CharacterId, RefinerySessionId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { SCORE_MODE_LABELS, SETUP_CUSTOM_SCHEMA_TEXT, SETUP_MODE_ROWS } from "#client/features/refinery/lib/stage-mode-names.ts";
import { REFINERY_VERDICTS } from "#contracts/refinery/core.ts";
import type { SetupTabStory } from "./_setup-tab-stories.tsx";

const STORY = "tests/client/features/refinery/components/_setup-tab-stories/SetupTabStory";
const READS = ["settings.getUserSettings", "sessions.me", "refinery.getSession", "refinery.listSchemas"] as const;
const VERDICT_SCHEMA = { type: "object", properties: { verdict: { type: "string", enum: [...REFINERY_VERDICTS] } }, required: ["verdict"] };

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

/** The corpus's first character, and a session opened on it. */
async function openSession(root: Root): Promise<{ readonly characterId: CharacterId; readonly sessionId: RefinerySessionId }> {
  const caller = await root.internalCallerFor(root.ownerId);
  const character = (await caller.character.list({})).items[0];
  if (character === undefined) {
    throw new Error("The corpus must contain a character");
  }
  const session = await caller.refinery.startSession({ characterId: character.id });
  return { characterId: character.id, sessionId: session.id };
}

test("every rewrite mode and every analyze mode can be picked, and the pick reaches the session's stage config", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const { characterId, sessionId } = await openSession(root);
  await routeTrpc(page, { ...serveCorpusProcedures(caller, READS), ...serveCorpusProcedures(caller, ["refinery.updateSession"]) });
  await mount<typeof SetupTabStory>(STORY, { characterId, sessionId });

  const modeOf = async (stage: "rewrite" | "analyze"): Promise<string> => {
    const config = (await caller.refinery.getSession({ sessionId })).stageConfig[stage];
    return config.kind === "fixed" ? config.mode : config.kind;
  };
  const rewrite = page.getByRole("combobox", { name: SETUP_MODE_ROWS.rewrite, exact: true });
  const analyze = page.getByRole("combobox", { name: SETUP_MODE_ROWS.analyze, exact: true });

  // The born session runs the defaults; every other mode is then picked in turn, so each move is a change.
  expect(await modeOf("rewrite")).toBe(DEFAULT_REFINERY_STAGE_CONFIG.rewrite.mode);
  expect(await modeOf("analyze")).toBe(DEFAULT_REFINERY_STAGE_CONFIG.analyze.mode);
  const rewriteModes = REFINERY_REWRITE_MODES.filter((mode) => mode !== DEFAULT_REFINERY_STAGE_CONFIG.rewrite.mode);
  for (const mode of rewriteModes) {
    await rewrite.click();
    await page.getByRole("option", { name: new RegExp(`^${mode}`, "iu") }).click();
    await expect.poll(() => modeOf("rewrite")).toBe(mode);
  }
  const analyzeModes = REFINERY_ANALYZE_MODES.filter((mode) => mode !== DEFAULT_REFINERY_STAGE_CONFIG.analyze.mode);
  for (const mode of analyzeModes) {
    await analyze.click();
    await page.getByRole("option", { name: new RegExp(`^${mode}`, "iu") }).click();
    await expect.poll(() => modeOf("analyze")).toBe(mode);
  }
});

for (const mode of REFINERY_SCORE_MODES) {
  test(`a session scoring in ${mode} mode reads its score mode in the labelled words`, async ({ mount, page }) => {
    await using root = await createCorpusHarness();
    const caller = await root.internalCallerFor(root.ownerId);
    const { characterId, sessionId } = await openSession(root);
    const config = (await caller.refinery.getSession({ sessionId })).stageConfig;
    await caller.refinery.updateSession({ sessionId, patch: { stageConfig: { ...config, score: { kind: "fixed", mode } } } });
    await routeTrpc(page, serveCorpusProcedures(caller, READS));
    await mount<typeof SetupTabStory>(STORY, { characterId, sessionId });

    // The row's value is the line under its kicker, so the pair's own box holds exactly the two.
    const row = page.getByText(SETUP_MODE_ROWS.score, { exact: true }).locator("..");
    await expect(row.getByText(SCORE_MODE_LABELS[mode], { exact: true })).toBeVisible();
  });
}

test("an analyze stage on a saved schema reads that it has no mode and offers no picker", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const { characterId, sessionId } = await openSession(root);
  const schema = await caller.refinery.createSchema({ name: "verdict_only", description: "", stage: "analyze", schema: VERDICT_SCHEMA });
  const config = (await caller.refinery.getSession({ sessionId })).stageConfig;
  await caller.refinery.updateSession({ sessionId, patch: { stageConfig: { ...config, analyze: { kind: "custom", schemaId: schema.id } } } });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof SetupTabStory>(STORY, { characterId, sessionId });

  await expect(page.getByText(SETUP_CUSTOM_SCHEMA_TEXT, { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: SETUP_MODE_ROWS.analyze, exact: true })).toHaveCount(0);
  // Positive control: the stage that still runs a built-in mode offers its picker.
  await expect(page.getByRole("combobox", { name: SETUP_MODE_ROWS.rewrite, exact: true })).toBeVisible();
});

test("a second pick made before the view refreshes keeps the first pick on the session", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const { characterId, sessionId } = await openSession(root);
  // The CT mounts no user bus, so the view the second pick reads is the one the first pick was made from: the window a fast host opens in production.
  await routeTrpc(page, { ...serveCorpusProcedures(caller, READS), ...serveCorpusProcedures(caller, ["refinery.updateSession"]) });
  await mount<typeof SetupTabStory>(STORY, { characterId, sessionId });

  const rewriteMode = REFINERY_REWRITE_MODES.find((mode) => mode !== DEFAULT_REFINERY_STAGE_CONFIG.rewrite.mode);
  const analyzeMode = REFINERY_ANALYZE_MODES.find((mode) => mode !== DEFAULT_REFINERY_STAGE_CONFIG.analyze.mode);
  if (rewriteMode === undefined || analyzeMode === undefined) {
    throw new Error("Each mode tuple must hold a non-default member");
  }
  const stored = async (): Promise<{ readonly rewrite: string; readonly analyze: string }> => {
    const { rewrite, analyze } = (await caller.refinery.getSession({ sessionId })).stageConfig;
    return { rewrite: rewrite.mode, analyze: analyze.kind === "fixed" ? analyze.mode : analyze.kind };
  };
  await page.getByRole("combobox", { name: SETUP_MODE_ROWS.rewrite, exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`^${rewriteMode}`, "iu") }).click();
  await expect.poll(async () => (await stored()).rewrite).toBe(rewriteMode);
  await page.getByRole("combobox", { name: SETUP_MODE_ROWS.analyze, exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`^${analyzeMode}`, "iu") }).click();
  await expect.poll(async () => (await stored()).analyze).toBe(analyzeMode);

  expect(await stored()).toEqual({ rewrite: rewriteMode, analyze: analyzeMode });
});
