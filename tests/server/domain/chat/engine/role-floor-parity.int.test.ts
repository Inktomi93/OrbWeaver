// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/inference/src/plan/role-floor.ts
// SHAPE arranges a chat room's history for the model's role floor, and inference's role-floor step guarantees the floor
// for every caller. On a history SHAPE built the step must change nothing: a system row SHAPE keeps in its legal slot,
// the turn-scoped cue with `clear_at` included, rides as SHAPE sent it. Each case sends a real chat turn on a curated
// model's row, with a system note inside the history and one that ends it, and reads the room's own warning log for the
// step's reshape warning; the provider's replies are the only scripted edge.

import { createCharacterSchema } from "@orb/contracts/character";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import type { DeclaredCapability } from "@orb/contracts/inference";
import {
  builtinProvider,
  CUSTOM_OPENAI_PROVIDER_ID,
  modelIdSchema,
  OPENAI_PROVIDER_ID,
  SHIPPED_PROMPT_CACHE,
  WARNING_CODE,
  WIRE,
} from "@orb/contracts/inference";
import type { PromptConfig, PromptSection } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG, promptSectionIdSchema } from "@orb/contracts/preset";
import { resolveProseText } from "@orb/contracts/prose";
import { isPlainObject } from "@orb/kit/guards";
import type { ModelId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { inlineSpeaker } from "@orb/kit/speaker-label";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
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
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, messageEnd, messageStart, openAiResponsesServer, textBlock } from "@orb/testkit/node/helpers";
import { invitePerson, personaRoom, seatPersona } from "../persona-cache-physical.ts";
import { coreProse } from "./core-physical.ts";
import { room as signedGroupRoom } from "./round-cue-replay.fixtures.ts";

const INSIDE_NOTE = "Narrator note: the bell has not rung yet.";
const TAIL_NOTE = "Narrator note: answer in one line.";
const REPLY = "The keeper answers.";
const TRANSCRIPT = [
  { role: "user" as const, content: "We reach the gate at dusk." },
  { role: "assistant" as const, content: "The keeper lifts a lantern." },
  { role: "user" as const, content: "We ask to come in." },
  { role: "assistant" as const, content: "The keeper studies your faces." },
];
/** The depth that puts a note inside the history, before an assistant row. */
const INSIDE_HISTORY = 2;
const RESPONSES_PATH = "/responses";
const GOOGLE_STREAM_PATH = ":streamGenerateContent";
const CHAT_PATHS = ["/chat/completions", "/messages", RESPONSES_PATH, GOOGLE_STREAM_PATH] as const;

/** A curated row: a built-in provider and a model its shipped rows state, or a Custom server the row only suggests for. */
interface Row {
  readonly provider: "anthropic" | "deepseek" | "google" | "openai" | "custom-openai";
  readonly model: ModelId;
}

/** The built-in rows whose curated cells decide where SHAPE delivers the note that ends the history. */
const STATED_ROWS: readonly { readonly name: string; readonly row: Row; readonly tail: Exclude<MessageRole, "assistant"> }[] = [
  // Slotted, a trailing system row obeyed (`obeys` in `AnthropicModelFacts.systemRow` in `packages/inference/src/capability/sources/models/anthropic.ts`).
  { name: "Claude Opus 5.5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-opus-5-5") }, tail: "system" },
  // Slotted, but `accepts` in `AnthropicModelFacts.systemRow` in `packages/inference/src/capability/sources/models/anthropic.ts`: it ignores a trailing system row more often than not, so the row folds.
  { name: "Claude Haiku 5.5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-haiku-5-5") }, tail: "user" },
  { name: "Claude Sonnet 5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-sonnet-5") }, tail: "user" },
  // The family floor: strict, and no system row anywhere (haiku-4-5 refuses any).
  { name: "Claude Haiku 4.5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-haiku-4-5") }, tail: "user" },
  // Merge, system rows anywhere.
  { name: "DeepSeek Flash on its own API", row: { provider: "deepseek", model: modelIdSchema.parse("deepseek-flash") }, tail: "system" },
];

const ROWS: readonly { readonly name: string; readonly row: Row }[] = [
  ...STATED_ROWS,
  // The Gemini compat row takes every row as sent.
  {
    name: "Gemini through an own OpenAI-compatible server",
    row: { provider: CUSTOM_OPENAI_PROVIDER_ID, model: modelIdSchema.parse("models/gemini-3.1-flash-lite") },
  },
  // Native Gemini folds every system row into user text (`semi-strict`), and the Responses route of the OpenAI row carries the history as input items.
  { name: "Gemini on its own native API", row: { provider: "google", model: modelIdSchema.parse("gemini-3.1-flash-lite") } },
  { name: "GPT-6 Luna on the OpenAI Responses route", row: { provider: OPENAI_PROVIDER_ID, model: modelIdSchema.parse("gpt-6-luna") } },
  // The OpenAI rows take system rows anywhere at the none floor.
  { name: "GPT-5.5 through an own OpenAI-compatible server", row: { provider: CUSTOM_OPENAI_PROVIDER_ID, model: modelIdSchema.parse("gpt-5.5") } },
  // An unmeasured own server: every cell is the floor's guess.
  { name: "Claude through an own OpenAI-compatible server", row: { provider: CUSTOM_OPENAI_PROVIDER_ID, model: modelIdSchema.parse("claude-sonnet-5-5") } },
];

function hostOf(provider: Exclude<Row["provider"], "custom-openai">): string {
  return new URL(present(builtinProvider(provider)?.baseUrl)).hostname;
}

/** What a case sets beside the row: the room's preset, its stored history, and the connection's declared facts. */
interface RoomOptions {
  readonly promptConfig?: PromptConfig;
  readonly transcript?: readonly { readonly role: Exclude<MessageRole, "system">; readonly content: string }[];
  readonly declared?: DeclaredCapability;
  readonly promptCache?: typeof SHIPPED_PROMPT_CACHE;
}

/** A row the case reads in the provider's body: its role and the text of each of its parts. */
interface BodyRow {
  readonly role: unknown;
  readonly parts: readonly string[];
}

function bodyRows(body: string): readonly BodyRow[] {
  const parsed: unknown = JSON.parse(body);
  const rows: unknown = isPlainObject(parsed) ? parsed["messages"] : undefined;
  return (Array.isArray(rows) ? rows.filter(isPlainObject) : []).map((row) => ({ role: row["role"], parts: partTexts(row["content"]) }));
}

// The text of each part a message carries: a string content is one part, and a part with no text reads empty.
function partTexts(content: unknown): readonly string[] {
  if (typeof content === "string") {
    return [content];
  }
  return Array.isArray(content) ? content.map((part: unknown) => (isPlainObject(part) && typeof part["text"] === "string" ? part["text"] : "")) : [];
}

/** One native Gemini stream frame that ends the reply. */
function googleReply(text: string): Response {
  const frame = {
    candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 6, totalTokenCount: 15 },
  };
  return new Response(`data: ${JSON.stringify(frame)}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

async function roomOn(row: Row, options: RoomOptions = {}): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies("role floor parity", [REPLY])).take;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, row.model],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const hosts = new Set([hostOf("anthropic"), hostOf("deepseek"), hostOf("google"), hostOf("openai")]);
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      transcript: options.transcript ?? TRANSCRIPT,
      ...(options.promptConfig === undefined ? {} : { promptConfig: options.promptConfig }),
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        networkExecution: {
          resolver: (host): Promise<readonly string[]> =>
            hosts.has(host) ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (request.method !== "POST" || !CHAT_PATHS.some((chat) => path.endsWith(chat))) {
          return await corpus.execute(request);
        }
        const text = nextReply();
        if (path.endsWith(GOOGLE_STREAM_PATH)) {
          return googleReply(text);
        }
        if (path.endsWith(RESPONSES_PATH)) {
          using responses = openAiResponsesServer([], () => ({ kind: "text", text }));
          return await responses.execute(request.clone());
        }
        return path.endsWith("/messages")
          ? anthropicSse([messageStart(row.model, { input: 10 }), ...textBlock(0, text), ...messageEnd({ stopReason: "end_turn" })])
          : coreProse(text);
      },
    }),
  );
  const declared: DeclaredCapability = options.declared ?? { kind: "generation", generation: { context: { window: 32_000 } }, server: { detectServer: false } };
  const connection =
    row.provider === CUSTOM_OPENAI_PROVIDER_ID
      ? await h.root.services.connection.create({
          principal: h.owner,
          providerId: row.provider,
          credentialId: null,
          baseUrl: CORPUS_PROVIDER_ENDPOINT,
          model: row.model,
          declared,
          ...(options.promptCache === undefined ? {} : { promptCache: options.promptCache }),
        })
      : await h.root.services.connection.create({
          principal: h.owner,
          providerId: row.provider,
          credentialId: (await h.root.services.credentials.add({ principal: h.owner, provider: row.provider, key: "controlled-parity-key" })).id,
          baseUrl: null,
          model: row.model,
          declared,
          ...(options.promptCache === undefined ? {} : { promptCache: options.promptCache }),
        });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  construction.move();
  return h;
}

/** The reshape warnings the room logged for its turns. */
async function reshapes(h: ChatRoot): Promise<number> {
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  return events.filter(
    ({ event }) => event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.historyReshapedForRoleFloor,
  ).length;
}

/** The bodies of the chat requests the provider received. */
async function chatBodies(h: ChatRoot): Promise<readonly string[]> {
  const requests = h.requests.filter((request) => request.method === "POST" && CHAT_PATHS.some((chat) => new URL(request.url).pathname.endsWith(chat)));
  return await Promise.all(requests.map(async (request) => await request.clone().text()));
}

/** The role of the provider row that carries `text`. */
function roleCarrying(body: string, text: string): unknown {
  const parsed: unknown = JSON.parse(body);
  const rows = isPlainObject(parsed) ? parsed["messages"] : undefined;
  const carrying: unknown = Array.isArray(rows) ? rows.find((entry: unknown) => JSON.stringify(entry).includes(text)) : undefined;
  return isPlainObject(carrying) ? carrying["role"] : undefined;
}

// The body of one plain send.
async function plainTurn(h: ChatRoot): Promise<string> {
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." })).aborted).toBe(false);
  return nonEmpty(await chatBodies(h))[0];
}

/** One chat turn with a note inside the history and one that ends it: the body the provider received. */
async function noteTurn(h: ChatRoot): Promise<string> {
  for (const [depth, content] of [
    [INSIDE_HISTORY, INSIDE_NOTE],
    [0, TAIL_NOTE],
  ] as const) {
    await h.root.services.chat.setChatInjection({ principal: h.owner, chatId: h.chatId, position: "in_chat", depth, role: "system", content });
  }
  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." });
  expect(outcome.aborted).toBe(false);
  const [body] = nonEmpty(await chatBodies(h));
  return body;
}

test.for(ROWS)("$name: a history SHAPE built meets the floor, so the step changes nothing", async ({ row }) => {
  await using h = await roomOn(row);
  const body = await noteTurn(h);
  // The control: the turn reached the provider with both notes, so the log was read after a turn that sent them.
  expect(body).toContain(INSIDE_NOTE);
  expect(body).toContain(TAIL_NOTE);
  expect(await reshapes(h)).toBe(0);
});

test.for(STATED_ROWS)("$name: the note that ends the history rides as the curated row says", async ({ row, tail }) => {
  await using h = await roomOn(row);
  expect(roleCarrying(await noteTurn(h), TAIL_NOTE)).toBe(tail);
  expect(await reshapes(h)).toBe(0);
});

test("the turn-scoped cue SHAPE delivers in its slot with clear_at rides unchanged through the step", async () => {
  await using fixture = await signedGroupRoom();
  const { h } = fixture;

  expect((await fixture.round("conversation")).aborted).toBe(false);

  const [first] = nonEmpty(await fixture.inputs());
  expect(first.at(-1)).toMatchObject({ role: "system", ["clear_at"]: "next_user_message" });
  expect(await reshapes(h)).toBe(0);
});

test("two players posting back to back reach a strict model as one attributed user row, and the step adds nothing", async () => {
  // A manual room schedules no reply to a send, so the two posts sit adjacent until the host asks the character.
  await using h = await personaRoom([REPLY], {
    characters: [createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "Keeps the gate." })],
    group: { policy: "manual", output: "per-speaker" },
    multiHuman: true,
  });
  const bob = await invitePerson(h);
  await seatPersona(h, h.owner, "Alice", "ALICE-DESC");
  await seatPersona(h, bob, "Bob", "BOB-DESC");
  for (const [principal, content] of [
    [h.owner, "We knock twice."],
    [bob, "I wave the lantern."],
  ] as const) {
    expect((await h.root.services.chat.send({ principal, chatId: h.chatId, content })).aborted).toBe(false);
  }
  const keeper = present(h.characters[0]);
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId, speakerCharacterId: keeper.id })).aborted).toBe(false);

  const [body] = nonEmpty(await chatBodies(h));
  const parsed: unknown = JSON.parse(body);
  const rows: unknown = isPlainObject(parsed) ? parsed["messages"] : undefined;
  const messages = Array.isArray(rows) ? rows.filter(isPlainObject) : [];
  const roles = messages.map((message) => message["role"]);
  expect(nonEmpty(roles).every((role, index) => index === 0 || role !== roles[index - 1])).toBe(true);
  const players = messages.find((message) => JSON.stringify(message).includes("I wave the lantern."));
  expect(JSON.stringify(players)).toContain(JSON.stringify(inlineSpeaker("Alice", "We knock twice.")).slice(1, -1));
  expect(JSON.stringify(players)).toContain(JSON.stringify(inlineSpeaker("Bob", "I wave the lantern.")).slice(1, -1));
  expect(await reshapes(h)).toBe(0);
});

// A stated none floor takes adjacent same-role rows as sent; the preset's knob may only ask for more, and a merge knob
// reaches the turn, so the two user rows go out as one message with a part each.
const NONE_FLOOR: DeclaredCapability = {
  kind: "generation",
  generation: {
    context: { window: 32_000 },
    turns: { assistantPrefill: false, midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "none", explicitPromptCache: false },
  },
  server: { detectServer: false },
};
const OPEN_USER_ROW = "We stand at the gate.";
const KNOB_CASES: readonly { readonly name: string; readonly knob: "merge" | undefined; readonly grouped: boolean }[] = [
  { name: "a merge knob on a none floor makes the two user rows one message with a part each", knob: "merge", grouped: true },
  { name: "the none floor with no knob sends the two user rows as two messages", knob: undefined, grouped: false },
];

test.for(KNOB_CASES)("$name", async ({ knob, grouped }) => {
  await using h = await roomOn(
    { provider: CUSTOM_OPENAI_PROVIDER_ID, model: modelIdSchema.parse("gpt-5.5") },
    {
      declared: NONE_FLOOR,
      transcript: [{ role: "user", content: OPEN_USER_ROW }],
      promptConfig: {
        ...DEFAULT_PROMPT_CONFIG,
        params: { ...DEFAULT_PROMPT_CONFIG.params, ...(knob === undefined ? {} : { advanced: { roleHandling: knob } }) },
      },
    },
  );
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." })).aborted).toBe(false);
  // The new-chat marker SHAPE assembles, the stored row and the user's turn: one message with a part each, or three
  // messages. Each keeps its own bytes either way.
  const rows = bodyRows(nonEmpty(await chatBodies(h))[0]).filter((row) => row.role === "user");
  const marker = resolveProseText("preset.format.newChatMarker", {});
  expect(rows.map(({ parts }) => parts)).toEqual(grouped ? [[marker, OPEN_USER_ROW, "We wait."]] : [[marker], [OPEN_USER_ROW], ["We wait."]]);
  expect(await reshapes(h)).toBe(0);
});

// A preset can add rows of every role at any depth and in any order. Each one reaches a strict or a slotted model where
// the preset put it, in the order the preset gave a shared depth, with no speaker's name on it, and the step adds
// nothing to what SHAPE built.
const INJECTED: readonly { readonly id: string; readonly role: "system" | "user" | "assistant"; readonly depth: number }[] = [
  { id: "inj-system-0", role: "system", depth: 0 },
  { id: "inj-user-1", role: "user", depth: 1 },
  { id: "inj-system-1", role: "system", depth: 1 },
  { id: "inj-assistant-3", role: "assistant", depth: 3 },
];
const textOf = (id: string): string => `Injected note ${id}.`;

function injectingPreset(): PromptConfig {
  const pivot = DEFAULT_PROMPT_CONFIG.sections.findIndex((section) => section.type === "marker" && section.marker === "chat_history");
  const sections = INJECTED.map(
    ({ id, role, depth }): PromptSection => ({
      type: "literal",
      id: promptSectionIdSchema.parse(id),
      name: id,
      role,
      enabled: true,
      content: textOf(id),
      inject: { depth },
    }),
  );
  return {
    ...DEFAULT_PROMPT_CONFIG,
    sections: [...DEFAULT_PROMPT_CONFIG.sections.slice(0, pivot), ...sections, ...DEFAULT_PROMPT_CONFIG.sections.slice(pivot)],
  };
}

const CUSTOM_CHAT: Row = { provider: CUSTOM_OPENAI_PROVIDER_ID, model: modelIdSchema.parse("gpt-5.5") };
const FLOOR_ROWS: readonly {
  readonly name: string;
  readonly row: Row;
  readonly declared?: DeclaredCapability;
  readonly knob?: "merge";
  readonly merges: boolean;
}[] = [
  { name: "a strict model (Claude Haiku 4.5)", row: { provider: "anthropic", model: modelIdSchema.parse("claude-haiku-4-5") }, merges: true },
  { name: "a slotted model (Claude Opus 5.5)", row: { provider: "anthropic", model: modelIdSchema.parse("claude-opus-5-5") }, merges: true },
  { name: "a merge knob on a none floor", row: CUSTOM_CHAT, declared: NONE_FLOOR, knob: "merge", merges: true },
  { name: "a none floor", row: CUSTOM_CHAT, declared: NONE_FLOOR, merges: false },
];

/** Whether `part` is `text` as written, or with one speaker's name inlined ahead of it. */
function carriesWhole(part: string, text: string): boolean {
  return part === text || (part.endsWith(`: ${text}`) && !part.slice(0, -text.length).includes("\n"));
}

test.for(FLOOR_ROWS)(
  "$name: a preset's rows at depths 0, 1 and 3 keep their places, order and bytes, and the preview names each row's source",
  async ({ row, declared, knob, merges }) => {
    const preset = injectingPreset();
    await using h = await roomOn(row, {
      ...(declared === undefined ? {} : { declared }),
      promptConfig: { ...preset, params: { ...preset.params, ...(knob === undefined ? {} : { advanced: { roleHandling: knob } }) } },
    });
    expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." })).aborted).toBe(false);
    const body = nonEmpty(await chatBodies(h))[0];
    const at = (text: string): number => body.indexOf(JSON.stringify(text).slice(1, -1));
    const parts = bodyRows(body).flatMap((entry) => entry.parts);
    for (const { id } of INJECTED) {
      expect(at(textOf(id)), id).toBeGreaterThan(-1);
      // No injection rides inside a player's text or under a speaker's name.
      expect(
        nonEmpty(parts.filter((part) => part.includes(textOf(id)))).every(
          (part) => !part.endsWith(`: ${textOf(id)}`) && TRANSCRIPT.every(({ content }) => !part.includes(content)),
        ),
        id,
      ).toBe(true);
      expect(body, id).not.toContain(JSON.stringify(inlineSpeaker(DEFAULT_PERSONA_NAME, textOf(id))).slice(1, -1));
    }
    // Each stored row is a whole part of its own, its speaker at most written ahead of it.
    for (const { content } of TRANSCRIPT) {
      expect(
        parts.some((part) => carriesWhole(part, content)),
        content,
      ).toBe(true);
    }
    // Depth 3 sits above depth 1, the shared depth keeps the preset's order, and depth 0 follows the user's turn.
    expect(at(textOf("inj-assistant-3"))).toBeLessThan(at(textOf("inj-user-1")));
    expect(at(textOf("inj-user-1"))).toBeLessThan(at(textOf("inj-system-1")));
    expect(at("We wait.")).toBeLessThan(at(textOf("inj-system-0")));
    // A merging level makes every same-role run one message; a none floor sends the rows as built.
    const roles = bodyRows(body).map((entry) => entry.role);
    expect(nonEmpty(roles).every((role, index) => index === 0 || role !== roles[index - 1])).toBe(merges);
    expect(await reshapes(h)).toBe(0);
    // The stored rows, the turn and its reply are canon in the preview, and nothing else is.
    const trace = await h.root.services.chat.getShapeTrace({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
    expect(trace.rows.filter(({ source }) => source === "canon")).toHaveLength(TRANSCRIPT.length + 2);
  },
);

// A stated none floor with explicit cache markers on, under a stricter preset knob: SHAPE keeps the stored rows of a
// user run apart, and the step must not join them. The Custom connection serves its own Messages route; the hosted
// Claude row states the same floor through its editable turns cell. Each run reaches the provider as one message with a
// block per row, with no reshape notice, with or without system notes in the history.
const MARKER_TURNS = {
  roleHandlingFloor: "none",
  explicitPromptCache: true,
  promptCacheFormat: "cache-control",
  midConversationSystem: true,
  historySystemRows: true,
  assistantPrefill: false,
} as const;
const MARKER_CONNECTIONS: readonly { readonly name: string; readonly row: Row; readonly declared: DeclaredCapability }[] = [
  {
    name: "a Custom server on its own Messages route",
    row: { provider: CUSTOM_OPENAI_PROVIDER_ID, model: modelIdSchema.parse("claude-sonnet-5-5") },
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, turns: MARKER_TURNS },
      server: { detectServer: false },
      ownRoutes: [{ wire: WIRE.anthropicMessages, apis: ["anthropic-messages"] }],
    },
  },
  {
    name: "the hosted Claude Opus 5.5 row",
    row: { provider: "anthropic", model: modelIdSchema.parse("claude-opus-5-5") },
    declared: { kind: "generation", generation: { context: { window: 32_000 }, turns: { roleHandlingFloor: "none" } }, server: { detectServer: false } },
  },
];
const STORED_RUNS = {
  doubleUser: {
    transcript: [
      { role: "user", content: "We knock." },
      { role: "user", content: "We knock again." },
      { role: "assistant", content: "The door opens." },
    ],
    run: ["We knock.", "We knock again."],
  },
  tailUser: {
    transcript: [
      { role: "user", content: "We knock." },
      { role: "assistant", content: "The door opens." },
      { role: "user", content: "We step in." },
    ],
    run: ["We step in.", "We wait."],
  },
} as const;
const MARKER_CASES = MARKER_CONNECTIONS.flatMap(({ name, row, declared }) =>
  (["doubleUser", "tailUser"] as const).flatMap((history) =>
    (["merge", "strict"] as const).flatMap((knob) =>
      [false, true].map((notes) => ({ label: `${name}, ${history}, ${knob} knob${notes ? ", with notes" : ""}`, row, declared, history, knob, notes })),
    ),
  ),
);

test.for(MARKER_CASES)(
  "$label: the stored rows SHAPE kept apart reach the provider as one message of blocks",
  async ({ row, declared, history, knob, notes }) => {
    await using h = await roomOn(row, {
      declared,
      promptCache: SHIPPED_PROMPT_CACHE,
      transcript: STORED_RUNS[history].transcript,
      promptConfig: { ...DEFAULT_PROMPT_CONFIG, params: { ...DEFAULT_PROMPT_CONFIG.params, advanced: { roleHandling: knob } } },
    });
    const body = notes ? await noteTurn(h) : await plainTurn(h);
    const rows = bodyRows(body);
    const roles = rows.map((entry) => entry.role);
    expect(nonEmpty(roles).every((role, index) => index === 0 || role !== roles[index - 1])).toBe(true);
    const [first, second] = STORED_RUNS[history].run;
    const run = rows.find((entry) => entry.parts.some((part) => part.includes(second)));
    // Each stored row keeps its own block: the second row's text is a whole block, never joined onto the first.
    expect(run?.parts.some((part) => part.includes(first) && !part.includes(second))).toBe(true);
    expect(await reshapes(h)).toBe(0);
  },
);
