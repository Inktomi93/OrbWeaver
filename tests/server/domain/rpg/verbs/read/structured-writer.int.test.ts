// A game's born-state round needs a structured writer, and a call the model is merely offered is not one: on a row
// whose only structured vehicle is the offered tool, `getGame` answers that the game cannot populate; the row that
// also forces a named tool can.
// @subject packages/server/src/domain/rpg/substrate/readonly-axis.ts
// @subject packages/server/src/domain/rpg/verbs/read/get-game.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";

/** Binds the room's chat task to a custom row that calls tools and states no structured output. */
async function bindToolRow(h: ChatRoot, namedChoice: boolean): Promise<void> {
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: [] }, tools: { parallel: false, namedChoice } },
      server: { detectServer: false },
    },
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: row.id });
}

test("a game on a row whose model is only offered tools cannot populate, and the row that forces a named tool can", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No reply is asked for.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({ memoryEnabled: false, providerFetch: corpus.execute });
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });

  await bindToolRow(h, false);
  expect(await h.root.services.rpg.getGame({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).toMatchObject({
    canPopulate: false,
  });

  // Positive control: the same row with a named tool choice has the forced-tool writer.
  await bindToolRow(h, true);
  expect(await h.root.services.rpg.getGame({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).toMatchObject({
    canPopulate: true,
  });
});
