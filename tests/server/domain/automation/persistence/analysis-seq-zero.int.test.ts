// A cold lore pass over a room numbered from seq 0 summarizes that opening row and stores its
// automation_rule_state watermark (settledThroughSeq).
// @subject packages/server/src/domain/automation/engine/analysis-arm.ts
// @subject packages/server/src/domain/automation/contract/analysis.ts

import { createBookSchema } from "@orb/contracts/world-info";
import { automationRuleState } from "@orb/db";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  plantLegacyZeroCanon,
} from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { importTranscript, wireOf } from "../../chat/scenario-physical.ts";

const OPENING = "The opening oath is sworn at the old gate.";
// Well past the fresh window plus the protect tail, so only the settled window can carry the opening row.
// The automation constants have no package door for tests to import them through.
const ROWS = 100;

test("a cold lore pass over a room numbered from seq 0 summarizes that opening row", async () => {
  const replies = new Map(CORPUS_STRUCTURED_REPLIES);
  replies.set("run_analysis", JSON.stringify({ arcStatus: "active", updatedArc: null, successorArc: null, twistOps: [], lore: [] }));
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused reply",
    structuredReplies: replies,
    images: [],
  });
  await using h = await createChatRoot({ providerFetch: physical.execute, memoryEnabled: false });
  // One production import writes the whole history; a hundred committed messages cost seconds the case does not need.
  const chatId = await importTranscript(
    h,
    Array.from({ length: ROWS }, (_, index) => ({ user: true, text: index === 0 ? OPENING : `Beat ${index} at the gate.` })),
  );
  await plantLegacyZeroCanon(h.root, chatId);
  const book = await h.root.services.worldInfo.createBook({ principal: h.owner, input: createBookSchema.parse({ name: "Gate lore" }) });
  await h.root.services.worldInfo.attachToChat({ principal: h.owner, chatId, bookId: book.id });
  const rule = await h.root.services.automation.createRule({
    principal: h.owner,
    chatId,
    name: "Gate lore",
    trigger: { bus: "chat", type: "messageCommitted" },
    predicateCel: "false",
    timeZone: UTC_TIME_ZONE,
    actions: [{ type: "run_analysis", brief: "Record the gate's lore.", routes: { lore: { apply: "direct", bookId: book.id } } }],
  });
  await h.root.services.automation.setRuleEnabled({ principal: h.owner, ruleId: rule.id, enabled: true });
  const { outcome, bodies } = await wireOf(h, () => h.root.services.automation.runRuleNow({ principal: h.owner, ruleId: rule.id }));
  expect(outcome.outcome).toBe("fired");
  expect(bodies).toHaveLength(1);
  expect(JSON.stringify(bodies[0])).toContain(OPENING);
  const stored = await h.root.db.select({ state: automationRuleState.state }).from(automationRuleState).where(eq(automationRuleState.ruleId, rule.id)).get();
  expect(stored?.state).toMatchObject({ settledThroughSeq: expect.any(Number) });
});
