// @subject packages/server/src/domain/chat/engine/recover-narrative.ts
// @subject packages/server/src/domain/chat/engine/engine.ts
// A recovered turn keeps the runner's verdicts from BOTH passes: a refusal the provider raised on the first pass, whose terminal
// tool calls the turn keeps, still tells the room when the second pass is the one that wrote the prose.
import { builtinProvider, SHIPPED_PROMPT_CACHE } from "@orb/contracts/inference";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, toolUseBlock } from "@orb/testkit/node/helpers";
import type { RPG_TOOL_ROUND_TOOL_NAMES } from "#server/domain/rpg/substrate/extraction.ts";
import { MESSAGES_PATH } from "../scenario-physical.ts";

const MODEL = "claude-opus-5-5";
const SCENE_TOOL = "update_scene" satisfies (typeof RPG_TOOL_ROUND_TOOL_NAMES)[number];
const REFUSAL_CATEGORY = "cyber";
const NARRATIVE = "The keeper reaches the observatory.";

test("a recovered turn keeps the refusal the first pass raised, and its terminal calls", async () => {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the canonical Anthropic provider has no endpoint");
  }
  const hostname = new URL(endpoint).hostname;
  using plan = finiteReplies("recovery runner events", [
    anthropicSse([
      messageStart(MODEL),
      ...toolUseBlock(0, { id: "scene-1", name: SCENE_TOOL, inputJson: JSON.stringify({ location: "The observatory" }) }),
      ...messageEnd({ stopReason: "refusal", stopDetails: { type: "refusal", category: REFUSAL_CATEGORY, explanation: "blocked under the Usage Policy" } }),
    ]),
    anthropicSse(anthropicTextReply(MODEL, NARRATIVE)),
  ]);
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused recovery corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted recovery provider address: ${host}`)),
      },
    },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith(MESSAGES_PATH)) {
        request.signal.throwIfAborted();
        return plan.take();
      }
      return await corpus.execute(request);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "controlled-recovery-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    promptCache: SHIPPED_PROMPT_CACHE,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, extractionMode: "folded" });

  const codes: string[] = [];
  using subscriptions = new DisposableStack();
  subscriptions.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        codes.push(event.code);
      }
    }),
  );
  const outcome = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  await h.root.settleBackground();

  expect(outcome.messages).toMatchObject([{ role: "assistant", content: NARRATIVE }]);
  expect(await h.root.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).toMatchObject({
    ambient: { location: "The observatory" },
  });
  expect(codes).toEqual(["provider_refused"]);
});
