// A game's model write path is judged on the route the selector sends a tool turn, a forced state round or a structured
// write on, not on the room connection's first offered route. A server that answers chat completions without tools and
// Responses with them gives the game a tool writer; the same server with no route carrying tools leaves the trackers
// read-only. A host resync builds its round on the route that round goes out on.
// @subject packages/server/src/domain/rpg/tools/rounds/delivery.ts
// @subject packages/server/src/domain/rpg/substrate/readonly-axis.ts
// @subject packages/server/src/domain/rpg/tools/rounds/round-connection.ts
// @subject packages/server/src/domain/rpg/tools/rounds/resync.ts
// @subject packages/server/src/domain/rpg/tools/rounds/structured.ts
// @subject packages/server/src/domain/rpg/tools/rounds/state-round-request.ts

import type { Principal } from "@orb/contracts/identity";
import type { DeclaredCapability, DeclaredRoute } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, DIALECT, WIRE } from "@orb/contracts/inference";
import { createPersonaSchema } from "@orb/contracts/persona";
import type { UserIntent } from "@orb/contracts/preset";
import type { RpgStateCaptureVehicle } from "@orb/contracts/rpg";
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import type { ChatId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { makePromptConfig, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot, ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  seedRecallRoom,
  seedRpgGame,
} from "@orb/testkit/node/composed";
import { CORE_ROOM_GROUP, coreDispatchRoom } from "../../../chat/engine/core-physical.ts";

const NO_TOOLS = { toolCarriage: "none" } as const;

// The room host's chat role bound to a row whose own server answers chat completions first and Responses second.
async function bindSplitRow(harness: ServerTestHarness, host: Principal, responsesCarriesTools: boolean): Promise<void> {
  const routes: DeclaredRoute[] = [
    { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: NO_TOOLS },
    ...(responsesCarriesTools ? [] : [{ route: { wire: "openai-compat", api: "responses", path: null }, features: NO_TOOLS } as const]),
  ];
  const row = await harness.services.connection.create({
    principal: host,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: true, silencesProse: false } },
      server: { detectServer: false },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      ],
      routes,
    },
  });
  await harness.services.connection.setBinding({ principal: host, task: "chat", connectionId: row.id });
}

async function gameRoom(harness: ServerTestHarness): Promise<{ readonly host: Principal; readonly chatId: ChatId }> {
  const host = await harness.principalFor(harness.ownerId);
  const chatId = await seedRecallRoom(await harness.internalCallerFor(host.userId));
  await seedRpgGame(harness, { principal: host, chatId, mode: "lite" });
  return { host, chatId };
}

// Red on a first-route read: chat completions carries no tools, so the trackers read as read-only though every tool turn
// of the room goes to Responses.
test("a room whose first route carries no tools has a tool writer when its tool turns go to a route that does", async ({ harness }) => {
  const { host, chatId } = await gameRoom(harness);
  await bindSplitRow(harness, host, true);
  expect((await harness.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: host, chatId })).trackersReadOnly).toBe(false);
});

test("a room whose every route withholds tools keeps its trackers read-only", async ({ harness }) => {
  const { host, chatId } = await gameRoom(harness);
  await bindSplitRow(harness, host, false);
  expect((await harness.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: host, chatId })).trackersReadOnly).toBe(true);
});

const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const RESPONSES_ROUTE = { wire: "openai-compat", api: "responses", path: null } as const;
const OWN_ROUTES: DeclaredCapability["ownRoutes"] = [
  { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
  { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
];

// A game room whose preset sends `params`, its host's chat role bound to a row of its own server's two routes. No state
// write dials: the reads below only judge the routes.
async function gameRoomOn(
  params: UserIntent,
  declared: Pick<DeclaredCapability, "generation" | "routes">,
  extractionMode: "cheap" | "folded",
): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await coreDispatchRoom(() => Promise.reject(new Error("a delivery read dialed the provider")), { promptConfig: makePromptConfig({ params }) }),
  );
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", server: { detectServer: false }, ownRoutes: OWN_ROUTES, ...declared },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, extractionMode });
  const lifetime = construction.move();
  return { ...h, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

// Chat completions takes no effort and writes prose beside tool calls; Responses takes the effort and goes mute under
// tools. A turn that states an effort goes to Responses, so its fold would trade the narrative for the state calls.
const EFFORT_MOVES_THE_FOLD: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 32_000 },
    tools: { parallel: true, silencesProse: false },
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  routes: [
    { route: CHAT_ROUTE, capability: { generation: { reasoning: { mode: "none", enabled: false } } } },
    { route: RESPONSES_ROUTE, capability: { generation: { tools: { parallel: true, silencesProse: true } } } },
  ],
};

// Red when the fold verdict states no params: the turn's own effort moves it to the route that silences prose, and the
// room still reads Live.
test("a folded game's fold is judged with the params its character turn sends", async () => {
  await using stated = await gameRoomOn({ effort: "high" }, EFFORT_MOVES_THE_FOLD, "folded");
  expect(
    (await stated.root.services.rpg.getGame({ signal: new AbortController().signal, principal: stated.owner, chatId: stated.chatId })).effectiveDelivery,
  ).toMatchObject({
    path: "tool-round",
    fallbackReason: "local-engine-fold-guard",
  });
  // Control: the same room with no effort stated stays on chat completions, where the fold rides.
  await using unstated = await gameRoomOn({}, EFFORT_MOVES_THE_FOLD, "folded");
  expect(
    (await unstated.root.services.rpg.getGame({ signal: new AbortController().signal, principal: unstated.owner, chatId: unstated.chatId })).effectiveDelivery,
  ).toMatchObject({
    path: "folded",
  });
});

const SLOP_LIST = "Tells";
/** The one phrase the slop list pushes down: a name, which the turn leaves alone when someone in the room bears it. */
const SLOP_NAME = "Mira";
const BIAS_SAMPLING = { temperature: { min: 0, max: 2 }, logitBias: true } as const;

// Chat completions spells word bias and takes no effort; Responses takes the effort, spells no bias and goes mute under
// tools. A turn whose slop list becomes bias goes to chat completions, where the fold rides; a turn with no bias goes to
// Responses. A slop list becomes bias only beside the names the turn states, less the phrases those names match.
const SLOP_MOVES_THE_FOLD: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 32_000 },
    tools: { parallel: true, silencesProse: false },
    sampling: BIAS_SAMPLING,
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  routes: [
    { route: CHAT_ROUTE, capability: { generation: { reasoning: { mode: "none", enabled: false } } } },
    {
      route: RESPONSES_ROUTE,
      capability: { generation: { tools: { parallel: true, silencesProse: true }, sampling: { ...BIAS_SAMPLING, logitBias: false } } },
    },
  ],
};

/** A folded game room whose preset carries the slop list; with `personaName`, the host speaks in the room as it. */
async function slopRoom(personaName?: string): Promise<ChatRoot> {
  const h = await gameRoomOn({ effort: "high", slopList: SLOP_LIST }, SLOP_MOVES_THE_FOLD, "folded");
  await h.caller.wordLists.create({ name: SLOP_LIST, effect: WORD_EFFECT_DEFAULT, entries: [SLOP_NAME] });
  if (personaName !== undefined) {
    const persona = await h.caller.persona.create({ input: createPersonaSchema.parse({ name: personaName, description: "The host's voice." }) });
    await h.root.services.persona.setActivePersona({ principal: h.owner, chatId: h.chatId, personaId: persona.id });
  }
  return h;
}

// The fold verdict mints the turn's params with the names that turn states, the room's characters and its persona's.
// Red on a nameless mint: the slop list never becomes bias, the turn reads as going to Responses, and a room whose
// turns fold on chat completions is told its fold stands down.
test("a folded game's fold is judged with the names its character turn states", async () => {
  await using unnamed = await slopRoom();
  expect(
    (await unnamed.root.services.rpg.getGame({ signal: new AbortController().signal, principal: unnamed.owner, chatId: unnamed.chatId })).effectiveDelivery,
  ).toMatchObject({
    path: "folded",
  });
  // The persona bears the slop list's one phrase, so the list leaves it alone, no bias rides, and the turn goes to
  // Responses, where the fold would silence the prose.
  await using named = await slopRoom(SLOP_NAME);
  expect(
    (await named.root.services.rpg.getGame({ signal: new AbortController().signal, principal: named.owner, chatId: named.chatId })).effectiveDelivery,
  ).toMatchObject({
    path: "tool-round",
    fallbackReason: "local-engine-fold-guard",
  });
});

/** Too small for any state round once its prompt and tools are in. */
const SMALL_WINDOW = 1000;

// Chat completions carries no tools for this model and has a small window; Responses carries them with a large one. The
// forced state round goes to Responses, and is priced against its window. Red on a first-route window: the room is told
// the round overflows a window it is never sent on.
test("a cheap game's state round is priced against the window of the route the round is sent on", async () => {
  await using h = await gameRoomOn(
    {},
    {
      generation: { input: ["text"], context: { window: 64_000 }, tools: { parallel: true, silencesProse: false } },
      routes: [{ route: CHAT_ROUTE, capability: { generation: { tools: null, context: { window: SMALL_WINDOW } } } }],
    },
    "cheap",
  );
  expect((await h.root.services.rpg.getGame({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: null,
  });
  // Control: with the Responses window as small, the same round overflows it, and the room is told.
  await using small = await gameRoomOn(
    {},
    {
      generation: { input: ["text"], context: { window: SMALL_WINDOW }, tools: { parallel: true, silencesProse: false } },
      routes: [{ route: CHAT_ROUTE, capability: { generation: { tools: null } } }],
    },
    "cheap",
  );
  expect(
    (await small.root.services.rpg.getGame({ signal: new AbortController().signal, principal: small.owner, chatId: small.chatId })).effectiveDelivery,
  ).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: { windowTokens: SMALL_WINDOW },
  });
});

// Chat completions carries no structured payload and no tools; Responses carries both, under a guided-decoding grammar
// that takes the state round's schemas whole.
const STRUCTURED_ON_RESPONSES: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 64_000 },
    tools: { parallel: true, silencesProse: false },
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] },
  },
  routes: [
    { route: CHAT_ROUTE, features: NO_TOOLS, capability: { generation: { output: { structured: [] } } } },
    { route: RESPONSES_ROUTE, features: { structuredMode: "guided-decoding" } },
  ],
};

// The same server with no route carrying a structured payload or tools.
const NO_WRITER: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: { input: ["text"], context: { window: 64_000 }, tools: null, output: { maxTokens: { min: 1, max: 8192 }, structured: [], modalities: ["text"] } },
  routes: [{ route: CHAT_ROUTE, features: NO_TOOLS }],
};

// Red on a first-route read: chat completions carries no structured payload, so the room is told it cannot populate and
// that its `structured` knob goes unhonoured, though every structured write goes to Responses.
test("a game's structured writer is read on the route a structured write is sent on", async () => {
  await using h = await gameRoomOn({}, STRUCTURED_ON_RESPONSES, "cheap");
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, patch: { stateCaptureVehicle: "structured" } });
  const game = await h.root.services.rpg.getGame({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId });
  expect(game.canPopulate).toBe(true);
  expect(game.effectiveDelivery.structuredUnavailable).toBe(false);
  // Control: no route carries one, so the room cannot populate and is told its knob goes unhonoured.
  await using none = await gameRoomOn({}, NO_WRITER, "cheap");
  await none.root.services.rpg.updateConfig({ principal: none.owner, chatId: none.chatId, patch: { stateCaptureVehicle: "structured" } });
  const unwritten = await none.root.services.rpg.getGame({ signal: new AbortController().signal, principal: none.owner, chatId: none.chatId });
  expect(unwritten.canPopulate).toBe(false);
});

const STATE_PATHS = ["/chat/completions", "/responses"] as const;
type StatePath = (typeof STATE_PATHS)[number];

/** One provider request a host resync sent: the path it reached and its JSON body. */
interface SentRound {
  readonly path: StatePath;
  readonly body: JsonValue;
}

// A game room on a row of its own server's two routes, whose state requests are recorded and answered with a server
// error: the resync reports the failed call, and the request it built is the observable.
async function resyncRoomOn(
  declared: Pick<DeclaredCapability, "generation" | "routes">,
  vehicle: RpgStateCaptureVehicle,
  params: UserIntent = {},
): Promise<ChatRoot & { readonly sent: readonly SentRound[] }> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const sent: SentRound[] = [];
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      group: CORE_ROOM_GROUP,
      promptConfig: makePromptConfig({ params }),
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const path = STATE_PATHS.find((candidate) => new URL(request.url).pathname.endsWith(candidate));
        if (request.method !== "POST" || path === undefined) {
          return await corpus.execute(request);
        }
        sent.push({ path, body: jsonValueSchema.parse(await request.clone().json()) });
        return Response.json({ error: { message: "scripted refusal" } }, { status: 400 });
      },
    }),
  );
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", server: { detectServer: false }, ownRoutes: OWN_ROUTES, ...declared },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, extractionMode: "cheap", patch: { stateCaptureVehicle: vehicle } });
  const lifetime = construction.move();
  return { ...h, sent, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

// Chat completions mounts no tools; Responses carries them. Red on a first-route forced-round gate: the resync finds no
// writer on chat completions and refuses without a call.
test("a host resync builds its forced tool round on the route the round is sent on", async () => {
  await using h = await resyncRoomOn(
    {
      generation: { input: ["text"], context: { window: 64_000 }, tools: { parallel: true, silencesProse: false } },
      routes: [{ route: CHAT_ROUTE, features: NO_TOOLS }],
    },
    "tools",
  );
  expect(await h.root.services.rpg.resyncFromStory({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal })).toMatchObject({
    ok: false,
  });
  expect(h.sent).toEqual([{ path: "/responses", body: expect.objectContaining({ ["tool_choice"]: "required" }) }]);
  // Control: with no route carrying tools or a structured payload, the resync refuses without a call.
  await using none = await resyncRoomOn(NO_WRITER, "tools");
  expect(await none.root.services.rpg.resyncFromStory({ principal: none.owner, chatId: none.chatId, signal: new AbortController().signal })).toMatchObject({
    ok: false,
  });
  expect(none.sent).toEqual([]);
});

// Both routes carry tools. Chat completions, listed first, compiles every tool strict, takes one strict tool per request
// and has a small window; Responses has no such ceiling and the large window. A stand-in tool fits either, so a round
// asked without its own tools ties the routes on chat completions, where the round's state tools break the ceiling.
const ONE_STRICT_TOOL_FIRST: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 64_000 },
    tools: { parallel: true, silencesProse: false },
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], structuredLimits: { maxStrictTools: 1 }, modalities: ["text"] },
  },
  routes: [
    {
      route: CHAT_ROUTE,
      features: { strictJson: "default-on", structuredCarrier: "compiled" },
      capability: { generation: { context: { window: SMALL_WINDOW } } },
    },
  ],
};

// The route is fixed first and the tool list derives from it; the round then asks with exactly the list it sends, so
// its preview and its send answer for those tools. Red on a round asked without its tools: the preview prices the round
// against chat completions' small window and tells the room it overflows, while the round goes out on Responses.
test("a forced state round is asked with the tools it sends, so its preview prices the route those tools go out on", async () => {
  await using h = await resyncRoomOn(ONE_STRICT_TOOL_FIRST, "tools");
  expect((await h.root.services.rpg.getGame({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: null,
  });
  await h.root.services.rpg.resyncFromStory({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect(h.sent).toEqual([{ path: "/responses", body: expect.objectContaining({ ["tool_choice"]: "required" }) }]);
});

// Chat completions carries the forced tool round but no structured payload: no native format, and no named tool to force
// one through. Responses carries a structured payload. A game that asks for a structured state round gets one, planned on
// the route the structured write goes out on. Red on a plan read off the tool round's route: chat completions fits no
// shape, so the round stays forced tools.
test("a structured state round is planned on the route its write is sent on", async () => {
  await using h = await resyncRoomOn(
    {
      generation: STRUCTURED_ON_RESPONSES.generation,
      routes: [
        {
          route: CHAT_ROUTE,
          capability: { generation: { output: { structured: [] }, tools: { parallel: true, silencesProse: false, namedChoice: false } } },
        },
        { route: RESPONSES_ROUTE, features: { structuredMode: "guided-decoding" } },
      ],
    },
    "structured",
  );
  expect(await h.root.services.rpg.resyncFromStory({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal })).toMatchObject({
    ok: false,
  });
  expect(h.sent).toEqual([
    { path: "/responses", body: expect.objectContaining({ text: expect.objectContaining({ format: expect.objectContaining({ type: "json_schema" }) }) }) },
  ]);
  expect(present(h.sent[0]).body).not.toHaveProperty("tool_choice");
});

// Both routes carry tools. Chat completions, listed first, takes no effort and has a small window; Responses takes the
// effort and has the large one. A state round sends the room preset's effort, so it goes to Responses.
const EFFORT_MOVES_THE_ROUND: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 64_000 },
    tools: { parallel: true, silencesProse: false },
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  routes: [{ route: CHAT_ROUTE, capability: { generation: { reasoning: { mode: "none", enabled: false }, context: { window: SMALL_WINDOW } } } }],
};

// The round's preview (its price against the window) and its send ask with one round ask (`forcedRoundAsk` over
// `stateRoundIntent`), so both go where the round's effort sends them. Red on a preview that asks without the round's
// params: it prices the round against chat completions' small window and tells the room it overflows, while the resync
// sends the round on Responses.
test("a state round's preview and its send read one ask, which the round's effort moves to the route that takes it", async () => {
  await using h = await resyncRoomOn(EFFORT_MOVES_THE_ROUND, "tools", { effort: "high" });
  expect((await h.root.services.rpg.getGame({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: null,
  });
  await h.root.services.rpg.resyncFromStory({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect(h.sent).toEqual([{ path: "/responses", body: expect.objectContaining({ ["tool_choice"]: "required" }) }]);
  // Control: a round with no effort ties the routes and is priced against chat completions' window, which it overflows.
  await using unstated = await resyncRoomOn(EFFORT_MOVES_THE_ROUND, "tools");
  expect(
    (await unstated.root.services.rpg.getGame({ signal: new AbortController().signal, principal: unstated.owner, chatId: unstated.chatId })).effectiveDelivery,
  ).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: { windowTokens: SMALL_WINDOW },
  });
});

// No route carries tools, so the game's state rides the structured extraction. Both routes carry its payload; chat
// completions, listed first, takes no effort and has a small window, and Responses takes the effort with the large one.
const EXTRACTION_EFFORT: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 64_000 },
    tools: null,
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] },
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  routes: [
    { route: CHAT_ROUTE, features: NO_TOOLS, capability: { generation: { reasoning: { mode: "none", enabled: false }, context: { window: SMALL_WINDOW } } } },
    { route: RESPONSES_ROUTE, features: NO_TOOLS },
  ],
};

// The resync's window fit (`stateRoundWindowOf`) and its extraction request read one send (`extractionSend`), so the
// round is fitted to the window of the route it goes out on. Red on a request that sends other params than its send's
// ask: the fit reads Responses, and the request goes out on chat completions.
test("a structured extraction's window fit and its request read one send, which the round's effort moves", async () => {
  await using h = await resyncRoomOn(EXTRACTION_EFFORT, "auto", { effort: "high" });
  await h.root.services.rpg.resyncFromStory({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect(h.sent.map(({ path }) => path)).toEqual(["/responses"]);
  // Control: with no effort the routes tie and the fit reads chat completions' window, which the round cannot fit, so
  // the resync refuses before any request.
  await using unstated = await resyncRoomOn(EXTRACTION_EFFORT, "auto");
  expect(
    await unstated.root.services.rpg.resyncFromStory({ principal: unstated.owner, chatId: unstated.chatId, signal: new AbortController().signal }),
  ).toMatchObject({ ok: false });
  expect(unstated.sent).toEqual([]);
});

// Both routes carry tools and a structured payload; chat completions, listed first, takes no effort and Responses takes
// it. A game that asks for a structured state round gets one.
const STRUCTURED_EFFORT: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 64_000 },
    tools: { parallel: true, silencesProse: false },
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] },
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  routes: [
    { route: CHAT_ROUTE, capability: { generation: { reasoning: { mode: "none", enabled: false } } } },
    { route: RESPONSES_ROUTE, features: { structuredMode: "guided-decoding" } },
  ],
};

// The structured round's shape plan and its request read one send (`structuredShapes`), so the round goes out on the
// route its shape was planned on, where its effort sends it. Red on a request that sends other params than its send's
// ask: the round goes out on chat completions.
test("a structured state round's plan and its request read one send, which the round's effort moves", async () => {
  await using h = await resyncRoomOn(STRUCTURED_EFFORT, "structured", { effort: "high" });
  await h.root.services.rpg.resyncFromStory({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect(h.sent).toEqual([
    { path: "/responses", body: expect.objectContaining({ text: expect.objectContaining({ format: expect.objectContaining({ type: "json_schema" }) }) }) },
  ]);
  // Control: with no effort the routes tie and the round goes to the first.
  await using unstated = await resyncRoomOn(STRUCTURED_EFFORT, "structured");
  await unstated.root.services.rpg.resyncFromStory({ principal: unstated.owner, chatId: unstated.chatId, signal: new AbortController().signal });
  expect(unstated.sent.map(({ path }) => path)).toEqual(["/chat/completions"]);
});
