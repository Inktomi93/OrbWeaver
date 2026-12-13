// @subject packages/server/src/domain/connection/verbs/bindings.ts
// @subject packages/server/src/domain/chat/verbs/read.ts
// An Ollama model no Modelfile pins runs a guessed window even though the route sends it: the server states only the
// trained maximum, so nobody stated the number a turn runs. The familiar is refused on it and the chat preview calls the
// window unknown. A pinned model states its window, and a preset's Max context states one for the chat; both are the
// controls, so the refusal and the flag are about the guess and not about the route. The connection's own override is
// the remedy the refusal names: it states the window, so the familiar hatches.
import { BUDDY_TASK, CONNECTION_OP_CODES, WIRE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { makePromptConfig } from "@orb/testkit/iso";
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

const TRAINED_WINDOW = 32_768;
const PINNED_WINDOW = 16_384;
const PRESET_WINDOW = 24_000;
const DECLARED_WINDOW = 20_000;

/** The native server's model card: the trained maximum, and the Modelfile's `num_ctx` pin when there is one. */
function nativeCatalogReply(path: string, pin: number | undefined): Response | undefined {
  if (path.endsWith("/api/version")) {
    return Response.json({ version: "0.15.5" });
  }
  if (path.endsWith("/api/ps")) {
    return Response.json({ models: [] });
  }
  if (path.endsWith("/api/show")) {
    return Response.json({
      ...(pin === undefined ? {} : { parameters: `num_ctx ${String(pin)}` }),
      ["model_info"]: { ["general.architecture"]: "orb_fixture", ["orb_fixture.context_length"]: TRAINED_WINDOW },
      capabilities: ["completion", "tools"],
    });
  }
  return undefined;
}

/** A room whose chat is bound to the native model ({@link chatConnectionOf} reads the binding back). */
async function nativeRoom(pin: number | undefined, maxContextTokens: number | undefined, window?: number): Promise<ChatRoot> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      promptConfig: makePromptConfig(maxContextTokens === undefined ? {} : { params: { maxContextTokens } }),
      memoryEnabled: false,
      providerFetch: async (input, init): Promise<Response> => {
        const request = new Request(input, init);
        return nativeCatalogReply(new URL(request.url).pathname, pin) ?? (await corpus.execute(request));
      },
    }),
  );
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "ollama",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { tools: { parallel: false }, ...(window === undefined ? {} : { context: { window } }) },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { nativeChat: "ollama" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { nativeChat: "ollama" } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  construction.move();
  return h;
}

async function chatConnectionOf(h: ChatRoot): Promise<UserConnectionId> {
  const bound = (await h.caller.connection.listBindings()).find((view) => view.task === "chat")?.binding?.connectionId;
  if (bound === undefined || bound === null) {
    throw new Error("the native room lost its chat binding");
  }
  return bound;
}

async function hatchOn(h: ChatRoot, connectionId: UserConnectionId): Promise<unknown> {
  await h.caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  return await h.caller.buddy.hatch({ grants: [], connectionId }).then(
    () => "hatched",
    (error: unknown) => error,
  );
}

test("an unpinned native model's guessed window refuses the familiar though the route sends the window", async () => {
  await using h = await nativeRoom(undefined, undefined);
  const connectionId = await chatConnectionOf(h);
  // The route sends the window, and the window it would send is the floor's guess.
  expect(await h.caller.connection.capabilities({ reach: "full", connectionId })).toMatchObject({
    capability: { kind: "generation", generation: { context: { sendsWindow: true, trained: TRAINED_WINDOW } } },
  });
  expect(await hatchOn(h, connectionId)).toMatchObject({ code: "BAD_REQUEST", cause: { code: CONNECTION_OP_CODES.windowGuessed } });
  const bound = (await h.caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK);
  expect(bound?.binding ?? null).toBeNull();
});

test("a pinned native model states its window, so the familiar hatches on it", async () => {
  await using h = await nativeRoom(PINNED_WINDOW, undefined);
  const connectionId = await chatConnectionOf(h);
  expect(await h.caller.connection.capabilities({ reach: "full", connectionId })).toMatchObject({
    capability: { kind: "generation", generation: { context: { window: PINNED_WINDOW, sendsWindow: true, trained: TRAINED_WINDOW } } },
  });
  expect(await hatchOn(h, connectionId)).toBe("hatched");
});

test("the chat preview calls an unpinned native model's window unknown until a preset states one", async () => {
  await using unpinned = await nativeRoom(undefined, undefined);
  const guessed = await unpinned.caller.chat.previewContextFit({ chatId: unpinned.chatId });
  expect(guessed).toMatchObject({ ceilingEstimated: true });

  // The control: the same model under a preset's Max context runs the preset's number, which the preview names.
  await using preset = await nativeRoom(undefined, PRESET_WINDOW);
  const stated = await preset.caller.chat.previewContextFit({ chatId: preset.chatId });
  expect(stated).toMatchObject({ ceilingEstimated: false, limit: { kind: "window", tokens: PRESET_WINDOW, source: "preset-window" } });
});

test("the connection's own window states the number an unpinned native model runs, so the familiar hatches on it", async () => {
  await using h = await nativeRoom(undefined, undefined, DECLARED_WINDOW);
  const connectionId = await chatConnectionOf(h);
  expect(await h.caller.connection.capabilities({ reach: "full", connectionId })).toMatchObject({
    capability: { kind: "generation", generation: { context: { window: DECLARED_WINDOW, sendsWindow: true, trained: TRAINED_WINDOW } } },
  });
  expect(await hatchOn(h, connectionId)).toBe("hatched");
});
