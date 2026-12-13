// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/inference/src/roles/turn-route.ts
// A turn's tool and prefill verdicts are the route's the turn is sent on, not the connection's first offered route. Each
// case binds a connection whose routes disagree, attaches the react tool, and reads the provider request the turn sent
// and the room's warnings. Only the provider's HTTP replies are scripted; the shipped rows and curated facts decide.
import { PDF_MIME } from "@orb/contracts/assets";
import type { ChatWarningCode } from "@orb/contracts/chat";
import { CHAT_REACT_TOOL_NAME, reactToolArgsSchema, SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, DIALECT, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { DEFAULT_FORMAT_STRINGS, DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot, ChatRootOptions } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import type { ResponsesReply } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, openAiResponsesServer, terminalSseLine } from "@orb/testkit/node/helpers";
import { CORE_ROOM_GROUP, coreFrame, coreSse } from "./core-physical.ts";

const TOOLS_UNSUPPORTED = "tools_unsupported" satisfies ChatWarningCode;
const TURN_PATHS = ["/chat/completions", "/responses", "/messages"] as const;
type TurnPath = (typeof TURN_PATHS)[number];
type TurnReply = (path: TurnPath, request: Request) => Promise<Response>;

/** One provider request a turn sent: the path it reached and its JSON body. */
interface SentTurn {
  readonly path: TurnPath;
  readonly body: JsonValue;
}

/** A room whose turn requests (any of the three chat paths) take the next scripted reply; discovery and vectors keep
 *  the corpus supplier. `host`, when given, is the hosted provider the network resolver admits. */
async function routeRoom(
  host: string | null,
  replies: readonly TurnReply[],
  transcript: ChatRootOptions["transcript"] = [],
  params: UserIntent = {},
): Promise<ChatRoot & { readonly sent: readonly SentTurn[] }> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const sent: SentTurn[] = [];
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies("turn route", replies)).take;
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      group: CORE_ROOM_GROUP,
      transcript,
      promptConfig: { ...DEFAULT_PROMPT_CONFIG, params },
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        ...(host === null
          ? {}
          : {
              networkExecution: {
                resolver: (hostname): Promise<readonly string[]> =>
                  hostname === host ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${hostname}`)),
              },
            }),
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        const path = TURN_PATHS.find((candidate) => pathname.endsWith(candidate));
        if (request.method !== "POST" || path === undefined) {
          return await corpus.execute(request);
        }
        sent.push({ path, body: jsonValueSchema.parse(await request.clone().json()) });
        return await nextReply()(path, request);
      },
    }),
  );
  // The react tool rides every turn of the room: the tool the turns below offer.
  await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: true });
  const lifetime = construction.move();
  return { ...h, sent, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

/** A finished reply on the Responses stream, through the testkit's scripted `/responses` endpoint. */
function onResponses(reply: ResponsesReply): TurnReply {
  return async (_path, request) => await openAiResponsesServer([], () => reply).execute(request);
}

/** A reply on whichever of chat completions or Responses the turn reached. */
function prose(text: string): TurnReply {
  return async (path, request) => (path === "/responses" ? await onResponses({ kind: "text", text })(path, request) : chatProse(text));
}

/** A Responses reply that calls the react tool for `character`. */
function reactOnResponses(character: string): TurnReply {
  return onResponses({ kind: "tool-call", name: CHAT_REACT_TOOL_NAME, arguments: JSON.stringify(reactToolArgsSchema.parse({ character, emoji: "👍" })) });
}

/** A finished prose reply on the chat completions stream. */
function chatProse(text: string): Response {
  return coreSse([coreFrame({ choices: [{ delta: { content: text } }] }), terminalSseLine({ usage: { promptTokens: 4, completionTokens: 2 } })]);
}

function field(body: JsonValue | undefined, key: string): JsonValue | undefined {
  return body !== null && body !== undefined && typeof body === "object" && !Array.isArray(body) ? body[key] : undefined;
}

/** Whether the request declared the react tool. */
function offersReact(body: JsonValue | undefined): boolean {
  return JSON.stringify(field(body, "tools") ?? null).includes(CHAT_REACT_TOOL_NAME);
}

/** Every warning the room was told, chat codes and adjustments by their own name. */
async function roomWarnings(h: ChatRoot): Promise<readonly string[]> {
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  return events.flatMap(({ event }) => {
    if (event.type !== "warning") {
      return [];
    }
    return [event.code === SETTINGS_ADJUSTED_CODE ? event.adjustment : event.code];
  });
}

function hostOf(providerId: string): string {
  return new URL(builtinProvider(providerId)?.baseUrl ?? "").hostname;
}

async function bindHosted(h: ChatRoot, providerId: string, model: string): Promise<void> {
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: providerId, key: `synthetic-${providerId}-key` });
  const connection = await h.root.services.connection.create({ principal: h.owner, providerId, credentialId: credential.id, baseUrl: null, model });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

// OpenAI's row offers Chat Completions first and Responses second; the GPT-6.x cells strike tools on Chat Completions
// and carry them on Responses. A tool turn goes to Responses, so its tools ride there and the room hears no drop.
// Red on the first-route read: the pipeline withholds the tools and raises `tools_unsupported`.
test("OpenAI auto, gpt-6.2-sol: a tool turn sends its tools on Responses and raises no tools notice", async () => {
  const model = "gpt-6.2-sol";
  await using h = await routeRoom(hostOf(OPENAI_PROVIDER_ID), [prose("Hello.")]);
  await bindHosted(h, OPENAI_PROVIDER_ID, model);

  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" });
  expect(outcome.aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses"]);
  expect(offersReact(h.sent[0]?.body)).toBe(true);
  expect(await roomWarnings(h)).not.toContain(TOOLS_UNSUPPORTED);
});

// OpenRouter's row offers chat completions, Responses and Messages; a Claude turn rides Messages, its native api, where
// a prefill survives beside tools. A Continue with tools keeps its trailing row there and raises no stand-down: whether
// a row rides beside tools is the route's own `prefillWithTools` fact (`PREFILL_WITH_TOOLS` in
// `packages/contracts/src/inference/features.ts`), read through the door by `prefillVerdictOf` in
// `packages/server/src/domain/chat/engine/pipeline.ts`, never a blanket "a turn with tools never prefills".
// Red on the first-route read: chat completions refuses the stamp beside tools, so the Continue is stood down, the
// fallback nudge ends the history on a user row, and the room is told the tools did it.
test("OpenRouter auto, Claude Sonnet 4: a Continue with tools keeps its trailing row on Messages", async () => {
  const model = "anthropic/claude-sonnet-4";
  const reply: TurnReply = () => Promise.resolve(anthropicSse(anthropicTextReply(model, "The keeper nods.")));
  await using h = await routeRoom(hostOf(OPENROUTER_PROVIDER_ID), [reply, reply]);
  await bindHosted(h, OPENROUTER_PROVIDER_ID, model);

  const first = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" });
  const answered = first.messages.findLast((message) => message.role === "assistant");
  if (answered === undefined) {
    throw new Error("the send wrote no reply to continue");
  }
  expect((await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: answered.id })).aborted).toBe(false);

  const continued = h.sent[1];
  expect(continued?.path).toBe("/messages");
  expect(offersReact(continued?.body)).toBe(true);
  const rows = field(continued?.body, "messages");
  expect(Array.isArray(rows) ? field(rows.at(-1), "role") : null).toBe("assistant");
  expect(await roomWarnings(h)).not.toContain(WARNING_CODE.prefillSuppressedByTools);
});

/** The first route's window in the split row: too small for the long line below once the system prompt is in. */
const FIRST_ROUTE_WINDOW = 2000;
const SECOND_ROUTE_WINDOW = 64_000;

// A connection's own server answers two protocols that disagree on tool carriage, the window and file input, with no
// curated row and no native api to rank them: the first route carries no tools and reads no files, and the second does
// both. A tool turn goes to the second.
async function bindSplitRow(h: ChatRoot): Promise<void> {
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: { input: ["text"], output: { maxTokens: { min: 1, max: 256 } }, tools: { parallel: true, silencesProse: false } },
      server: { detectServer: false },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      ],
      routes: [
        {
          route: route("chat-completions"),
          features: { toolCarriage: "none" },
          capability: { generation: { context: { window: FIRST_ROUTE_WINDOW } } },
        },
        { route: route("responses"), capability: { generation: { input: ["text", "file"], context: { window: SECOND_ROUTE_WINDOW } } } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

test("a custom row whose first route carries no tools sends a tool turn on the route that does", async () => {
  await using h = await routeRoom(null, [prose("Hello.")]);
  await bindSplitRow(h);

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses"]);
  expect(offersReact(h.sent[0]?.body)).toBe(true);
  expect(await roomWarnings(h)).not.toContain(TOOLS_UNSUPPORTED);
});

/** A stored line long enough that only the second route's window holds it beside the system prompt. */
const LONG_LINE_MARK = "The archive's first ledger";
const LONG_LINE = `${LONG_LINE_MARK} ${"lists every ember the keepers carried across the pass, ".repeat(160)}`;

// The turn fits its history to the window of the route it is sent on (`runTurnPipeline`'s fit), and the preview fits
// the next turn the same way (`previewContextFit`). Red on a first-route window: the fit drops the long line the
// second route's window holds, and the preview's ceiling is the first route's.
test("a tool turn and its preview fit the history to the window of the route the turn is sent on", async () => {
  await using h = await routeRoom(
    null,
    [prose("Hello.")],
    [
      { role: "user", content: LONG_LINE },
      { role: "assistant", content: "The keeper nods." },
    ],
  );
  await bindSplitRow(h);

  const fit = await h.root.services.chat.previewContextFit({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect("unbound" in fit ? null : fit.ceilingTokens).toBeGreaterThan(FIRST_ROUTE_WINDOW);
  expect("unbound" in fit ? null : fit.boundaryMessageId).toBeNull();

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses"]);
  expect(JSON.stringify(h.sent[0]?.body)).toContain(LONG_LINE_MARK);
});

// GPT-6.2 Sol's first route, chat completions, carries no tools; its native api, Responses, does, and takes every turn.
// A stored tool exchange replays on the next turn there (`runTurnPipeline`'s replay set and conversion). Red on a
// first-route read: the turn sends the stored exchange as prose, as if no route carried tools.
test("OpenAI auto, gpt-6.2-sol: a stored tool exchange replays on the next turn sent on Responses", async () => {
  const model = "gpt-6.2-sol";
  await using h = await routeRoom(hostOf(OPENAI_PROVIDER_ID), [
    reactOnResponses("Aria"),
    onResponses({ kind: "text", text: "Reacted." }),
    onResponses({ kind: "text", text: "The second word." }),
  ]);
  await bindHosted(h, OPENAI_PROVIDER_ID, model);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  // The next turn offers no tools of its own: only the stored exchange can put a call on its wire.
  await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: false });

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "again" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses", "/responses", "/responses"]);
  expect(offersReact(h.sent[2]?.body)).toBe(false);
  const input = field(h.sent[2]?.body, "input");
  expect(Array.isArray(input) ? input.map((item) => field(item, "type")) : null).toContain("function_call");
});

// The composer offers the attachments the room's next send carries on the route it goes out on (`getRoomInput`): a room
// that offers tools sends on Responses, which reads a PDF. Red on a plain-turn or first-route read: the composer offers
// no PDF in a room whose every send would carry one.
test("the composer offers the attachments of the route the room's next send goes out on", async () => {
  await using h = await routeRoom(null, []);
  await bindSplitRow(h);
  const signal = new AbortController().signal;
  expect((await h.root.services.chat.getRoomInput({ principal: h.owner, chatId: h.chatId, signal })).attachable).toContain(PDF_MIME);

  // Control: with the react tool off the next send offers no tools, goes out on chat completions and carries no PDF.
  await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: false });
  expect((await h.root.services.chat.getRoomInput({ principal: h.owner, chatId: h.chatId, signal })).attachable).not.toContain(PDF_MIME);
});

const WORD_LIST = "Tells";
const WORD_PHRASE = "shiver";
/** A preset whose effort only the second route takes and whose word list rides as word bias. */
const WORDED_EFFORT = { effort: "high", wordLists: [WORD_LIST] } satisfies UserIntent;

// An own server answering two protocols, with no curated row and no native api to rank them: chat completions takes no
// effort and has the smaller window; Responses takes effort, has the larger window and spells no word bias, which
// `responsesStatesNoBias` also states in its capability. Each route gives up one of the preset's knobs, so the list
// decides the route: without it Responses keeps everything.
async function bindWordedRow(h: ChatRoot, responsesStatesNoBias: boolean): Promise<void> {
  const sampling = { temperature: { min: 0, max: 2 }, logitBias: true };
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        output: { maxTokens: { min: 1, max: 256 } },
        tools: { parallel: true, silencesProse: false },
        sampling,
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      },
      server: { detectServer: false },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      ],
      routes: [
        {
          route: route("chat-completions"),
          capability: { generation: { reasoning: { mode: "none", enabled: false }, context: { window: FIRST_ROUTE_WINDOW } } },
        },
        {
          route: route("responses"),
          capability: {
            generation: {
              context: { window: SECOND_ROUTE_WINDOW },
              ...(responsesStatesNoBias ? { sampling: { ...sampling, logitBias: false } } : {}),
            },
          },
        },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  await h.caller.wordLists.create({ name: WORD_LIST, effect: WORD_EFFECT_DEFAULT, entries: [WORD_PHRASE] });
}

// The pipeline's window fit and the send read one route: the door weighs the bias the word list becomes, which only chat
// completions spells, so the turn goes out there with its history fitted to that window. Red when the door weighs the
// unexpanded params: it answers Responses, the history is fitted to the larger window, and the request goes out on the
// other route or carries a history its route was never fitted for.
test("a preset's word list moves the turn's window with it: the turn is sent on the route its history was fitted to", async () => {
  await using h = await routeRoom(
    null,
    [prose("Hello.")],
    [
      { role: "user", content: LONG_LINE },
      { role: "assistant", content: "The keeper nods." },
    ],
    WORDED_EFFORT,
  );
  await bindWordedRow(h, false);

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/chat/completions"]);
  expect(JSON.stringify(h.sent[0]?.body)).not.toContain(LONG_LINE_MARK);
});

// Responses states it takes no word bias, but chat completions does, so the list stays on the turn (D358): the turn goes
// out where its bias is spelled, and what of it cannot be spelled is named. Red when the list is read off the route the
// turn is addressed to: on Responses it leaves the turn as if unset, with no notice, and the turn moves there because
// the list is gone.
test("a preset's word list is never dropped silently by the route a turn is addressed to", async () => {
  await using h = await routeRoom(null, [prose("Hello.")], [], WORDED_EFFORT);
  await bindWordedRow(h, true);

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/chat/completions"]);
  // The corpus server has no tokenizer, so the bias is spelled for no phrase; that drop is named, never silent.
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  const dropped = events.flatMap(({ event }) =>
    event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.samplingKnobDropped ? [event.knob] : [],
  );
  expect(dropped).toEqual(["logitBias"]);
  expect(field(h.sent[0]?.body, "logit_bias")).toEqual({});
});

const SLOP_LIST = "Slop";

// An own server answering two protocols: chat completions spells word bias, takes no effort and reads no file; Responses
// takes the effort, spells no bias and reads a PDF. A preset slop list becomes bias only beside the names a turn states,
// less the phrases those names match, so whether it rides decides the route.
async function bindSlopRow(h: ChatRoot, slopEntries: readonly string[]): Promise<void> {
  const sampling = { temperature: { min: 0, max: 2 }, logitBias: true };
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        tools: { parallel: true, silencesProse: false },
        sampling,
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      },
      server: { detectServer: false },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      ],
      routes: [
        { route: route("chat-completions"), capability: { generation: { reasoning: { mode: "none", enabled: false } } } },
        { route: route("responses"), capability: { generation: { input: ["text", "file"], sampling: { ...sampling, logitBias: false } } } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  await h.caller.wordLists.create({ name: SLOP_LIST, effect: WORD_EFFECT_DEFAULT, entries: [...slopEntries] });
}

// The composer asks the route with the names the room's next send states: its slop list becomes bias there, so the send
// goes out on chat completions, which reads no PDF. Red on a nameless mint: the list never becomes bias, the composer
// reads Responses and offers a PDF the send's route never carries.
test("the composer offers the attachments of the route the room's send goes out on with its slop list's bias", async () => {
  await using h = await routeRoom(null, [prose("Hello.")], [], { effort: "high", slopList: SLOP_LIST });
  await bindSlopRow(h, [WORD_PHRASE]);
  const signal = new AbortController().signal;
  expect((await h.root.services.chat.getRoomInput({ principal: h.owner, chatId: h.chatId, signal })).attachable).not.toContain(PDF_MIME);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/chat/completions"]);
});

// Control: the list's one phrase is the character's name, which the room leaves alone, so no bias rides and the next send
// goes out on Responses, which reads a PDF.
test("a slop list whose phrases the room's names match leaves the composer on the route that reads a PDF", async () => {
  await using h = await routeRoom(null, [prose("Hello.")], [], { effort: "high", slopList: SLOP_LIST });
  await bindSlopRow(
    h,
    h.characters.map(({ name }) => name),
  );
  const signal = new AbortController().signal;
  expect((await h.root.services.chat.getRoomInput({ principal: h.owner, chatId: h.chatId, signal })).attachable).toContain(PDF_MIME);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses"]);
});

const HOST_STOP = "STOP";

// An own server answering two protocols: chat completions takes a stop list, a 2000-token window and no effort; Responses
// takes the effort, reads a PDF, has the larger window and takes no stop list. The preset's effort sends a turn to
// Responses, and a host custom stopping string, which the turn joins onto its params, sends it back to chat completions.
async function bindStopRow(h: ChatRoot): Promise<void> {
  const sampling = { temperature: { min: 0, max: 2 }, stop: true };
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        tools: { parallel: true, silencesProse: false },
        sampling,
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      },
      server: { detectServer: false },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      ],
      routes: [
        {
          route: route("chat-completions"),
          capability: { generation: { reasoning: { mode: "none", enabled: false }, context: { window: FIRST_ROUTE_WINDOW } } },
        },
        {
          route: route("responses"),
          capability: { generation: { input: ["text", "file"], sampling: { ...sampling, stop: false }, context: { window: SECOND_ROUTE_WINDOW } } },
        },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

/** What the room's previews read off the route its next send goes out on. */
async function previewedRoute(h: ChatRoot): Promise<{ readonly readsPdf: boolean; readonly ceilingTokens: number | null }> {
  const signal = new AbortController().signal;
  const input = await h.root.services.chat.getRoomInput({ principal: h.owner, chatId: h.chatId, signal });
  const fit = await h.root.services.chat.previewContextFit({ principal: h.owner, chatId: h.chatId, signal });
  return { readsPdf: input.attachable.includes(PDF_MIME), ceilingTokens: "unbound" in fit ? null : fit.ceilingTokens };
}

// The previews fold the host's custom stops into the params as the turn does, so they ask the route the turn is sent on.
// Red on a preview that leaves the stops out: it reads Responses (a PDF, the larger window) while the send goes out on
// chat completions.
test("a host's custom stop moves the previews with the turn to the route that takes a stop list", async () => {
  await using h = await routeRoom(null, [prose("Hello.")], [], { effort: "high" });
  await bindStopRow(h);
  await h.caller.settings.updateUserSettingsSection({ section: "chat", patch: { customStoppingStrings: [HOST_STOP] } });

  const previewed = await previewedRoute(h);
  expect(previewed.readsPdf).toBe(false);
  expect(previewed.ceilingTokens).toBeLessThanOrEqual(FIRST_ROUTE_WINDOW);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/chat/completions"]);
});

// Control: with no custom stop the effort sends the turn to Responses, and the previews read that route.
test("with no custom stop the previews and the turn stay on the route that takes the effort", async () => {
  await using h = await routeRoom(null, [prose("Hello.")], [], { effort: "high" });
  await bindStopRow(h);

  const previewed = await previewedRoute(h);
  expect(previewed.readsPdf).toBe(true);
  expect(previewed.ceilingTokens).toBeGreaterThan(FIRST_ROUTE_WINDOW);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" })).aborted).toBe(false);
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses"]);
});

// An own server answering two protocols: Responses, listed first, continues no trailing row and has a small window; chat
// completions continues one and has the large window. A fresh turn ties them and goes to the first; a Continue goes to
// chat completions, which keeps its trailing row. `tools`: both routes carry tool calls.
async function bindContinueRow(h: ChatRoot, tools = false): Promise<void> {
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        output: { maxTokens: { min: 1, max: 256 } },
        turns: { assistantPrefill: true },
        ...(tools ? { tools: { parallel: true, silencesProse: false } } : {}),
      },
      server: { detectServer: false },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
      ],
      routes: [
        { route: route("responses"), capability: { generation: { context: { window: FIRST_ROUTE_WINDOW } } } },
        { route: route("chat-completions"), capability: { generation: { context: { window: SECOND_ROUTE_WINDOW } } } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

// The turn's route question carries its Continue (`chatTurnAsk`'s `continues`), so the turn's own pre-turn reads (the
// window its history is fitted to, the prefill verdict) are the route it is sent on. Red on an ask that drops the
// Continue: the reads answer for Responses, the long line is cut to its window, and the Continue goes out there.
test("a Continue moves the turn's own reads with it to the route that continues a trailing row", async () => {
  await using h = await routeRoom(
    null,
    [prose("The keeper nods."), prose("And smiles.")],
    [
      { role: "user", content: LONG_LINE },
      { role: "assistant", content: "The keeper looks up." },
    ],
  );
  await bindContinueRow(h);
  // A turn with no tools: the stamp's fit beside tools is its own case above.
  await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: false });

  const first = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" });
  const answered = first.messages.findLast((message) => message.role === "assistant");
  if (answered === undefined) {
    throw new Error("the send wrote no reply to continue");
  }
  expect((await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: answered.id })).aborted).toBe(false);

  // Control: the fresh turn ties the routes and goes to the first, whose window cannot hold the long line.
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses", "/chat/completions"]);
  expect(JSON.stringify(h.sent[0]?.body)).not.toContain(LONG_LINE_MARK);
  expect(JSON.stringify(h.sent[1]?.body)).toContain(LONG_LINE_MARK);
  const rows = field(h.sent[1]?.body, "messages");
  expect(Array.isArray(rows) ? field(rows.at(-1), "role") : null).toBe("assistant");
});

// A Continue in a room with tools keeps them. Chat completions, the route that continues a row, refuses the row beside
// tools, so the door stands the row down and the turn continues by the preset's nudge on Responses, the route the
// room's preview names. Red on a door that keeps the row beside tools without reading the route's `prefillWithTools`
// (`prefillFitFor`): the nudge is dropped, and the request ends on the assistant row on a route that continues none.
test("a Continue in a room with tools is stood down to the nudge on the route its preview names", async () => {
  await using h = await routeRoom(
    null,
    [prose("The keeper nods."), prose("And smiles.")],
    [
      { role: "user", content: LONG_LINE },
      { role: "assistant", content: "The keeper looks up." },
    ],
  );
  await bindContinueRow(h, true);

  const first = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" });
  const answered = first.messages.findLast((message) => message.role === "assistant");
  if (answered === undefined) {
    throw new Error("the send wrote no reply to continue");
  }
  const fit = await h.root.services.chat.previewContextFit({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect("unbound" in fit ? null : fit.ceilingTokens).toBeLessThanOrEqual(FIRST_ROUTE_WINDOW);
  expect((await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: answered.id })).aborted).toBe(false);

  expect(h.sent.map(({ path }) => path)).toEqual(["/responses", "/responses"]);
  expect(offersReact(h.sent[1]?.body)).toBe(true);
  const input = field(h.sent[1]?.body, "input");
  const last = Array.isArray(input) ? input.at(-1) : undefined;
  expect(field(last, "role")).toBe("user");
  expect(JSON.stringify(last)).toContain(JSON.stringify(DEFAULT_FORMAT_STRINGS.continueNudge).slice(1, -1));
  expect(await roomWarnings(h)).toContain(WARNING_CODE.prefillSuppressedByTools);
});
