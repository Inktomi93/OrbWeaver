// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// @subject packages/server/src/domain/chat/persistence/canon-write.ts
// @subject packages/server/src/domain/chat/verbs/fork.ts
// A preset that asks for token logprobs on a connection whose route returns them stores the reply's scored tokens on
// the variant, and the host's wire read hands them back. The tokens follow the body they score: a continue appends
// its own, an edit or an undone continue clears them, and a fork keeps them only for a host, since they are host-plane
// data a member never reads. The provider's stream is the only scripted edge: every other call the turn makes goes
// to the corpus provider.

import { createCharacterSchema } from "@orb/contracts/character";
import type { TokenLogprob } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId, MessageId, MessageVariantId } from "@orb/kit/ids";
import { makePromptConfig, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedChatInvite,
  seedCorpusActors,
} from "@orb/testkit/node/composed";

type Harness = Awaited<ReturnType<typeof createServerHarness>>;
type Principal = Awaited<ReturnType<Harness["principalFor"]>>;

const DEPTH = 2;
const REPLY = "Sunshine";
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

/** The provider: a chat stream that asks for logprobs is answered with the scored stream and its depth recorded;
 *  everything else goes to the corpus provider. */
function scoredProvider(asked: unknown[]): typeof fetch {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "Hi there",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      const body: unknown = await request.clone().json();
      if (isPlainObject(body) && body["logprobs"] === true) {
        asked.push(body["top_logprobs"]);
        return new Response(scoredSse(), { status: 200, headers: { "content-type": "text/event-stream" } });
      }
    }
    return await corpus.execute(request);
  };
}

interface ScoredRoom {
  readonly owner: Principal;
  readonly chatId: ChatId;
  readonly messageId: MessageId;
  readonly variantId: MessageVariantId;
}

/** A room whose owner's preset asks for logprobs on a connection that states them, after one scored reply. */
async function scoredRoom(root: Harness, asked: readonly unknown[]): Promise<ScoredRoom> {
  const { owner } = await seedCorpusActors(root);
  // The corpus connection, stating the route's logprob depth as a user's own declaration would.
  const scored = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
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
  const assistant = present(outcome.messages.find((message) => message.role === "assistant"));
  return { owner, chatId: room.chat.id, messageId: assistant.id, variantId: assistant.selectedVariantId };
}

async function storedLogprobs(root: Harness, principal: Principal, chatId: ChatId, variantId: MessageVariantId): Promise<readonly TokenLogprob[] | null> {
  return (await root.services.chat.getVariantWire({ principal, chatId, variantId })).logprobs;
}

test("a turn that asks for logprobs stores the reply's scored tokens on its variant, and the wire read returns them", async () => {
  const asked: unknown[] = [];
  await using root = await createServerHarness({ providerFetch: scoredProvider(asked) });
  const room = await scoredRoom(root, asked);
  const wire = await root.services.chat.getVariantWire({ principal: room.owner, chatId: room.chatId, variantId: room.variantId });
  expect(wire.logprobs).toEqual(SCORED);
  expect(wire.params).toMatchObject({ logprobs: DEPTH });
});

test("a continue appends its own scored tokens after the base's, and undoing it clears them", async () => {
  const asked: unknown[] = [];
  await using root = await createServerHarness({ providerFetch: scoredProvider(asked) });
  const room = await scoredRoom(root, asked);
  await root.services.chat.continueTurn({ principal: room.owner, chatId: room.chatId, messageId: room.messageId });
  expect(await storedLogprobs(root, room.owner, room.chatId, room.variantId)).toEqual([...SCORED, ...SCORED]);

  const undone = await root.services.chat.undoContinue({ principal: room.owner, chatId: room.chatId, messageId: room.messageId });
  expect(undone.content, "the premise: the undo restored the base body").toBe(REPLY);
  expect(await storedLogprobs(root, room.owner, room.chatId, room.variantId)).toBeNull();
});

test("an edit clears the scored tokens, since the authored body is not what the model scored", async () => {
  const asked: unknown[] = [];
  await using root = await createServerHarness({ providerFetch: scoredProvider(asked) });
  const room = await scoredRoom(root, asked);
  expect(await storedLogprobs(root, room.owner, room.chatId, room.variantId), "the premise: the reply was scored").toEqual(SCORED);
  await root.services.chat.editMessage({ principal: room.owner, chatId: room.chatId, messageId: room.messageId, content: "Moonlight" });
  expect(await storedLogprobs(root, room.owner, room.chatId, room.variantId)).toBeNull();
});

/** The fork's copy of the room's one assistant reply, read as the fork's host. */
async function forkedLogprobs(root: Harness, principal: Principal, forkId: ChatId): Promise<readonly TokenLogprob[] | null> {
  const { messages } = await root.services.chat.listMessages({ principal, chatId: forkId });
  const copied = present(messages.find((message) => message.role === "assistant"));
  return await storedLogprobs(root, principal, forkId, copied.selectedVariantId);
}

test("a fork keeps the scored tokens for the room's host and drops them for a member, who never read them", async () => {
  const asked: unknown[] = [];
  await using root = await createServerHarness({ providerFetch: scoredProvider(asked) });
  const room = await scoredRoom(root, asked);

  // The control: the host's own fork copies them.
  const hostFork = await root.services.chat.forkChat({ principal: room.owner, chatId: room.chatId });
  expect(await forkedLogprobs(root, room.owner, hostFork.chat.id)).toEqual(SCORED);

  const member = await root.principalFor((await root.actor()).id);
  const invite = await seedChatInvite(root, { principal: room.owner, chatId: room.chatId, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invite.inviteId });
  // A member forks only once the host has left; the fork makes them its host, who reads every byte of it.
  await root.services.chat.selfLeave({ principal: room.owner, chatId: room.chatId });
  const memberFork = await root.services.chat.forkChat({ principal: member, chatId: room.chatId });
  expect(await forkedLogprobs(root, member, memberFork.chat.id)).toBeNull();
});
