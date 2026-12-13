// A turn's pre-turn questions are answered for the route the selector sends that turn on, never the connection's first
// offered route. Each case resolves a shipped multi-route row through the real resolver and asks the door with the ask a
// send family's builder mints for the turn; the first route's own answer is the control that the two routes disagree.
// @subject packages/inference/src/roles/turn-route.ts
import type { DeclaredCapability } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredCapabilitySchema,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
} from "@orb/contracts/inference";
import { CARRY_REASONING_DEFAULT } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatTool, ChatToolDefinition, Resolved, SentIntent, ToolListing, TurnAsk } from "@orb/inference";
import { BREAKERS_AS_WRITTEN, buddyTurnAsk, chatTurnAsk, forcedRoundAsk, NO_TOOLS, sideGenAsk, turnRouteOf } from "@orb/inference";
import { projectJsonSchema, projectToolInput } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { z } from "zod";
import { onRoute } from "#inference/contract/resolved.ts";
import { carriesOfferedTools } from "#inference/roles/chat-rounds.ts";
import { PREFILL_TURNS } from "../plan/plan.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

/** What a chat turn on these cases states beyond its preset-free params: whether it offers tools and continues a row. */
interface TurnShape {
  readonly tools: boolean;
  readonly continues: boolean;
}

const PLAIN: TurnShape = { tools: false, continues: false };
const TOOL_TURN: TurnShape = { tools: true, continues: false };
const CONTINUED_TOOL_TURN: TurnShape = { tools: true, continues: true };

/** An ask a case hands the door, its tool lists known or asked as a gate's question. */
type CaseAsk<T extends "chat" | "buddy" = "chat"> = TurnAsk<T, SentIntent, ToolListing, ToolListing>;

/** The chat turn's ask on `connection`, minted by the chat family's builder for a turn with no preset, stop or name, and
 *  the response format the turn sends, if any. A turn that offers tools asks whether any ride, as a gate does. */
async function chatAsk(root: ServerTestHarness, connection: Resolved<"chat">, shape: TurnShape, structured: ResponseFormat | null = null): Promise<CaseAsk> {
  const turn = {
    preset: {},
    stops: [],
    breakers: BREAKERS_AS_WRITTEN,
    names: null,
    terminal: NO_TOOLS,
    structured,
    ...shape,
    tools: shape.tools ? null : NO_TOOLS,
  };
  return (await chatTurnAsk(root.app.runtime.wordedIntent, connection, turn)).ask;
}

/** A forced tool round's ask on `connection`, with the round's own tools where the case holds them. */
function forcedAsk(connection: Resolved<"chat">, tools: ToolListing = null): CaseAsk {
  return forcedRoundAsk(connection, { params: {}, tools });
}

/** The connection addressed by its first offered route alone, the route a first-route read answers for. */
function onRouteFirst(connection: Resolved<"chat">): Resolved<"chat"> {
  const [first] = connection.routes ?? [];
  if (first === undefined) {
    throw new Error("the row offers one route");
  }
  const { routes: _offered, ...addressed } = onRoute(connection, first);
  return addressed;
}

/** A vLLM model that continues a trailing row, stated with or without tools. Its row offers chat completions, Responses
 *  and Messages, in that order. */
function continuingVllm(tools: boolean): DeclaredCapability {
  return declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    generation: { input: ["text"], turns: { assistantPrefill: true }, ...(tools ? {} : { tools: null }) },
  });
}

test("OpenAI 6.2 on auto: a tool turn's tools ride on Responses, where the first route would withhold them", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6.2-sol", api: "auto" });
  expect(connection.api).toBe("chat-completions");
  // Control: the first offered route carries no tools for this model.
  expect(carriesOfferedTools(onRouteFirst(connection))).toBe(false);

  const route = turnRouteOf(await chatAsk(root, connection, TOOL_TURN));
  expect(route.connection.api).toBe("responses");
  expect([route.carriesTools, route.toolsRide]).toEqual([true, true]);
  // The route keeps the offer: the runner still chooses over the real request.
  expect(route.connection.routes?.map((offered) => offered.api)).toEqual(["chat-completions", "responses"]);
});

test("OpenRouter Claude on auto: a continued tool turn goes to Messages, which keeps the continued row beside its tools", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "anthropic/claude-sonnet-4",
    api: "auto",
  });
  expect(connection.api).toBe("chat-completions");
  // Control: the first offered route stands the continued row down beside tools.
  expect(turnRouteOf(await chatAsk(root, onRouteFirst(connection), CONTINUED_TOOL_TURN)).prefill).toMatchObject({ honored: false });

  const route = turnRouteOf(await chatAsk(root, connection, CONTINUED_TOOL_TURN));
  expect(route.connection.api).toBe("anthropic-messages");
  expect(route.toolsRide).toBe(true);
  expect(route.prefill).toEqual({ honored: true });
});

// Claude 4.6 and later refuse a trailing assistant row on every route (the curated family's `assistantPrefill`), so no
// route keeps a Continue: the door answers Messages, the model's native api, with the row not kept, and the turn sends
// it as the partial row and a user nudge.
test("OpenRouter Claude Sonnet 5.5 on auto: a continued turn goes to Messages with the row not kept, the model takes no prefill", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5.5", api: "auto" });
  const route = turnRouteOf(await chatAsk(root, connection, { ...PLAIN, continues: true }));
  expect(route.connection.api).toBe("anthropic-messages");
  expect(route.prefill).toEqual({ honored: false });
  // Control: Claude Sonnet 4 takes a prefill, so the same Continue keeps its row there.
  const prefilling = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-4", api: "auto" });
  expect(turnRouteOf(await chatAsk(root, prefilling, { ...PLAIN, continues: true })).prefill).toEqual({ honored: true });
});

// The probe composes the Continue it is asked: a wire drops an empty row before it reads where the history ends, so the
// probe's continued row carries text. A route that continues no trailing row (Responses) gives the Continue up, and the
// door answers the route that keeps it, as the send re-chooses over the real history. Red on an empty probe row: the
// door answers Responses, the first route, while the send goes to chat completions.
test("the door weighs a Continue: it answers the route that continues the row, as the send chooses", async () => {
  await using root = await createRuntimeRoot();
  const declared = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    generation: { input: ["text"], turns: { assistantPrefill: true } },
    ownRoutes: [
      { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
      { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
    ],
  });
  const connection = await wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: "qwen3.8-27b", api: "auto", declared });
  const continued = turnRouteOf(await chatAsk(root, connection, { ...PLAIN, continues: true }));
  expect(continued.connection.api).toBe("chat-completions");
  expect(continued.prefill).toEqual({ honored: true });
  // Control: a fresh turn ties the routes and goes to the first.
  expect(turnRouteOf(await chatAsk(root, connection, PLAIN)).connection.api).toBe("responses");
});

test("tools no route carries never stand a continued row down: the turn sends without them and keeps its continuation", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: "qwen3.8-27b",
    api: "auto",
    declared: continuingVllm(false),
  });

  const route = turnRouteOf(await chatAsk(root, connection, CONTINUED_TOOL_TURN));
  expect([route.carriesTools, route.toolsRide]).toEqual([false, false]);
  expect(route.prefill).toEqual({ honored: true });
});

test("a pinned route whose tools stand the continued row down says so, and the turn keeps its tools", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: "qwen3.8-27b",
    api: "chat-completions",
    declared: continuingVllm(true),
  });

  const route = turnRouteOf(await chatAsk(root, connection, CONTINUED_TOOL_TURN));
  expect(route.connection.api).toBe("chat-completions");
  expect(route.toolsRide).toBe(true);
  expect(route.prefill).toMatchObject({ honored: false, warning: { code: WARNING_CODE.prefillSuppressedByTools } });
  // Control: the same pin with no tools continues.
  expect(turnRouteOf(await chatAsk(root, connection, { ...PLAIN, continues: true })).prefill).toEqual({ honored: true });
});

test("a pinned row offers one route, and answers for the connection as resolved", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6.2-sol", api: "chat-completions" });
  expect(connection.routes).toBeUndefined();

  const route = turnRouteOf(await chatAsk(root, connection, TOOL_TURN));
  expect(route.connection).toEqual(connection);
  expect([route.carriesTools, route.toolsRide]).toEqual([false, false]);
});

// A custom row of its own server's chat completions route, which mounts no tool array, and Responses, which does.
const FORCED_ON_RESPONSES = declaredCapabilitySchema.parse({
  kind: "generation",
  server: { detectServer: false },
  generation: { input: ["text"], tools: { parallel: true, silencesProse: false } },
  ownRoutes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
  ],
  routes: [{ route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { toolCarriage: "none" } }],
});

test("a forced tool round rides forced on the route it is sent on, where the first route mounts no tool array", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", declared: FORCED_ON_RESPONSES });
  expect(connection.api).toBe("chat-completions");
  // Control: the first offered route carries no forced round.
  expect(turnRouteOf(forcedAsk(onRouteFirst(connection))).forcedRound).toBe(false);

  const route = turnRouteOf(forcedAsk(connection));
  expect(route.connection.api).toBe("responses");
  expect(route.forcedRound).toBe(true);
  // The same route asked without the forced choice answers no forced round.
  expect(turnRouteOf(await chatAsk(root, connection, TOOL_TURN)).forcedRound).toBe(false);
});

// A custom row of its own server's chat completions route, which carries no structured payload, and Responses, which
// takes one under a guided-decoding grammar.
const STRUCTURED_ON_RESPONSES = declaredCapabilitySchema.parse({
  kind: "generation",
  server: { detectServer: false },
  generation: { input: ["text"], output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] } },
  ownRoutes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
  ],
  routes: [
    { route: { wire: "openai-compat", api: "chat-completions", path: null }, capability: { generation: { output: { structured: [] } } } },
    { route: { wire: "openai-compat", api: "responses", path: null }, features: { structuredMode: "guided-decoding" } },
  ],
});

const REPLY_FORMAT: ResponseFormat = { name: "reply", schema: projectJsonSchema(z.strictObject({ line: z.string() })) };

// A chat turn that sends a response format asks the door with it, so the split row answers the route that carries the
// payload. Red on an ask that drops the format: the routes tie, and the turn is answered on chat completions, which
// carries none.
test("a chat turn with a response format is answered on the route that carries it", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", declared: STRUCTURED_ON_RESPONSES });
  const formatted = turnRouteOf(await chatAsk(root, connection, PLAIN, REPLY_FORMAT));
  expect(formatted.connection.api).toBe("responses");
  expect(formatted.structured).not.toEqual([]);
  // Control: the same turn without a format ties the routes on the first.
  expect(turnRouteOf(await chatAsk(root, connection, PLAIN)).connection.api).toBe("chat-completions");
});

/** A familiar turn's ask on `connection`, minted by the familiar family's builder with no preset. */
async function familiarAsk(root: ServerTestHarness, connection: Resolved<"buddy">, tools: boolean): Promise<CaseAsk<"buddy">> {
  const intent = await root.app.runtime.wordedIntent(connection, {}, null);
  return buddyTurnAsk(connection, { intent, maxOutputTokens: FAMILIAR_CAP, carryReasoning: CARRY_REASONING_DEFAULT, tools: tools ? null : NO_TOOLS });
}

/** A reply cap well inside every route's session. */
const FAMILIAR_CAP = 1024;

// A familiar turn offers its tools and never terminal declarations, so a turn without tools mounts nothing and ties the
// routes on the first. Red on an ask that offers terminal declarations: the probe mounts tools for them, and the
// tool-less turn is answered on Responses, the route that carries them.
test("a familiar turn without tools is answered on the first route, and one with tools where they ride", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "buddy", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", declared: FORCED_ON_RESPONSES });
  const plain = turnRouteOf(await familiarAsk(root, connection, false));
  expect(plain.connection.api).toBe("chat-completions");
  expect(plain.terminalRides).toBe(false);
  // Control: the same turn offering its tools goes to Responses, where they ride.
  const tooled = turnRouteOf(await familiarAsk(root, connection, true));
  expect([tooled.connection.api, tooled.toolsRide]).toEqual(["responses", true]);
});

test("a side generation is answered among its own wire's routes, where a chat turn with the same needs leaves the wire", async () => {
  await using root = await createRuntimeRoot();
  const capability = generationCapability({ turns: PREFILL_TURNS });
  const chat = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-4", api: "auto", capability });
  // Control: a chat turn that continues a row beside its tools goes to Messages, another wire.
  expect(turnRouteOf(await chatAsk(root, chat, CONTINUED_TOOL_TURN)).connection.wire).not.toBe(chat.wire);

  const summarize = await wireConnection(root, {
    task: "summarize",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "anthropic/claude-sonnet-4",
    api: "auto",
    capability,
  });
  const ask = await sideGenAsk(root.app.runtime.wordedIntent, summarize, { intent: {}, names: null, structured: null });
  const route = turnRouteOf(ask);
  expect(route.connection.wire).toBe(summarize.wire);
  expect(route.connection.task).toBe("chat");
});

/** A tool the forced round offers, which a default-on row sends strict. */
function strictlySent(name: string): ChatTool {
  return { type: "function", name, description: `Write ${name}.`, inputSchema: projectToolInput(z.object({ value: z.string() })) };
}

// An own server whose grammar compiles every tool strict by default and takes one strict tool per request.
const ONE_STRICT_TOOL = declaredCapabilitySchema.parse({
  kind: "generation",
  server: { detectServer: false },
  generation: { input: ["text"], tools: { parallel: true, silencesProse: false }, output: { structured: ["schema"], structuredLimits: { maxStrictTools: 1 } } },
  routes: [
    {
      route: { wire: "openai-compat", api: "chat-completions", path: null },
      features: { strictJson: "default-on", structuredCarrier: "compiled" },
    },
  ],
});

// The forced round's own tools decide whether its request composes: a strict-tool ceiling the set breaks refuses the
// round with or without its forced choice, so the round stands down and names why. Red on a stand-in tool: one tool
// never breaks the ceiling, so the door answers the round riding and the send fails as uncomposable.
test("a forced round is answered with the round's own tools, which a strict-tool ceiling stands down", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", declared: ONE_STRICT_TOOL });
  const two = turnRouteOf(forcedAsk(connection, [strictlySent("mood"), strictlySent("place")]));
  expect([two.carriesTools, two.forcedRound, two.choiceForced, two.toolsWithheld?.code]).toEqual([true, false, false, WARNING_CODE.toolsWithheldByRoute]);
  // Control: one strict tool fits the ceiling, and the forced choice holds.
  expect(turnRouteOf(forcedAsk(connection, [strictlySent("mood")])).choiceForced).toBe(true);
});

/** {@link strictlySent} as a tool the turn executes, with the shape the Agent SDK mounts. */
function executedStrictly(name: string): ChatToolDefinition {
  return { ...strictlySent(name), inputShape: { value: z.string() } };
}

/** A chat turn's ask that offers these executed tools and terminal declarations. */
async function toolListsAsk(
  root: ServerTestHarness,
  connection: Resolved<"chat">,
  lists: { readonly tools: readonly ChatToolDefinition[]; readonly terminal: readonly ChatTool[] },
): Promise<TurnAsk> {
  const turn = { preset: {}, stops: [], breakers: BREAKERS_AS_WRITTEN, names: null, continues: false, structured: null, ...lists };
  return (await chatTurnAsk(root.app.runtime.wordedIntent, connection, turn)).ask;
}

// The door composes a turn's own lists, so a list the route refuses as written stands down with a notice that names
// the refusal, the terminal declarations first. Red on a stand-in probe: one tool never breaks the ceiling, so the
// terminal list rides and the send fails the whole turn as uncomposable.
test("a tool list a strict-tool ceiling refuses stands down with a named notice, the terminal list first", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", declared: ONE_STRICT_TOOL });
  const folded = turnRouteOf(await toolListsAsk(root, connection, { tools: [], terminal: [strictlySent("mood"), strictlySent("place")] }));
  expect([folded.carriesTools, folded.terminalRides, folded.toolsWithheld]).toEqual([true, false, null]);
  expect(folded.terminalWithheld).toMatchObject({ code: WARNING_CODE.toolsWithheldByRoute, message: expect.stringContaining("terminal declarations") });
  // Beside an executed tool the ceiling admits, the passenger stands down and the turn's own tool rides.
  const beside = turnRouteOf(await toolListsAsk(root, connection, { tools: [executedStrictly("look")], terminal: [strictlySent("mood")] }));
  expect([beside.toolsRide, beside.terminalRides, beside.toolsWithheld === null, beside.terminalWithheld?.code]).toEqual([
    true,
    false,
    true,
    WARNING_CODE.toolsWithheldByRoute,
  ]);
  const executed = turnRouteOf(await toolListsAsk(root, connection, { tools: [executedStrictly("look"), executedStrictly("find")], terminal: [] }));
  expect([executed.toolsRide, executed.toolsWithheld?.code]).toEqual([false, WARNING_CODE.toolsWithheldByRoute]);
  // Control: one strict tool fits the ceiling, so it rides and nothing is withheld.
  const fits = turnRouteOf(await toolListsAsk(root, connection, { tools: [], terminal: [strictlySent("mood")] }));
  expect([fits.terminalRides, fits.terminalWithheld]).toEqual([true, null]);
});

// A route's constructor is reachable from any route, but only the door holds its key. Red on a keyless constructor: a
// copied fact set becomes a route the door never chose.
test("a route's own constructor refuses to mint a route outside the door", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6.2-sol", api: "auto" });
  const route = turnRouteOf(await chatAsk(root, connection, TOOL_TURN));
  const forge = (...args: readonly unknown[]): unknown => Reflect.construct(route.constructor, args);
  expect(() => forge({ connection, toolsRide: true })).toThrow(TypeError);
  expect(() => forge(Symbol("turn-route"), { connection, toolsRide: true })).toThrow(TypeError);
});

// An ask's constructor is reachable from any ask, but only the builders' module holds its key. Red on a keyless
// constructor: a hand-built needs object becomes a question the door answers for a request no send makes.
test("an ask's own constructor refuses to mint an ask outside a send family's builder", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6.2-sol", api: "auto" });
  const ask = await chatAsk(root, connection, TOOL_TURN);
  const needs = { params: {}, tools: true, terminal: false, continues: false };
  const forge = (...args: readonly unknown[]): unknown => Reflect.construct(ask.constructor, args);
  expect(() => forge(connection, needs)).toThrow(TypeError);
  expect(() => forge(Symbol("turn-ask"), connection, needs)).toThrow(TypeError);
});
