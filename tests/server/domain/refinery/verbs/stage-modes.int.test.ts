// A session set to a rewrite or analyze mode runs that mode's instructions and no other mode's: the stage config the client
// sends through `refinery.updateSession` reaches the prompt the model is given. The case tables are keyed on the contract
// tuples, so a new mode fails the table until it has a row.
// @subject packages/server/src/domain/refinery/substrate/refine-prompt.ts
// @subject packages/server/src/domain/refinery/verbs/run-stage.ts
// @subject packages/server/src/domain/refinery/verbs/update-session.ts

import { createCharacterSchema } from "@orb/contracts/character";
import type { RefineryAnalyzeMode, RefineryRewriteMode } from "@orb/contracts/refinery";
import { DEFAULT_REFINERY_STAGE_CONFIG, REFINERY_ANALYZE_MODES, REFINERY_PROSE_SLOTS, REFINERY_REWRITE_MODES } from "@orb/contracts/refinery";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";

const REWRITE_SLOTS = {
  conservative: REFINERY_PROSE_SLOTS["refinery.rewrite.mode.conservative"].text,
  balanced: REFINERY_PROSE_SLOTS["refinery.rewrite.mode.balanced"].text,
  expansive: REFINERY_PROSE_SLOTS["refinery.rewrite.mode.expansive"].text,
} as const satisfies Record<RefineryRewriteMode, string>;
const ANALYZE_SLOTS = {
  full: REFINERY_PROSE_SLOTS["refinery.analyze.mode.full"].text,
  iteration: REFINERY_PROSE_SLOTS["refinery.analyze.mode.iteration"].text,
  quick: REFINERY_PROSE_SLOTS["refinery.analyze.mode.quick"].text,
} as const satisfies Record<RefineryAnalyzeMode, string>;

test("each rewrite and analyze mode a session is set to runs its own instructions, and the born session runs the defaults", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const bodies: string[] = [];
  await using root = await createServerHarness({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        bodies.push(await request.clone().text());
      }
      return await corpus.execute(request);
    },
  });
  const principal = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  const caller = await root.internalCallerFor(root.ownerId);
  const character = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "mode-card", name: "Mode card", description: "A keeper of the orbital ledger." }),
  });
  const session = await caller.refinery.startSession({ characterId: character.id });
  expect(session.stageConfig).toEqual(DEFAULT_REFINERY_STAGE_CONFIG);

  /** The one request a stage run sent. */
  const sentBy = async (stage: "rewrite" | "analyze"): Promise<string> => {
    const before = bodies.length;
    await caller.refinery.runStage({ sessionId: session.id, stage });
    const sent = bodies.slice(before);
    expect(sent).toHaveLength(1);
    return sent[0] ?? "";
  };
  await caller.refinery.runStage({ sessionId: session.id, stage: "score" });

  for (const mode of REFINERY_REWRITE_MODES) {
    await caller.refinery.updateSession({
      sessionId: session.id,
      patch: { stageConfig: { ...DEFAULT_REFINERY_STAGE_CONFIG, rewrite: { kind: "fixed", mode } } },
    });
    const sent = await sentBy("rewrite");
    for (const other of REFINERY_REWRITE_MODES) {
      expect(sent.includes(JSON.stringify(REWRITE_SLOTS[other]).slice(1, -1)), `${mode} run carries ${other} instructions`).toBe(other === mode);
    }
  }
  for (const mode of REFINERY_ANALYZE_MODES) {
    await caller.refinery.updateSession({
      sessionId: session.id,
      patch: { stageConfig: { ...DEFAULT_REFINERY_STAGE_CONFIG, analyze: { kind: "fixed", mode } } },
    });
    const sent = await sentBy("analyze");
    for (const other of REFINERY_ANALYZE_MODES) {
      expect(sent.includes(JSON.stringify(ANALYZE_SLOTS[other]).slice(1, -1)), `${mode} run carries ${other} instructions`).toBe(other === mode);
    }
  }
});
