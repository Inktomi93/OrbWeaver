// Among the routes that each carry a turn whole, an `auto` connection sends it on the api the model's vendor serves it on
// (`generation.nativeApi`, stated on the model's curated row), and row order decides the rest. Each case resolves a
// shipped multi-route row through the production resolver and asks the production selector where the turn goes: a turn
// every route carries reaches the native api, a turn only one route carries whole stays on that route, a model that
// states no native api keeps row order, and a pin's offer names the route `auto` would choose by the same ranking.
// @subject packages/inference/src/route/select.ts
// Model ids: the Chat-only list (gpt-5-search-api, gpt-4o-search-preview, the audio ids) is the set OpenAI serves on Chat alone, so those ids stay.
import type { ChatApi, GenerationCapability, ProviderDefInput, ProviderId } from "@orb/contracts/inference";
import {
  DIALECT,
  declaredCapabilitySchema,
  EFFORT_SPELLING,
  LITEROUTER_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
  WIRE,
} from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatRequest, Resolved, SentIntent } from "@orb/inference";
import { ownText, statedOnConnection } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import type { TranscriptChatRequest } from "#inference/contract/chat.ts";
import type { ComposedTurn } from "#inference/contract/compose.ts";
import { onRoute, statedSentOnConnection } from "#inference/contract/resolved.ts";
import { givenUpSignature } from "#inference/plan/compose.ts";
import { chooseRoute, composedTurnOf, routedChatRequest } from "#inference/route/select.ts";
import { routerHost } from "../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, generationCapability, RUNTIME_ENDPOINT, RUNTIME_KEY, wireConnection } from "../roles/runtime.fixtures.ts";

const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const LITEROUTER: ProviderId = providerIdSchema.parse(LITEROUTER_PROVIDER_ID);
const GOOGLE: ProviderId = providerIdSchema.parse("google");
const DEEPSEEK: ProviderId = providerIdSchema.parse("deepseek");
const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const VLLM: ProviderId = providerIdSchema.parse(VLLM_PROVIDER_ID);

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Say hello." }] };
const DISPLAY: SentIntent = { thinkingDisplay: "summarized" };
const SEED: SentIntent = { seed: 4 };
const EFFORT_MAX: SentIntent = { effort: "max" };

/** The route a turn with `intent` is sent on, as the executor's selector chooses it: addressed by the api the resolve
 *  put first, which on a pin is the pinned api. */
function routed(connection: Resolved<"chat">, intent: SentIntent = {}): ChatRequest {
  return routedChatRequest({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: statedSentOnConnection(intent, connection),
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
}

/** A stored connection on a shipped row, resolved through the connection door as a turn resolves it. */
async function resolvedOn(root: ServerTestHarness, provider: ProviderId, model: string, api: ChatApi | "auto" = "auto"): Promise<Resolved<"chat">> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider, key: RUNTIME_KEY });
  const declared = declaredCapabilitySchema.parse({ kind: "generation" });
  const row = await root.services.connection.create({ principal, providerId: provider, credentialId: credential.id, baseUrl: null, model, api, declared });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  return resolvedFor(resolved, "chat");
}

/** LiteRouter's list rows in the live shape, trimmed: each marks the routes that serve the model natively. */
function liteRow(id: string, endpoints: readonly string[]): Readonly<Record<string, unknown>> {
  return {
    id,
    object: "model",
    type: "chat",
    variant: "full-context",
    ["context_window"]: 1_048_576,
    ["max_output_tokens"]: 131_072,
    capabilities: { tools: true, reasoning: true, ["structured_output"]: true },
    ["capability_details"]: { reasoning: { status: "supported" } },
    ["supported_parameters"]: ["max_tokens", "reasoning_effort", "tool_choice", "tools"],
    endpoints: Object.fromEntries(endpoints.map((endpoint) => [endpoint, { status: "supported" }])),
  };
}

const LITE_GPT = "gpt-6.2-sol:full-context";
const LITE_GEMINI = "gemini-4-hydrogen:full-context";
const LITE_LIST = {
  object: "list",
  data: [liteRow(LITE_GPT, ["chat_completions", "responses"]), liteRow(LITE_GEMINI, ["chat_completions", "generate_content"])],
};

/** A LiteRouter root whose model list answers with {@link LITE_LIST}; nothing is sent. */
function liteRouterRoot(): ReturnType<typeof createRuntimeRoot> {
  return createRuntimeRoot({
    providerFetch: (input, init) => {
      const { pathname } = new URL(new Request(input, init).url);
      return Promise.resolve(Response.json(pathname.endsWith("/models") ? LITE_LIST : { object: "list", data: [] }));
    },
  });
}

test("OpenRouter: a turn every route carries whole goes on the model's native api, and a model with none offered keeps row order", async () => {
  await using root = await createRuntimeRoot();
  const claude = await resolvedOn(root, OPENROUTER, "anthropic/claude-sonnet-5.5");
  // The row leads with chat completions; Claude's native Messages route is its last.
  expect(claude.routes?.map((route) => route.api)).toEqual(["chat-completions", "responses", "anthropic-messages"]);
  expect(routed(claude).connection.api).toBe("anthropic-messages");
  const gpt = await resolvedOn(root, OPENROUTER, "openai/gpt-6.2-sol");
  expect(routed(gpt).connection.api).toBe("responses");
  // The tie is real: pinned to chat completions, the same turn gives nothing up, so the pin names no other route.
  const pinned = await resolvedOn(root, OPENROUTER, "anthropic/claude-sonnet-5.5", "chat-completions");
  const tied = routed(pinned);
  expect(tied.connection.api).toBe("chat-completions");
  expect(tied.routeOffer).toBeUndefined();
  // Control: a thinking display only Messages carries makes the same pin name it.
  expect(routed(pinned, DISPLAY).routeOffer).toBe("anthropic-messages");
  // OpenRouter offers no Gemini api, so a Gemini model's tie falls to row order.
  expect(routed(await resolvedOn(root, OPENROUTER, "google/gemini-4-hydrogen")).connection.api).toBe("chat-completions");
});

test("OpenRouter codex: an effort above the model's top level is clamped on every route, an identical give-up that goes to the native Responses route", async () => {
  await using root = await createRuntimeRoot();
  const codex = await resolvedOn(root, OPENROUTER, "openai/gpt-5.1-codex");
  expect(codex.routes?.map((route) => route.api)).toEqual(["chat-completions", "responses", "anthropic-messages"]);
  // Control: a level the model lists is carried whole by the routes, so the native Responses route wins.
  expect(routed(codex, { effort: "high" }).connection.api).toBe("responses");
  // Every route sends xhigh as the model's top level, high, naming the clamp: none gives it up less than another.
  const xhigh: SentIntent = { effort: "xhigh" };
  const clamps = (codex.routes ?? []).map((route) => {
    const request: TranscriptChatRequest = {
      connection: transcriptConnection(onRoute(codex, route)),
      signal: new AbortController().signal,
      params: statedSentOnConnection(xhigh, codex),
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    };
    const composed = composedTurnOf(request);
    return composed.ok ? composed.warnings.filter((warning) => warning.code === WARNING_CODE.effortClamped).map((warning) => warning.appliedEffort) : composed;
  });
  expect(clamps).toEqual([["high"], ["high"], ["high"]]);
  // The routes give up the identical set, so it is a tie: the native Responses route carries the turn, not row order's chat completions.
  expect(routed(codex, xhigh).connection.api).toBe("responses");
});

test("OpenRouter: Claude 4.6 refuses top-p beside temperature on every route, so each gives it up alike and the native Messages route carries the turn", async () => {
  // OpenRouter's model row for a Claude 4.x model lists the samplers it relays (GET /api/v1/models).
  const listed = {
    id: "anthropic/claude-sonnet-4.6",
    ["supported_parameters"]: ["max_tokens", "temperature", "top_p", "top_k", "stop"],
    ["context_length"]: 1_000_000,
  };
  const host = routerHost([{ row: listed, endpoints: [] }]);
  await using root = await createRuntimeRoot({ providerFetch: (input, init) => host.fetch(input, init) });
  const claude = await resolvedOn(root, OPENROUTER, listed.id);
  // Reasoning off, so the samplers Claude refuses beside thinking do not withhold temperature first.
  const pair: SentIntent = { temperature: 0.7, topP: 0.9, effort: "none" };
  const routes = nonEmpty(claude.routes ?? []);
  const givenUpWith = (intent: SentIntent): readonly unknown[] =>
    routes.map((route) => {
      const composed = composedTurnOf({
        connection: transcriptConnection(onRoute(claude, route)),
        signal: new AbortController().signal,
        params: statedSentOnConnection(intent, claude),
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [USER_LINE],
      });
      return composed.ok ? givenUpSignature(composed) : composed;
    });
  const givenUp = givenUpWith(pair);
  // The conflict drop is a give-up on each route, named by the knob: no route claims the whole intent.
  expect(givenUp).toEqual(routes.map(() => "topP"));
  expect(routed(claude, pair).connection.api).toBe("anthropic-messages");
  // A pin to chat completions has no route that would carry more, so it names none.
  expect(routed(await resolvedOn(root, OPENROUTER, listed.id, "chat-completions"), pair).routeOffer).toBeUndefined();
  // Control: temperature alone gives nothing up anywhere.
  expect(givenUpWith({ temperature: 0.7, effort: "none" })).toEqual(routes.map(() => ""));
});

test("OpenRouter with no model list loaded: a Claude 4.6 temperature rides every route, so the native Messages route carries the turn", async () => {
  await using root = await createRuntimeRoot();
  const claude = await resolvedOn(root, OPENROUTER, "anthropic/claude-sonnet-4.6");
  const routes = nonEmpty(claude.routes ?? []);
  const temperature: SentIntent = { temperature: 0.7, effort: "none" };
  const givenUp = routes.map((route) => {
    const composed = composedTurnOf({
      connection: transcriptConnection(onRoute(claude, route)),
      signal: new AbortController().signal,
      params: statedSentOnConnection(temperature, claude),
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
    return { api: route.api, givenUp: composed.ok ? givenUpSignature(composed) : composed };
  });
  expect(givenUp).toEqual(routes.map((route) => ({ api: route.api, givenUp: "" })));
  expect(routed(claude, temperature).connection.api).toBe("anthropic-messages");
});

/** The levels a route's composed turn sends for a stated effort the model clamps. */
function clampedLevels(connection: Resolved<"chat">, route: NonNullable<Resolved<"chat">["routes"]>[number], params: SentIntent): unknown[] {
  const composed = composedTurnOf({
    connection: transcriptConnection(onRoute(connection, route)),
    signal: new AbortController().signal,
    params: statedSentOnConnection(params, connection),
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  return composed.ok ? composed.warnings.filter((warning) => warning.code === WARNING_CODE.effortClamped).map((warning) => warning.appliedEffort) : [];
}

// No shipped route pair clamps one stated effort to different levels, so this case sets the sent level on real composed
// turns: it is the boundary of the selector's tie rule (the sent level is part of what a route gave up), not a state a
// connection reaches.
test("a tie the selector reads from the level each route sent: the same level goes native, different levels keep row order", async () => {
  await using root = await createRuntimeRoot();
  const codex = await resolvedOn(root, OPENROUTER, "openai/gpt-5.1-codex");
  const routes = codex.routes ?? [];
  const request = (route: (typeof routes)[number]): TranscriptChatRequest => ({
    connection: transcriptConnection(onRoute(codex, route)),
    signal: new AbortController().signal,
    params: statedSentOnConnection({ effort: "xhigh" }, codex),
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  // Every route clamps xhigh, so each composed turn carries the clamp warning; only the level it sent is set here.
  const sending =
    (levelOn: (api: ChatApi) => "high" | "xhigh") =>
    (route: (typeof routes)[number]): ComposedTurn<ChatApi> => {
      const composed = composedTurnOf(request(route));
      if (!composed.ok) {
        throw new Error(`${route.api} refused the turn`);
      }
      return {
        ...composed,
        warnings: composed.warnings.map((warning) =>
          warning.code === WARNING_CODE.effortClamped ? { ...warning, appliedEffort: levelOn(route.api) } : warning,
        ),
      };
    };
  // Control: the same level on every route is the identical give-up, which the native Responses route wins.
  expect(
    chooseRoute(
      routes,
      sending(() => "high"),
    ),
  ).toMatchObject({ ok: true, route: { api: "responses" } });
  // Chat sends xhigh where Responses sends high: chat gives up less of the stated level, so the native route does not take the tie.
  expect(
    chooseRoute(
      routes,
      sending((api) => (api === "chat-completions" ? "xhigh" : "high")),
    ),
  ).toMatchObject({ ok: true, route: { api: "chat-completions" } });
});

test("a give-up signature names each dropped value and the level each clamp sent, and nothing for a warning that gives nothing up", async () => {
  await using root = await createRuntimeRoot();
  const codex = await resolvedOn(root, OPENROUTER, "openai/gpt-5.1-codex");
  const [route] = codex.routes ?? [];
  if (route === undefined) {
    throw new Error("the fixture model offers no route");
  }
  const composed = composedTurnOf({
    connection: transcriptConnection(onRoute(codex, route)),
    signal: new AbortController().signal,
    params: statedSentOnConnection({ effort: "xhigh" }, codex),
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  if (!composed.ok) {
    throw new Error("the fixture turn refused");
  }
  const withWarnings = (warnings: ComposedTurn<ChatApi>["warnings"]): ComposedTurn<ChatApi> => ({ ...composed, fallbacks: [], warnings });
  const clamp = (appliedEffort: "high" | "xhigh"): ComposedTurn<ChatApi>["warnings"][number] => ({
    code: WARNING_CODE.effortClamped,
    message: ownText`clamped`,
    appliedEffort,
  });
  const dropped = { code: WARNING_CODE.effortDropped, message: ownText`dropped` } as const;
  const reshaped = { code: WARNING_CODE.historyReshapedForRoleFloor, message: ownText`reshaped` } as const;
  expect(givenUpSignature(withWarnings([clamp("high")]))).toBe("effort sent high\nthe effort level");
  expect(givenUpSignature(withWarnings([clamp("xhigh")]))).not.toBe(givenUpSignature(withWarnings([clamp("high")])));
  // A warning that gives nothing up adds nothing; two give-ups are told apart by a separator.
  expect(givenUpSignature(withWarnings([reshaped, clamp("high"), dropped]))).toBe("effort\neffort sent high\nthe effort level");
});

/** A server whose chat route spells no effort field, so it drops a stated effort, while its Responses route carries it. Both drop a display. */
const CHAT_DROPS_EFFORT: ProviderDefInput = {
  id: "effort-only-on-responses",
  label: "Chat drops effort",
  auth: "apiKey",
  baseUrl: RUNTIME_ENDPOINT,
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
  ],
};

test("a route that gives up less beats the native route, routes that give up different values keep row order, and an identical set goes native", async () => {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: CHAT_DROPS_EFFORT });
  const on = (nativeApi: GenerationCapability["nativeApi"]): Promise<Resolved<"chat">> =>
    wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse(CHAT_DROPS_EFFORT.id),
      model: "effort-model",
      api: "auto",
      capability: generationCapability({ nativeApi }),
    });
  // Chat completions is native but drops the effort that Responses carries whole: the route that gives up less wins.
  expect(routed(await on("chat-completions"), { effort: "high" }).connection.api).toBe("responses");
  // Control: both give up the display, and chat also the effort. The sets differ, so row order decides, not the native Responses.
  expect(routed(await on("responses"), { effort: "high", thinkingDisplay: "summarized" }).connection.api).toBe("chat-completions");
  // The identical set (the display alone) is a tie, so the native Responses route wins.
  expect(routed(await on("responses"), { thinkingDisplay: "summarized" }).connection.api).toBe("responses");
});

test("LiteRouter: GPT ties go to Responses and Gemini ties to the native API, while a turn only chat carries whole stays there", async () => {
  await using root = await liteRouterRoot();
  const gpt = await resolvedOn(root, LITEROUTER, LITE_GPT);
  expect(gpt.routes?.map((route) => route.api)).toEqual(["chat-completions", "responses"]);
  expect(routed(gpt).connection.api).toBe("responses");
  const gemini = await resolvedOn(root, LITEROUTER, LITE_GEMINI);
  expect(gemini.routes?.map((route) => route.api)).toEqual(["chat-completions", "google-generative-ai"]);
  expect(routed(gemini).connection.api).toBe("google-generative-ai");
  // These ids list no effort max, so every route clamps it to high: the routes give up the identical set, which is a tie
  // the native api breaks.
  expect(statedOnConnection(EFFORT_MAX, gemini)).toEqual(EFFORT_MAX);
  expect(routed(gemini, EFFORT_MAX).connection.api).toBe("google-generative-ai");
  expect(routed(gpt, EFFORT_MAX).connection.api).toBe("responses");
  // The tie is real: each route sends the same level, so neither gives up more of the stated effort.
  for (const connection of [gpt, gemini]) {
    expect(new Set((connection.routes ?? []).flatMap((route) => clampedLevels(connection, route, EFFORT_MAX)))).toEqual(new Set(["high"]));
  }
});

test("Google: a tied turn and a seed only the native route carries both go native", async () => {
  await using root = await createRuntimeRoot();
  const gemini = await resolvedOn(root, GOOGLE, "gemini-4-hydrogen");
  expect(routed(gemini).connection.api).toBe("google-generative-ai");
  // The compatible layer drops the seed, so only the native route carries this turn whole.
  expect(statedOnConnection(SEED, gemini)).toEqual(SEED);
  expect(routed(gemini, SEED).connection.api).toBe("google-generative-ai");
});

/** The native api each offered route's folded capability states, in row order. */
function nativeApis(connection: Resolved<"chat">): readonly (GenerationCapability["nativeApi"] | "none")[] {
  return (connection.routes ?? [connection]).map((route) => (route.capability.kind === "generation" ? route.capability.generation.nativeApi : "none"));
}

test("OpenAI: a GPT id OpenAI serves on Chat only states no native api, and no local engine's gpt- id states one", async () => {
  await using root = await createRuntimeRoot();
  // Control: a GPT family id states Responses on both of the vendor's routes.
  expect(nativeApis(await resolvedOn(root, OPENAI, "gpt-6-luna"))).toEqual(["responses", "responses"]);
  for (const model of ["gpt-5-search-api", "gpt-4o-search-preview", "gpt-audio-1.5", "gpt-audio", "gpt-4o-audio-preview"]) {
    const connection = await resolvedOn(root, OPENAI, model);
    expect(nativeApis(connection), model).toEqual([undefined, undefined]);
    expect(routed(connection).connection.api, model).toBe("chat-completions");
  }
  const local = await wireConnection(root, { task: "chat", providerId: VLLM, model: "gpt-j-6b", api: "auto" });
  expect(local.routes?.map((route) => route.api)).toContain("responses");
  expect(nonEmpty(nativeApis(local)).every((api) => api === undefined)).toBe(true);
});

test("DeepSeek: a model that states no native api keeps row order on a tie", async () => {
  await using root = await createRuntimeRoot();
  const deepseek = await resolvedOn(root, DEEPSEEK, "deepseek-v4-pro");
  expect(deepseek.routes?.map((route) => (route.capability.kind === "generation" ? route.capability.generation.nativeApi : route.capability.kind))).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  const plain = routed(deepseek);
  expect([plain.connection.api, plain.connection.route.path]).toEqual(["chat-completions", null]);
});

/** A server whose chat route spells no effort field, and whose Responses and Messages routes each carry one. */
const EFFORT_ON_LATER_ROUTES: ProviderDefInput = {
  id: "effort-on-later-routes",
  label: "Effort on later routes",
  auth: "apiKey",
  baseUrl: RUNTIME_ENDPOINT,
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"], features: { effort: EFFORT_SPELLING.reasoningEffort } },
    { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"], path: "/anthropic" },
  ],
};

test("auto and a pin's offer both rank a whole native route ahead of an earlier whole one", async () => {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: EFFORT_ON_LATER_ROUTES });
  const on = (api: ChatApi | "auto", nativeApi?: GenerationCapability["nativeApi"]): Promise<Resolved<"chat">> =>
    wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse(EFFORT_ON_LATER_ROUTES.id),
      model: "effort-model",
      api,
      capability: generationCapability(nativeApi === undefined ? {} : { nativeApi }),
    });
  const effort: SentIntent = { effort: "high" };
  // Chat completions drops the stated effort; Responses and Messages carry it whole, and Messages is the native api.
  expect(routed(await on("auto", "anthropic-messages"), effort).connection.api).toBe("anthropic-messages");
  expect(routed(await on("chat-completions", "anthropic-messages"), effort).routeOffer).toBe("anthropic-messages");
  // Control: the same model stating no native api takes the first whole route, and the pin names it.
  expect(routed(await on("auto"), effort).connection.api).toBe("responses");
  expect(routed(await on("chat-completions"), effort).routeOffer).toBe("responses");
  // A native api whose route gives the effort up does not win: the first whole route carries the turn.
  expect(routed(await on("auto", "chat-completions"), effort).connection.api).toBe("responses");
});
