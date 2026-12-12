// A turn's pre-turn questions are answered for the route the selector sends that turn on, never the connection's first
// offered route. Each case resolves a shipped multi-route row through the real resolver and asks the door with the turn's
// needs; the first route's own answer is the control that the two routes disagree.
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
import type { ChatTool, Resolved } from "@orb/inference";
import { turnRouteOf } from "@orb/inference";
import { projectToolInput } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { onRoute } from "#inference/contract/resolved.ts";
import { carriesOfferedTools } from "#inference/roles/chat-rounds.ts";
import { PREFILL_TURNS } from "../plan/plan.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

/** The needs the door asks, read off its own signature. */
type TurnNeeds = Parameters<typeof turnRouteOf>[1];

const PLAIN: TurnNeeds = { params: {}, tools: false, terminal: false, continues: false };
const TOOL_TURN: TurnNeeds = { ...PLAIN, tools: true };
const CONTINUED_TOOL_TURN: TurnNeeds = { ...PLAIN, tools: true, continues: true };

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

  const route = turnRouteOf(connection, TOOL_TURN);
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
    capability: generationCapability({ turns: PREFILL_TURNS }),
  });
  expect(connection.api).toBe("chat-completions");
  // Control: the first offered route stands the continued row down beside tools.
  expect(turnRouteOf(onRouteFirst(connection), CONTINUED_TOOL_TURN).prefill).toMatchObject({ honored: false });

  const route = turnRouteOf(connection, CONTINUED_TOOL_TURN);
  expect(route.connection.api).toBe("anthropic-messages");
  expect(route.toolsRide).toBe(true);
  expect(route.prefill).toEqual({ honored: true });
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

  const route = turnRouteOf(connection, CONTINUED_TOOL_TURN);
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

  const route = turnRouteOf(connection, CONTINUED_TOOL_TURN);
  expect(route.connection.api).toBe("chat-completions");
  expect(route.toolsRide).toBe(true);
  expect(route.prefill).toMatchObject({ honored: false, warning: { code: WARNING_CODE.prefillSuppressedByTools } });
  // Control: the same pin with no tools continues.
  expect(turnRouteOf(connection, { ...PLAIN, continues: true }).prefill).toEqual({ honored: true });
});

test("a pinned row offers one route, and answers for the connection as resolved", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6.2-sol", api: "chat-completions" });
  expect(connection.routes).toBeUndefined();

  const route = turnRouteOf(connection, TOOL_TURN);
  expect(route.connection).toBe(connection);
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
  const forced: TurnNeeds = { ...TOOL_TURN, forced: true };
  expect(connection.api).toBe("chat-completions");
  // Control: the first offered route carries no forced round.
  expect(turnRouteOf(onRouteFirst(connection), forced).forcedRound).toBe(false);

  const route = turnRouteOf(connection, forced);
  expect(route.connection.api).toBe("responses");
  expect(route.forcedRound).toBe(true);
  // The same route asked without the forced choice answers no forced round.
  expect(turnRouteOf(connection, TOOL_TURN).forcedRound).toBe(false);
});

test("a side generation is answered among its own wire's routes, where a chat turn with the same needs leaves the wire", async () => {
  await using root = await createRuntimeRoot();
  const capability = generationCapability({ turns: PREFILL_TURNS });
  const chat = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-4", api: "auto", capability });
  // Control: a chat turn that continues a row beside its tools goes to Messages, another wire.
  expect(turnRouteOf(chat, CONTINUED_TOOL_TURN).connection.wire).not.toBe(chat.wire);

  const summarize = await wireConnection(root, {
    task: "summarize",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "anthropic/claude-sonnet-4",
    api: "auto",
    capability,
  });
  const route = turnRouteOf(summarize, CONTINUED_TOOL_TURN);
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

// The forced round's own tools decide whether its composed request keeps the forced choice: a strict-tool ceiling the
// set breaks refuses the composition, so the round would send without its forced call. Red on a stand-in tool: one
// tool never breaks the ceiling, so the door answers the choice held.
test("a forced round's choice is answered with the round's own tools, which a strict-tool ceiling can refuse", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", declared: ONE_STRICT_TOOL });
  const forced: TurnNeeds = { ...TOOL_TURN, forced: true };
  const two = turnRouteOf(connection, { ...forced, toolDefinitions: [strictlySent("mood"), strictlySent("place")] });
  expect([two.forcedRound, two.choiceForced]).toEqual([true, false]);
  // Control: one strict tool fits the ceiling, and the forced choice holds.
  expect(turnRouteOf(connection, { ...forced, toolDefinitions: [strictlySent("mood")] }).choiceForced).toBe(true);
});

// A route's constructor is reachable from any route, but only the door holds its key. Red on a keyless constructor: a
// copied fact set becomes a route the door never chose.
test("a route's own constructor refuses to mint a route outside the door", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6.2-sol", api: "auto" });
  const route = turnRouteOf(connection, TOOL_TURN);
  const forge = (...args: readonly unknown[]): unknown => Reflect.construct(route.constructor, args);
  expect(() => forge({ connection, toolsRide: true })).toThrow(TypeError);
  expect(() => forge(Symbol("turn-route"), { connection, toolsRide: true })).toThrow(TypeError);
});
