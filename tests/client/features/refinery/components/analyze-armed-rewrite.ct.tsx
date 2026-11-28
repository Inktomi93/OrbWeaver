// @subject packages/client/src/features/refinery/surfaces/refinery-content-surface.tsx
// Analyze judges the rewrite the host armed for apply, not the newest one: with an earlier round's rewrite in force, Run analyze sends
// that round, and the verdict it lands names the same rewrite it judged. Production entry: the registry's Refinery workbench over a real
// session with two rewrites, one armed, the analyze run through the server's own verb. Layer: Playwright CT. Red: a Run analyze that
// always judges the latest rewrite, so the verdict names the round the host did not choose.

import { createCharacterSchema } from "@orb/contracts/character";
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
import { refineryRunStageName } from "#client/features/refinery/lib/refinery-names.ts";
import type { RefineryArmedRewriteStory } from "./_action-groups-stories.tsx";

const STORY = "tests/client/features/refinery/components/_action-groups-stories/RefineryArmedRewriteStory";

test("Run analyze judges the rewrite armed for apply, not the newest", async ({ mount, page }) => {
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
  const card = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "armed-keeper", name: "Armed keeper", description: "The original observatory keeper." }),
  });
  const session = await caller.refinery.startSession({ characterId: card.id });
  await caller.refinery.updateSession({ sessionId: session.id, patch: { selection: { fields: ["description"] } } });
  const earlier = await caller.refinery.submitManualRewrite({ sessionId: session.id, fields: [{ field: "description", text: "The first rewrite." }] });
  const latest = await caller.refinery.submitManualRewrite({ sessionId: session.id, fields: [{ field: "description", text: "The second rewrite." }] });
  expect(latest.id).not.toBe(earlier.id);
  await routeTrpc(
    page,
    serveCorpusProcedures(caller, [
      "sessions.me",
      "settings.getUserSettings",
      "refinery.getSession",
      "character.get",
      "character.list",
      "refinery.listSessions",
      "refinery.listRuns",
      "refinery.preflight",
      "refinery.runStage",
    ]),
  );
  await mount<typeof RefineryArmedRewriteStory>(STORY, { sessionId: session.id, armedRewriteId: earlier.id });
  await page.getByRole("button", { name: refineryRunStageName("analyze"), exact: true }).click();

  await expect
    .poll(async () => (await caller.refinery.listRuns({ sessionId: session.id })).find((run) => run.stage === "analyze")?.sourceRunId)
    .toBe(earlier.id);
});
