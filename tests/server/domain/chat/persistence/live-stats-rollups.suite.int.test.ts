// The live engine writer and a public reconcile over the same generated canon leave identical owner, character,
// daily and model rollup rows, and the selected variant row keeps its reasoning and SDK provenance sidecar.
// @subject packages/server/src/domain/chat/engine/engine.ts

import type { TurnOutcome } from "@orb/contracts/chat";
import { parseVariantMetadata, VARIANT_METADATA_REASONING_MS_KEY } from "@orb/contracts/chat";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { characterStats, chatGenerationObservations, dailyStats, messages, messageVariants, modelStats, ownerStats } from "@orb/db";
import { createFrozenClock, finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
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
  SDK_ROOM_MODEL,
  SDK_STATS_CACHE_1H,
  SDK_STATS_REPLY,
  SDK_STATS_THINKING,
  SECRET_BOX_TEST_KEY,
  scriptedSdkSpawner,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { captureSdkSessionRows } from "@orb/testkit/node/rows";
import { and, eq } from "drizzle-orm";

interface RollupSnapshot {
  readonly owner: readonly Omit<typeof ownerStats.$inferSelect, "id" | "computedAt">[];
  readonly characters: readonly Omit<typeof characterStats.$inferSelect, "id" | "computedAt">[];
  readonly days: readonly Omit<typeof dailyStats.$inferSelect, "id" | "computedAt">[];
  readonly models: readonly Omit<typeof modelStats.$inferSelect, "id" | "computedAt">[];
}

interface StatsReply {
  readonly text: string;
  readonly usage: { readonly promptTokens: number; readonly completionTokens: number; readonly cacheReadTokens: number; readonly cacheWriteTokens: number };
}

/** One reply on OpenAI's Responses stream, its usage on the terminal `response.completed` frame as the vendor sends it. */
function responsesStatsReply({ text, usage }: StatsReply): Response {
  const frame = (type: string, payload: Record<string, unknown>): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`;
  const response = { id: "resp-stats", ["created_at"]: 0, model: "gpt-6.2-sol" };
  const message = { type: "message", id: "msg-stats", content: [{ type: "output_text", text }] };
  return new Response(
    [
      frame("response.created", { response }),
      frame("response.output_item.added", { ["output_index"]: 0, item: { type: "message", id: "msg-stats" } }),
      frame("response.output_text.delta", { ["item_id"]: "msg-stats", ["output_index"]: 0, delta: text }),
      frame("response.output_text.done", { ["item_id"]: "msg-stats", ["output_index"]: 0, text }),
      frame("response.output_item.done", { ["output_index"]: 0, item: message }),
      frame("response.completed", {
        response: {
          ...response,
          usage: {
            ["input_tokens"]: usage.promptTokens,
            ["output_tokens"]: usage.completionTokens,
            ["input_tokens_details"]: { ["cached_tokens"]: usage.cacheReadTokens, ["cache_write_tokens"]: usage.cacheWriteTokens },
          },
        },
      }),
    ].join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

function stable<T extends { readonly computedAt: number; readonly id?: string }>(row: T): Omit<T, "id" | "computedAt"> {
  const { id: _id, computedAt: _computedAt, ...values } = row;
  return values;
}

async function rollups(h: ChatRoot): Promise<RollupSnapshot> {
  return {
    owner: (await h.root.db.select().from(ownerStats).where(eq(ownerStats.ownerId, h.owner.userId))).map(stable),
    characters: (await h.root.db.select().from(characterStats).orderBy(characterStats.characterId)).map(stable),
    days: (await h.root.db.select().from(dailyStats).where(eq(dailyStats.ownerId, h.owner.userId)).orderBy(dailyStats.bucketStart)).map(stable),
    models: (await h.root.db.select().from(modelStats).where(eq(modelStats.ownerId, h.owner.userId)).orderBy(modelStats.model)).map(stable),
  };
}

async function selected(h: ChatRoot): Promise<Pick<typeof messageVariants.$inferSelect, "metadata" | "reasoning"> | undefined> {
  return await h.root.db
    .select({ metadata: messageVariants.metadata, reasoning: messageVariants.reasoning })
    .from(messages)
    .innerJoin(messageVariants, eq(messages.selectedVariantId, messageVariants.id))
    .where(and(eq(messages.chatId, h.chatId), eq(messages.role, "assistant")))
    .get();
}

async function reasoningRoom(windows: readonly number[]): Promise<
  AsyncDisposable & {
    readonly h: ChatRoot;
    readonly turn: () => Promise<TurnOutcome>;
  }
> {
  await using construction = new AsyncDisposableStack();
  const clock = createFrozenClock();
  const nextWindow = construction.use(finiteReplies("physical reasoning", windows)).take;
  let reasoningSeen: PromiseWithResolvers<void> | undefined;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const h = construction.use(
    await createChatRoot({
      server: { clock },
      memoryEnabled: false,
      group: { output: "per-speaker", policy: "list" },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
          return await corpus.execute(request);
        }
        const windowMs = nextWindow();
        const seen = Promise.withResolvers<void>();
        reasoningSeen = seen;
        const onAbort = (): void => seen.reject(request.signal.reason);
        request.signal.addEventListener("abort", onAbort, { once: true });
        request.signal.throwIfAborted();
        const frames = [
          'data: {"choices":[{"delta":{"reasoning_content":"weighing the options"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"a considered reply"}}]}\n\n',
          `${terminalSseLine({ usage: { promptTokens: 10, completionTokens: 20 } })}\n\ndata: [DONE]\n\n`,
        ];
        let index = 0;
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream<Uint8Array>(
            {
              async pull(controller): Promise<void> {
                if (index === 1) {
                  // Advance only after the real reducer's durable reasoning delta has reached the live bus.
                  await seen.promise;
                  clock.advance(windowMs);
                }
                const frame = frames[index++];
                if (frame === undefined) {
                  request.signal.removeEventListener("abort", onAbort);
                  controller.close();
                } else {
                  controller.enqueue(encoder.encode(frame));
                }
              },
              cancel(): void {
                request.signal.removeEventListener("abort", onAbort);
                seen.resolve();
              },
            },
            { highWaterMark: 0 },
          ),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    }),
  );
  const unsubscribe = h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.chatId === h.chatId && event.type === "delta" && event.delta.kind === "reasoning") {
      reasoningSeen?.resolve();
    }
  });
  construction.defer(unsubscribe);
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, reasoning: { mode: "adaptive", enabled: true } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { reasoningKeys: ["reasoning_content"] } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { reasoningKeys: ["reasoning_content"] } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const turn = async (): Promise<TurnOutcome> => {
    const character = h.characters[0];
    if (character === undefined) {
      throw new Error("the real reasoning room has no seated character");
    }
    return await h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: character.id });
  };
  const lifetime = construction.move();
  return { h, turn, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

test("new-slot + swipe + continue + reviewed impersonate commit: no drift vs reconcileStats", async () => {
  const replies = [
    { text: "the first reply here", usage: { promptTokens: 10, completionTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 3 } },
    { text: "an alternative and longer take", usage: { promptTokens: 12, completionTokens: 25, cacheReadTokens: 6, cacheWriteTokens: 4 } },
    { text: " and even more", usage: { promptTokens: 3, completionTokens: 8, cacheReadTokens: 1, cacheWriteTokens: 1 } },
    { text: "the user speaks next", usage: { promptTokens: 4, completionTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  ];
  using plan = finiteReplies("physical stats", replies);
  const endpoint = builtinProvider(OPENAI_PROVIDER_ID)?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the canonical OpenAI provider has no fixed endpoint");
  }
  const hostname = new URL(endpoint).hostname;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted native stats address resolution: ${host}`)),
      },
    },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      // A GPT turn goes to Responses, the model's native api, when that route carries it whole; a turn Responses
      // cannot carry goes to chat completions. Each answers the next reply with the same usage.
      if (request.method === "POST" && path.endsWith("/responses")) {
        return responsesStatsReply(plan.take());
      }
      if (request.method !== "POST" || !path.endsWith("/chat/completions")) {
        return await corpus.execute(request);
      }
      const reply = plan.take();
      // The official OpenAI route reads its stream through the OpenAI SDK's chunk schema, which requires the id,
      // `created`, model and choice index every OpenAI chunk carries.
      const chunk = (fields: string): string =>
        `data: {"id":"chatcmpl-stats","object":"chat.completion.chunk","created":0,"model":"gpt-6.2-sol",${fields}}\n\n`;
      const { promptTokens, completionTokens, cacheReadTokens, cacheWriteTokens } = reply.usage;
      return new Response(
        [
          chunk(`"choices":[{"index":0,"delta":{"content":${JSON.stringify(reply.text)}},"finish_reason":null}]`),
          chunk(`"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]`),
          chunk(
            `"choices":[],"usage":{"prompt_tokens":${promptTokens},"completion_tokens":${completionTokens},"total_tokens":${promptTokens + completionTokens},"prompt_tokens_details":{"cached_tokens":${cacheReadTokens},"cache_write_tokens":${cacheWriteTokens}}}`,
          ),
          "data: [DONE]\n\n",
        ].join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: OPENAI_PROVIDER_ID, key: "controlled-stats-native-openai-token" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "gpt-6.2-sol",
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 } },
      server: { detectServer: false },
      routes: [
        {
          route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null },
          features: { pricing: { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 0.1, cacheWritePerMTok: 0.5 } },
        },
        {
          route: { wire: WIRE.openaiCompat, api: "responses", path: null },
          features: { pricing: { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 0.1, cacheWritePerMTok: 0.5 } },
        },
        {
          route: { wire: WIRE.openaiCompat, api: null, path: null },
          features: { pricing: { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 0.1, cacheWritePerMTok: 0.5 } },
        },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const generated = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  expect(generated.aborted).toBe(false);
  expect(generated.messages).toHaveLength(1);
  const source = generated.messages[0];
  if (source === undefined) {
    throw new Error("the real stats generate committed no assistant slot");
  }
  const firstGeneration = await rollups(h);
  for (const grain of ["owner", "characters", "days", "models"] as const) {
    expect(firstGeneration[grain]).toMatchObject([{ tokensIn: 10, tokensOut: 20 }]);
    expect(firstGeneration[grain]).toHaveLength(1);
    expect(firstGeneration[grain][0]?.costUsd).toBeCloseTo(0.000_044, 12);
  }
  for (const grain of ["owner", "characters", "days"] as const) {
    expect(firstGeneration[grain]).toMatchObject([{ assistantTurns: 1 }]);
  }
  for (const grain of ["owner", "models"] as const) {
    expect(firstGeneration[grain]).toMatchObject([{ cacheReadTokens: 5, cacheWriteTokens: 3 }]);
  }
  expect(firstGeneration.models).toMatchObject([{ generations: 1 }]);
  expect(firstGeneration.owner[0]?.ownerId).toBe(h.owner.userId);
  expect(firstGeneration.characters[0]?.characterId).toBe(source.characterId);
  expect(firstGeneration.models[0]?.model).toBe(connection.model);
  expect((await h.root.services.chat.swipe({ principal: h.owner, chatId: h.chatId, messageId: source.id })).aborted).toBe(false);
  expect((await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: source.id })).aborted).toBe(false);
  const beforeDraft = await rollups(h);
  const canonBeforeDraft = await h.root.db.select().from(messages).where(eq(messages.chatId, h.chatId)).orderBy(messages.seq);
  const variantsBeforeDraft = await h.root.db.select().from(messageVariants).where(eq(messageVariants.messageId, source.id)).orderBy(messageVariants.idx);
  let draft = "";
  for await (const { delta } of h.root.services.chat.impersonateStream({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })) {
    draft += delta;
  }
  expect(draft).toBe("the user speaks next");
  const afterDraft = await rollups(h);
  expect(afterDraft.characters).toEqual(beforeDraft.characters);
  for (const grain of ["owner", "models", "days"] as const) {
    expect(afterDraft[grain]).toEqual(
      beforeDraft[grain].map((row) => ({
        ...row,
        tokensIn: row.tokensIn + 4,
        tokensOut: row.tokensOut + 6,
        tokensInMeasuredSamples: row.tokensInMeasuredSamples + 1,
        tokensOutMeasuredSamples: row.tokensOutMeasuredSamples + 1,
        costUsd: row.costUsd + 0.000_016,
        costSamples: row.costSamples + 1,
        // The provider reported no cost for the draft, so the route's price produced it.
        estimatedCostUsd: present(row.estimatedCostUsd) + 0.000_016,
      })),
    );
  }
  const observedDraft = await h.root.db.select().from(chatGenerationObservations).where(eq(chatGenerationObservations.chatId, h.chatId));
  expect(observedDraft).toMatchObject([
    {
      funderUserId: h.owner.userId,
      connectionId: connection.id,
      sourceMessageId: null,
      sourceVariantId: null,
      tokensIn: 4,
      tokensOut: 6,
      costUsd: 0.000_016,
      costProvenance: "estimated",
    },
  ]);
  expect(observedDraft).toHaveLength(1);
  expect(await h.root.db.select().from(messages).where(eq(messages.chatId, h.chatId)).orderBy(messages.seq)).toEqual(canonBeforeDraft);
  expect(await h.root.db.select().from(messageVariants).where(eq(messageVariants.messageId, source.id)).orderBy(messageVariants.idx)).toEqual(
    variantsBeforeDraft,
  );
  await h.root.services.stats.reconcile(h.owner.userId);
  const reconciledDraft = await rollups(h);
  expect(afterDraft.characters).toHaveLength(1);
  const characterBefore = afterDraft.characters[0];
  const characterAfter = reconciledDraft.characters[0];
  if (characterBefore === undefined || characterAfter === undefined) {
    throw new Error("the real stats workload lost its character rollup");
  }
  // Live inverses and a canon rebuild accumulate USD doubles in different orders.
  expect(characterAfter.costUsd).toBeCloseTo(characterBefore.costUsd, 12);
  expect(characterAfter.estimatedCostUsd).toBeCloseTo(present(characterBefore.estimatedCostUsd), 12);
  expect(reconciledDraft).toEqual({
    ...afterDraft,
    characters: [{ ...characterBefore, costUsd: characterAfter.costUsd, estimatedCostUsd: characterAfter.estimatedCostUsd }],
  });
  const committed = await h.root.services.chat.commitMessage({ principal: h.owner, chatId: h.chatId, content: draft });
  expect(committed.aborted).toBe(false);
  expect(committed.messages).toMatchObject([{ role: "user", content: draft, authorUserId: h.owner.userId }]);
  const live = await rollups(h);
  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await rollups(h)).toEqual(live);
  expect(live.owner).toMatchObject([{ assistantTurns: 1, swipes: 1, userTurns: 1, variantMessages: 1, maxContextTokens: 32_000 }]);
  expect(live.owner[0]?.costUsd).toBeGreaterThan(0);
  expect(live.owner[0]?.cacheReadTokens).toBeGreaterThan(0);
  expect(live.owner[0]?.cacheWriteTokens).toBeGreaterThan(0);
});

test("new-slot assistant WITH reasoning: the live model reasoning column equals a canon rebuild", async () => {
  await using fixture = await reasoningRoom([400]);
  const outcome = await fixture.turn();
  expect(outcome.aborted).toBe(false);
  expect(outcome.messages).toHaveLength(1);
  const live = await rollups(fixture.h);
  await fixture.h.root.services.stats.reconcile(fixture.h.owner.userId);
  expect(await rollups(fixture.h)).toEqual(live);
  expect(live.owner).toMatchObject([{ reasoningGenerations: 1 }]);
  expect(live.models).toMatchObject([{ reasoningGenerations: 1 }]);
  expect(live.characters).toMatchObject([{ reasoningGenerations: 1 }]);
});

test("a real turn stamps gen bounds → owner/model gen-time > 0", async () => {
  await using fixture = await reasoningRoom([400]);
  const outcome = await fixture.turn();
  expect(outcome.aborted).toBe(false);
  expect(outcome.messages).toHaveLength(1);
  const live = await rollups(fixture.h);
  expect(live.owner[0]?.genTimeMs).toBeGreaterThan(0);
  expect(live.owner[0]?.genSamples).toBe(1);
  expect(live.models[0]?.genTimeMs).toBeGreaterThan(0);
});

test("a streamed reasoning turn persists metadata.reasoning_duration and both writers roll it into reasoning_ms", async () => {
  await using fixture = await reasoningRoom([400]);
  const outcome = await fixture.turn();
  expect(outcome.aborted).toBe(false);
  expect(outcome.messages).toHaveLength(1);
  expect(parseVariantMetadata((await selected(fixture.h))?.metadata)[VARIANT_METADATA_REASONING_MS_KEY]).toBe(400);
  const live = await rollups(fixture.h);
  expect(live.owner).toMatchObject([{ reasoningMs: 400 }]);
  expect(live.models).toMatchObject([{ reasoningMs: 400 }]);
  await fixture.h.root.services.stats.reconcile(fixture.h.owner.userId);
  const rebuilt = await rollups(fixture.h);
  expect(rebuilt).toEqual(live);
  expect(rebuilt.owner).toMatchObject([{ reasoningMs: 400 }]);
});

test("new-slot reasoning turn, then a reasoning continue: the row and the live rollup both settle on the continuation's window", async () => {
  await using fixture = await reasoningRoom([400, 150]);
  const initial = await fixture.turn();
  expect(initial.aborted).toBe(false);
  expect(initial.messages).toHaveLength(1);
  const source = initial.messages[0];
  if (source === undefined) {
    throw new Error("the actual reasoning turn committed no assistant");
  }
  const outcome = await fixture.h.root.services.chat.continueTurn({ principal: fixture.h.owner, chatId: fixture.h.chatId, messageId: source.id });
  expect(outcome.aborted).toBe(false);
  expect(parseVariantMetadata((await selected(fixture.h))?.metadata)[VARIANT_METADATA_REASONING_MS_KEY]).toBe(150);
  const live = await rollups(fixture.h);
  await fixture.h.root.services.stats.reconcile(fixture.h.owner.userId);
  const rebuilt = await rollups(fixture.h);
  expect(live.owner).toMatchObject([{ reasoningMs: 150 }]);
  expect(rebuilt.owner).toMatchObject([{ reasoningMs: 150 }]);
  expect(live.models[0]?.reasoningMs).toBe(rebuilt.models[0]?.reasoningMs);
  expect(rebuilt).toEqual(live);
});

test("native SDK provenance persists beside the actual reasoning window in one parsed sidecar", async () => {
  const spawn = scriptedSdkSpawner({ kind: "stats" });
  let child: ReturnType<typeof spawn> | undefined;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused SDK stats HTTP reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      providerFetch: corpus.execute,
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        sdkSpawn: (options) => {
          child = spawn(options);
          return child;
        },
      },
    }),
  );
  const opening = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  expect(opening.aborted).toBe(false);
  expect(opening.messages).toHaveLength(1);
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "claude-sub", key: "controlled-stats-native-sdk-token" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "claude-sub",
    credentialId: credential.id,
    baseUrl: null,
    model: SDK_ROOM_MODEL,
    allowBackground: true,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  await h.root.services.chat.commitMessage({ principal: h.owner, chatId: h.chatId, content: "The native stats ledger begins." });
  let reasoningEvents = 0;
  construction.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === h.chatId && event.type === "delta" && event.delta.kind === "reasoning") {
        reasoningEvents += 1;
        h.root.clock.advance(400);
        if (child === undefined || !child.kill("SIGUSR2")) {
          throw new Error("the controlled native stats child is unavailable at its reasoning boundary");
        }
      }
    }),
  );
  const outcome = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  expect(outcome.aborted).toBe(false);
  expect(outcome.messages).toMatchObject([{ role: "assistant", content: SDK_STATS_REPLY, reasoning: SDK_STATS_THINKING }]);
  expect(reasoningEvents).toBe(1);
  const rows = await captureSdkSessionRows(h.root.db, h.chatId, connection.id);
  expect(rows).toHaveLength(1);
  const nativeVariantId = outcome.messages[0]?.selectedVariantId;
  if (nativeVariantId === undefined) {
    throw new Error("the actual native stats reply has no selected variant");
  }
  const nativeVariant = await h.root.db
    .select({ metadata: messageVariants.metadata })
    .from(messageVariants)
    .where(eq(messageVariants.id, nativeVariantId))
    .get();
  const sidecar = parseVariantMetadata(nativeVariant?.metadata);
  expect(sidecar).toMatchObject({
    [VARIANT_METADATA_REASONING_MS_KEY]: 400,
    providerMetadata: {
      wire: "agent-sdk",
      warmSpareClaimed: true,
      sdkSessionId: rows[0]?.sdkSessionId,
      cacheCreation1hTokens: SDK_STATS_CACHE_1H,
      // The result frame's usage, whole: what no typed field reads.
      raw: { usage: { ["output_tokens"]: expect.any(Number) } },
    },
  });
  const arm = sidecar.providerMetadata;
  expect(arm !== undefined && arm.wire === WIRE.agentSdk && arm.warmSpareClaimed).toBe(true);
});
