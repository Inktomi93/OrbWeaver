// @subject packages/client/src/features/refinery/components/context-tabs.tsx
// A run produced on a saved schema says which version of it the run was made under, so two runs on one schema that was saved in between
// read differently in the Runs tab. Production entry: the Runs tab over a real session whose score stage points at a forged, saved schema,
// the stage run twice through the production verb with a save between. Layer: Playwright CT. Red: a chip that says only "custom schema", so
// both runs read alike.

import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";
import { customRunChip } from "#client/features/refinery/lib/schema-line.ts";
import type { RunsTabStory } from "./_setup-tab-stories.tsx";

const STORY = "tests/client/features/refinery/components/_setup-tab-stories/RunsTabStory";
const READS = ["settings.getUserSettings", "sessions.me", "refinery.listRuns"] as const;

test("two runs on one saved schema say which version each was made under", async ({ mount, page }) => {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The keeper preserves the orbital ledger.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false });
  await seedCorpusConnections(root, await root.principalFor(root.ownerId));
  const caller = await root.internalCallerFor(root.ownerId);
  const character = (await caller.character.list({})).items[0];
  if (character === undefined) {
    throw new Error("The corpus must contain a character");
  }
  const forged = await caller.refinery.generateSchema({
    stage: "score",
    arm: "single",
    description: "Score the keeper and explain the score in a bounded note.",
  });
  if (forged.kind !== "draft") {
    throw new Error("The forge did not produce a schema draft", { cause: forged });
  }
  const schema = await caller.refinery.createSchema({ name: forged.name, description: "", stage: "score", schema: forged.schema });
  const session = await caller.refinery.startSession({ characterId: character.id });
  const config = (await caller.refinery.getSession({ sessionId: session.id })).stageConfig;
  await caller.refinery.updateSession({ sessionId: session.id, patch: { stageConfig: { ...config, score: { kind: "custom", schemaId: schema.id } } } });
  await caller.refinery.runStage({ sessionId: session.id, stage: "score" });
  const revised = await caller.refinery.updateSchema({ schemaId: schema.id, patch: { schema: forged.schema, description: "Revised." } });
  expect(revised.version).toBeGreaterThan(schema.version);
  await caller.refinery.runStage({ sessionId: session.id, stage: "score" });

  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof RunsTabStory>(STORY, { characterId: character.id, sessionId: session.id });

  await expect(page.getByText(customRunChip(schema.version), { exact: true })).toHaveCount(1);
  await expect(page.getByText(customRunChip(revised.version), { exact: true })).toHaveCount(1);
});
