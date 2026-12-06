// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// A preset that asks for token logprobs on a connection whose route returns them stores the reply's scored tokens on
// the variant, and the host's wire read hands them back. The provider's stream is the only scripted edge: every other
// call the turn makes goes to the corpus provider.

import { createCharacterSchema } from "@orb/contracts/character";
import type { TokenLogprob } from "@orb/contracts/chat";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import { makePromptConfig } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusActors,
} from "@orb/testkit/node/composed";

const DEPTH = 2;
const SCORED: readonly TokenLogprob[] = [
  {
    token: "Sun",
    logprob: -1.4,
    top: [
      { token: "Sure", logprob: -0.52 },
      { token: "Sun", logprob: -1.4 },
    ],
  },
  {
    token: "shine",
    logprob: -0.53,
    top: [
      { token: "shine", logprob: -0.53 },
      { token: "set", logprob: -1.1 },
    ],
  },
];

/** The vendor's scored stream: one chunk per token, each carrying its own logprobs, then the stop chunk with usage. */
function scoredSse(): string {
  const frame = (choice: Record<string, unknown>, usage?: Record<string, number>): string =>
    `data: ${JSON.stringify({ id: "gen-scored", object: "chat.completion.chunk", created: 1, model: CORPUS_TEXT_MODEL, choices: [{ index: 0, ...choice }], ...(usage === undefined ? {} : { usage }) })}\n\n`;
  const tokens = SCORED.map(({ token, logprob, top }) =>
    frame({ delta: { content: token }, ["finish_reason"]: null, logprobs: { content: [{ token, logprob, ["top_logprobs"]: top }] } }),
  );
  return `${tokens.join("")}${frame({ delta: {}, ["finish_reason"]: "stop" }, { ["prompt_tokens"]: 10, ["completion_tokens"]: 2, ["total_tokens"]: 12 })}data: [DONE]\n\n`;
}

test("a turn that asks for logprobs stores the reply's scored tokens on its variant, and the wire read returns them", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "Hi there",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const asked: unknown[] = [];
  await using root = await createServerHarness({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
        const body: unknown = await request.clone().json();
        if (isPlainObject(body) && body["logprobs"] === true) {
          asked.push(body["top_logprobs"]);
          return new Response(scoredSse(), { status: 200, headers: { "content-type": "text/event-stream" } });
        }
      }
      return await corpus.execute(request);
    },
  });
  const { owner } = await seedCorpusActors(root);
  // The corpus connection, stating the route's logprob depth as a user's own declaration would.
  const scored = await root.services.connection.create({
    principal: owner,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: ["schema"] }, logprobs: { maxDepth: 20 } },
      server: { detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal: owner, task: "chat", connectionId: scored.id });
  const caller = await root.internalCallerFor(owner.userId);
  const preset = await caller.preset.create({
    name: "Scored replies",
    kind: "custom",
    config: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, logprobs: DEPTH } }),
  });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  const card = await caller.character.create({ input: createCharacterSchema.parse({ handle: "scored", name: "Aria", description: "A bold knight." }) });
  const room = await caller.chat.startChat({ characterIds: [card.id], opening: "none" });

  const outcome = await root.services.chat.send({ principal: owner, chatId: room.chat.id, content: "Hello" });
  expect(outcome.aborted).toBe(false);
  expect(asked, "the premise: the turn asked the route for the preset's depth").toEqual([DEPTH]);

  const assistant = outcome.messages.find((message) => message.role === "assistant");
  if (assistant === undefined) {
    throw new Error("the turn returned no assistant message");
  }
  const wire = await root.services.chat.getVariantWire({ principal: owner, chatId: room.chat.id, variantId: assistant.selectedVariantId });
  expect(wire.logprobs).toEqual(SCORED);
  expect(wire.params).toMatchObject({ logprobs: DEPTH });
});
