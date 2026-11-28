// A stage-config patch names only the stages the caller picked and merges onto the stored config, so two picks made inside one round
// trip both land. A caller that sent the whole config from a stale view restored the first pick's stage to its old value.
// @subject packages/server/src/domain/refinery/verbs/update-session.ts
// @subject packages/server/src/transport/trpc/routers/refinery.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { DEFAULT_REFINERY_STAGE_CONFIG } from "@orb/contracts/refinery";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

test("a patch naming one stage keeps the stages a racing pick already set", async () => {
  await using root = await createServerHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const character = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "delta-card", name: "Delta card", description: "A keeper of the orbital ledger." }),
  });
  const session = await caller.refinery.startSession({ characterId: character.id });
  expect(session.stageConfig).toEqual(DEFAULT_REFINERY_STAGE_CONFIG);

  // Both picks were made from the born view, so neither knows of the other.
  await caller.refinery.updateSession({ sessionId: session.id, patch: { stageConfig: { rewrite: { kind: "fixed", mode: "expansive" } } } });
  const after = await caller.refinery.updateSession({ sessionId: session.id, patch: { stageConfig: { analyze: { kind: "fixed", mode: "quick" } } } });

  expect(after.stageConfig).toEqual({
    score: DEFAULT_REFINERY_STAGE_CONFIG.score,
    rewrite: { kind: "fixed", mode: "expansive" },
    analyze: { kind: "fixed", mode: "quick" },
  });
});
