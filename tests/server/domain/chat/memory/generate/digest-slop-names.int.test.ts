// @subject packages/server/src/domain/chat/memory/generate/digests.ts
// A live memory digest for one room sends that room's names, whole and by word, so an antislop summarizer applies
// the preset's slop list with the room's own names allowed.

import { createCharacterSchema } from "@orb/contracts/character";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { jsonValueSchema } from "@orb/kit/json";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SUMMARIZE_TRANSCRIPT_MARKER,
  summaryReply,
} from "@orb/testkit/node/composed";

const CHARACTER = "Mary Jane Watson";
const SLOP_LIST = "flashnext";

/** The summarizer connection behind an antislop proxy, so a slop list and its allow list ride the body. */
const ANTISLOP: DeclaredCapability = {
  kind: "generation",
  generation: { input: ["text"], context: { window: 32_000 } },
  server: { detectServer: false },
  routes: [
    { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { antislop: true } },
    { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { antislop: true } },
  ],
};

test("a live digest turn sends the room's names, whole and by word, beside the preset's slop list", async () => {
  using plan = finiteReplies("digest names", ["Mary Jane lifts the camera.", "The flash goes off over the river."]);
  const digests: Record<string, unknown>[] = [];
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: (body): string => {
      if (body.includes(SUMMARIZE_TRANSCRIPT_MARKER)) {
        const parsed = jsonValueSchema.parse(JSON.parse(body));
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          digests.push(parsed);
        }
        return summaryReply({ anchor: "River photographs", facts: "Mary Jane photographs the river.", keywords: ["river"] });
      }
      return plan.take();
    },
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    providerFetch: physical.execute,
    memoryEnabled: true,
    memoryDefaults: { mode: "mixA", blockSize: 2, verbatimWindow: 0, maxTier: 0 },
    characters: [createCharacterSchema.parse({ handle: "mj", name: CHARACTER, description: "A photographer." })],
    promptConfig: { ...DEFAULT_PROMPT_CONFIG, params: { slopList: SLOP_LIST } },
  });
  await h.caller.settings.updateUserSettingsSection({ section: "seeds", patch: { summarizePreset: { kind: "same-as-chat" } } });
  const bindings = await h.root.services.connection.listBindings({ signal: new AbortController().signal, principal: h.owner });
  // The room's text connection serves both the turn and the summarizer; the embedder stays as it is.
  const connectionId = bindings.find(({ task }) => task === "chat")?.binding?.connectionId;
  if (connectionId === undefined || connectionId === null) {
    throw new Error("the memory room has no chat connection");
  }
  await h.root.services.connection.update({ principal: h.owner, connectionId, patch: { declared: ANTISLOP } });
  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the memory room has no character");
  }
  for (let turn = 0; turn < 2; turn += 1) {
    expect((await h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: character.id })).aborted).toBe(false);
    await h.root.settleBackground();
  }

  expect(digests.length).toBeGreaterThan(0);
  for (const body of digests) {
    // Control: the slop list rides, so the allow list beside it is the proxy's own field and not an absent one.
    expect(body["slop_list"]).toBe(SLOP_LIST);
    expect(body["slop_allow"]).toEqual([CHARACTER, "Mary", "Jane", "Watson", DEFAULT_PERSONA_NAME]);
  }
});
