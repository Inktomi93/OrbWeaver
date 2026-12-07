// The cross-route live suite's model table and driver: each model on every route we offer for it, one small turn per
// case, through the production funnel (a stored connection, `runtime.resolve`, `toChatRequest`, the executor's route
// selection and backend). Each case reads back the body the route sent from the root's wire capture and holds it to the
// facts the resolve folded for that route. The expected wire spellings live in the per-wire readers below: they are
// each vendor's documented request vocabulary, never a copy of the planner.
//
// A route is reached by pinning its api on the connection and addressing the resolved connection to the offered route
// with that api and path. The addressed connection drops the row's other offered routes, because the selector otherwise
// sends on the first route that composes: DeepSeek's `/beta` chat route is reachable on purpose only this way.
//
// A finding the request shows is a known failure every run. A finding the vendor's reply decides (`VENDOR_FINDINGS`)
// passes its case as that finding only when the turn fails with the finding's own error.
//
// An OpenRouter chat or Messages connection asks for `debug.echo_upstream_body`, so its capture also holds the body
// OpenRouter sent upstream; the suite diffs it against the body the direct route sent for the same model and turn. The
// Responses route does not ask: its `response.debug` frame ends the turn with no content (a board finding).
//
// Every send carries a deadline, so a turn that never settles fails its case instead of holding the run, and asks for
// no response-cache replay, so the second send of the cache turn reaches the vendor.
import { lookup } from "node:dns/promises";
import { wireCapturesResponseSchema } from "@orb/contracts/debug";
import type { ChatApi, GenerationCapability, Wire } from "@orb/contracts/inference";
import {
  acceptsMidConversationSystem,
  acceptsRequiredToolChoice,
  declaredCapabilitySchema,
  OPENROUTER_PROVIDER_ID,
  reasoningOffModeOf,
  turnsOf,
  WIRE_ADDS_THINKING_BUDGET,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatResult, ChatToolDefinition, ChatTurnInput, Resolved } from "@orb/inference";
import { ProviderError, toChatRequest } from "@orb/inference";
import type { ChatId } from "@orb/kit/ids";
import { projectJsonSchema } from "@orb/kit/json-schema";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import type { ProviderKeyName } from "@orb/tooling/floor/process/operator-keys";
import { operatorKey, PROVIDER_KEY_NAMES_BY_PROVIDER, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { z } from "zod";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";

/** Every turn a route runs, in the order the item lists them. */
export const CROSS_ROUTE_TURNS = [
  "plain",
  "tools-auto",
  "tools-forced",
  "structured",
  "thinking-effort",
  "thinking-off",
  "tools-with-thinking",
  "structured-with-tools",
  "system-row-mid-chat",
  "cache-write-then-read",
  "stop-sequence",
] as const;
export type CrossRouteTurn = (typeof CROSS_ROUTE_TURNS)[number];

/** The turns whose facts differ by model. A model priced in the family's top tier runs only these: the rest hold the
 *  same on every model of its family, and the cheaper models run them. */
const MODEL_FACT_TURNS: ReadonlySet<CrossRouteTurn> = new Set<CrossRouteTurn>([
  "tools-forced",
  "structured",
  "thinking-effort",
  "thinking-off",
  "tools-with-thinking",
  "system-row-mid-chat",
]);

export const MAX_OUTPUT_TOKENS = 32;
/** A tool call or a structured answer cut by the cap is a stalled turn on some routes (a board finding), so the turns
 *  that end in one get room for a short call. */
const CALL_OUTPUT_TOKENS = 64;
/** The Agent SDK runtime fails a turn the cap cuts, retrying it first, so its turns get room for a short reply. */
const AGENT_SDK_OUTPUT_TOKENS = 1024;
/** How long one send may take before the case calls it stalled. */
const TURN_DEADLINE_MS = 60_000;
/** The set effort a thinking turn asks for: the lowest level every model here names. */
const SET_EFFORT = "low";
const OFF_EFFORT = "none";
const STOP_WORD = "PELICAN";
const TOOL_NAME = "get_weather";
const FORMAT_NAME = "city_answer";
const SYSTEM_PROMPT = "Answer in at most five words.";
const MID_CHAT_SYSTEM_NOTE = "Answer in French.";
/** A static system block past the cacheable minimum of every model here, so a second turn can read what the first
 *  wrote. Deterministic, so both sends carry the same bytes. */
const CACHEABLE_SYSTEM = Array.from(
  { length: 160 },
  (_, index) => `Rule ${index + 1}: the weather desk answers each question about a city in plain words and never invents a forecast.`,
).join("\n");
/** The ceiling one run's spend must stay under, in USD. */
export const SPEND_CEILING_USD = 10;

export const LIVE_TIMEOUT_MS = 180_000;

const TOOL: ChatToolDefinition = {
  type: "function",
  name: TOOL_NAME,
  description: "The current weather for a city.",
  inputSchema: projectJsonSchema(z.object({ city: z.string() })),
  inputShape: { city: z.string() },
};

const FORMAT = { name: FORMAT_NAME, description: "The city the question names.", schema: projectJsonSchema(z.object({ city: z.string() })) };

const ECHO_EXTRAS = { debug: { ["echo_upstream_body"]: true } };

/** One route a model runs on: the built-in row, the api it is pinned to, and the route path that tells two routes of
 *  one api apart. `direct` names the vendor's own route an OpenRouter route is compared with. */
export interface LiveRoute {
  readonly label: string;
  readonly providerId: string;
  readonly model: string;
  readonly api: ChatApi;
  readonly path: string | null;
  /** The operator key names, probe key first. */
  readonly keyNames: readonly ProviderKeyName[];
  /** A custom endpoint's base URL; absent on a hosted row. */
  readonly baseUrl?: string;
  /** The label of the direct route the same turn is compared with, on a router route. */
  readonly direct?: string;
}

/** `facts` runs only {@link MODEL_FACT_TURNS}. `skip` names why the whole model does not run. */
export interface LiveModel {
  readonly name: string;
  readonly tier: "full" | "facts";
  readonly routes: readonly LiveRoute[];
  readonly skip?: string;
}

/** One case: a route and a turn, and why it does not run or which finding it reproduces. */
export interface CrossRouteCase {
  readonly route: LiveRoute;
  readonly turn: CrossRouteTurn;
  readonly skip?: string;
  readonly finding?: string;
}

const probeFirst = (names: readonly ProviderKeyName[]): readonly ProviderKeyName[] => names.toReversed();
const ANTHROPIC_KEYS = probeFirst(PROVIDER_KEY_NAMES_BY_PROVIDER.anthropic);
const OPENROUTER_KEYS = probeFirst(PROVIDER_KEY_NAMES_BY_PROVIDER.openrouter);
const OPENAI_KEYS = probeFirst(PROVIDER_KEY_NAMES_BY_PROVIDER.openai);
const GOOGLE_KEYS = PROVIDER_KEY_NAMES_BY_PROVIDER.google;
const DEEPSEEK_KEYS = probeFirst(PROVIDER_KEY_NAMES_BY_PROVIDER.deepseek);
const NANOGPT_KEYS = probeFirst(PROVIDER_KEY_NAMES_BY_PROVIDER.nanogpt);
const LITEROUTER_KEYS = probeFirst(PROVIDER_KEY_NAMES_BY_PROVIDER.literouter);
const GEMINI_COMPAT_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const DIRECT_LABEL = "direct";
const DIRECT_RESPONSES_LABEL = "direct Responses";

/** OpenRouter's three protocols for one id, each compared with `direct` (by api when the vendor has two routes). */
function openRouterRoutes(model: string, direct: (api: ChatApi) => string): readonly LiveRoute[] {
  const base = { providerId: OPENROUTER_PROVIDER_ID, model, keyNames: OPENROUTER_KEYS };
  return [
    { ...base, label: "OpenRouter chat", api: "chat-completions", path: null, direct: direct("chat-completions") },
    { ...base, label: "OpenRouter Responses", api: "responses", path: null, direct: direct("responses") },
    { ...base, label: "OpenRouter Messages", api: "anthropic-messages", path: "/api", direct: direct("anthropic-messages") },
  ];
}

function claude(direct: string, routed: string, tier: LiveModel["tier"], agentSdk = false): LiveModel {
  return {
    name: direct,
    tier,
    routes: [
      { label: DIRECT_LABEL, providerId: "anthropic", model: direct, api: "anthropic-messages", path: null, keyNames: ANTHROPIC_KEYS },
      ...openRouterRoutes(routed, () => DIRECT_LABEL),
      ...(agentSdk ? [{ label: "Agent SDK", providerId: "claude-api", model: direct, api: "agent-sdk" as const, path: null, keyNames: ANTHROPIC_KEYS }] : []),
    ],
  };
}

function gpt(id: string, tier: LiveModel["tier"]): LiveModel {
  const direct = { providerId: "openai", model: id, path: null, keyNames: OPENAI_KEYS };
  return {
    name: id,
    tier,
    routes: [
      { ...direct, label: DIRECT_LABEL, api: "chat-completions" },
      { ...direct, label: DIRECT_RESPONSES_LABEL, api: "responses" },
      // OpenRouter's Messages route converts to the upstream's own protocol, so it is compared with direct chat.
      ...openRouterRoutes(`openai/${id}`, (api) => (api === "responses" ? DIRECT_RESPONSES_LABEL : DIRECT_LABEL)),
    ],
  };
}

function gemini(id: string, tier: LiveModel["tier"], skip?: string): LiveModel {
  return {
    name: id,
    tier,
    routes: [
      { label: "native", providerId: "google", model: id, api: "google-generative-ai", path: null, keyNames: GOOGLE_KEYS },
      { label: "compat", providerId: "custom-openai", model: id, api: "chat-completions", path: null, keyNames: GOOGLE_KEYS, baseUrl: GEMINI_COMPAT_BASE },
    ],
    ...(skip === undefined ? {} : { skip }),
  };
}

const DEEPSEEK_MODEL = "deepseek-flash";
const KIMI_ROUTED = "moonshotai/kimi-k3.1-pro";

/** The models, newest first in each family. */
export const LIVE_MODELS: readonly LiveModel[] = [
  claude("claude-sonnet-5-5", "anthropic/claude-sonnet-5.5", "full", true),
  claude("claude-opus-5-5", "anthropic/claude-opus-5.5", "facts"),
  claude("claude-haiku-5-5", "anthropic/claude-haiku-5.5", "full"),
  claude("claude-fable-5-2", "anthropic/claude-fable-5.2", "facts"),
  claude("claude-opus-4-8", "anthropic/claude-opus-4.8", "facts"),
  claude("claude-sonnet-4-6", "anthropic/claude-sonnet-4.6", "full"),
  gpt("gpt-6.2-astra", "facts"),
  gpt("gpt-6.2-sol", "full"),
  gpt("gpt-6.1-sol", "full"),
  gpt("gpt-6.1-terra", "full"),
  gpt("gpt-6-astra", "facts"),
  gpt("gpt-6-sol", "full"),
  gpt("gpt-6-luna", "full"),
  gpt("gpt-5.6-sol", "facts"),
  gpt("gpt-5.6-terra", "full"),
  gpt("gpt-5.6-luna", "full"),
  gemini("gemini-4-carbon", "facts"),
  gemini("gemini-4-neon", "full"),
  gemini("gemini-4-hydrogen", "full"),
  gemini("gemini-4-argon", "facts", "deprecated: a new key answers 404 naming Carbon (docs/law/model-matrix-google-gemini.md, Models in scope)"),
  gemini("gemini-3.8-flash", "full"),
  gemini("gemini-3.6-flash", "full"),
  gemini("gemini-3.5-flash-lite", "full"),
  gemini("gemini-3.1-pro-preview", "facts"),
  {
    name: DEEPSEEK_MODEL,
    tier: "full",
    routes: [
      { label: "chat", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "chat-completions", path: null, keyNames: DEEPSEEK_KEYS },
      { label: "beta", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "chat-completions", path: "/beta", keyNames: DEEPSEEK_KEYS },
      { label: "Responses", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "responses", path: null, keyNames: DEEPSEEK_KEYS },
      { label: "Anthropic", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "anthropic-messages", path: "/anthropic", keyNames: DEEPSEEK_KEYS },
    ],
  },
  {
    name: "kimi-k3.1-pro",
    tier: "full",
    routes: [
      { label: "OpenRouter chat", providerId: OPENROUTER_PROVIDER_ID, model: KIMI_ROUTED, api: "chat-completions", path: null, keyNames: OPENROUTER_KEYS },
      { label: "NanoGPT", providerId: "nanogpt", model: KIMI_ROUTED, api: "chat-completions", path: null, keyNames: NANOGPT_KEYS },
      // A context-variant id: a plain one answers LiteRouter's chat-memory notice (docs/law/literouter-api-surface.md).
      {
        label: "LiteRouter",
        providerId: "literouter",
        model: "kimi-k3.1-pro:full-context",
        api: "chat-completions",
        path: null,
        keyNames: LITEROUTER_KEYS,
      },
    ],
  },
];

/** A finding a run reproduced: the cases it fails, by model family, route label and turn. Each case stays registered
 *  as a known failure naming the finding, so a fix turns it red and asks for the entry's removal. */
interface KnownFinding {
  readonly finding: string;
  readonly family: string;
  readonly route: string;
  readonly turns: readonly CrossRouteTurn[];
}

const KNOWN_FINDINGS: readonly KnownFinding[] = [
  {
    finding: "Gemini compat sends no reasoning_effort: a set effort and off both ride as chat_template_kwargs",
    family: "gemini-",
    route: "compat",
    turns: ["tools-forced", "structured", "thinking-effort", "thinking-off", "tools-with-thinking", "structured-with-tools"],
  },
  {
    finding: "OpenRouter Responses drops a Claude turn's stop sequences that its facts carry",
    family: "claude-",
    route: "OpenRouter Responses",
    turns: ["stop-sequence"],
  },
  {
    finding: "OpenRouter Responses places no prompt-cache breakpoint for Claude though its facts state explicit markers",
    family: "claude-",
    route: "OpenRouter Responses",
    turns: ["cache-write-then-read"],
  },
];

/** A finding the vendor's reply decides: the defect fires only when the model's capped reply takes a given shape, which
 *  differs from run to run. A case in its scope passes when the turn is accepted, and passes as the finding when the turn
 *  fails with the finding's error; any other failure is red. */
interface VendorFinding {
  readonly finding: string;
  readonly family: string;
  readonly applies: (route: LiveRoute) => boolean;
  /** Text the turn's error carries when this defect fired. */
  readonly signature: string;
}

const VENDOR_FINDINGS: readonly VendorFinding[] = [
  {
    finding: 'OpenRouter Responses fails a Claude turn that streams "response.reasoning_text" frames: the row declares no responsesReasoningStream "text"',
    family: "claude-",
    applies: (route) => route.label === "OpenRouter Responses",
    signature: 'received the frame "response.reasoning_text.delta"',
  },
  {
    finding: 'Gemini compat fails a turn whose capped reply is all thought: the stream ends on an "extra_content" delta with no content',
    family: "gemini-",
    applies: (route) => route.label === "compat",
    signature: 'the delta key "extra_content" arrived',
  },
  {
    finding: "A Messages turn cut by its output cap inside a tool call fails: the stream ends with tool-input deltas and no tool call",
    family: "",
    applies: (route) => route.api === "anthropic-messages",
    signature: "but no terminal tool-call part",
  },
];

/** The vendor-decided finding a failed case reproduced, or none when its error is not one. */
export function vendorFindingHit(model: LiveModel, route: LiveRoute, error: unknown): string | undefined {
  const text = errorText(error);
  return VENDOR_FINDINGS.find((known) => model.name.startsWith(known.family) && known.applies(route) && text.includes(known.signature))?.finding;
}

function findingFor(model: LiveModel, route: LiveRoute, turn: CrossRouteTurn): string | undefined {
  return KNOWN_FINDINGS.find((known) => model.name.startsWith(known.family) && route.label === known.route && known.turns.includes(turn))?.finding;
}

function caseSkip(model: LiveModel, route: LiveRoute, turn: CrossRouteTurn): string | undefined {
  if (model.skip !== undefined) {
    return model.skip;
  }
  if (model.tier === "facts" && !MODEL_FACT_TURNS.has(turn)) {
    return "a top-tier model runs only the turns whose facts differ by model; its family's cheaper models run this one";
  }
  if (route.api === "agent-sdk" && turn === "tools-forced") {
    return "the Agent SDK route has no tool-choice field: its runtime loops over MCP tools (docs/law/model-matrix-anthropic.md, Tools)";
  }
  return undefined;
}

export function caseName(model: LiveModel, route: LiveRoute, turn: CrossRouteTurn): string {
  return `${model.name} ${route.label}/${turn}`;
}

export function casesOf(model: LiveModel): readonly CrossRouteCase[] {
  return model.routes.flatMap((route) =>
    CROSS_ROUTE_TURNS.map((turn) => {
      const skip = caseSkip(model, route, turn);
      const finding = findingFor(model, route, turn);
      return { route, turn, ...(skip === undefined ? {} : { skip }), ...(finding === undefined ? {} : { finding }) };
    }),
  );
}

export function keyFor(route: LiveRoute): string | null {
  const env = readMainEnv();
  return route.keyNames.map((name) => operatorKey(name, env)).find((key) => key !== null) ?? null;
}

/** A failed turn's error as text: its class and message, or none when the turn settled. */
export function errorText(error: unknown): string {
  if (error === null) {
    return "";
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : JSON.stringify(error);
}

/** Why the vendor's answer makes the key unusable, or undefined when the failure is a verdict on the turn. */
export function keyUnusableReason(error: unknown): string | undefined {
  const status = error instanceof ProviderError ? error.apiErrorStatus : undefined;
  return status === 401 || status === 403 ? `key unusable: the service answered ${status}` : undefined;
}

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

/** The composed root with the wire-capture ring on, dialing the real network unless a case scripts `providerFetch`. */
export function crossRouteRoot(options: ServerHarnessOptions = {}): Promise<ServerTestHarness> {
  return conformanceRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost }, ...options });
}

/** The wire an api speaks on the rows here. */
function wireOf(api: ChatApi): Wire {
  switch (api) {
    case "anthropic-messages":
      return "anthropic-messages";
    case "google-generative-ai":
      return "google-generative-ai";
    case "agent-sdk":
      return "agent-sdk";
    case "chat-completions":
    case "responses":
      return "openai-compat";
    default:
      throw new Error(`no wire for the ${String(api satisfies never)} api`);
  }
}

type CredentialId = Awaited<ReturnType<ServerTestHarness["services"]["credentials"]["add"]>>["id"];

/** One stored key per provider on a root, shared by its cases: two cases adding the same key at once collide. */
const CREDENTIALS = new WeakMap<ServerTestHarness, Map<string, Promise<CredentialId>>>();

function credentialFor(root: ServerTestHarness, providerId: string, key: string): Promise<CredentialId> {
  const byProvider = CREDENTIALS.get(root) ?? new Map<string, Promise<CredentialId>>();
  CREDENTIALS.set(root, byProvider);
  const stored =
    byProvider.get(providerId) ??
    root.principalFor(root.ownerId).then(async (principal) => (await root.services.credentials.add({ principal, provider: providerId, key })).id);
  byProvider.set(providerId, stored);
  return stored;
}

/** The connection's stored declaration: the model's kind, and on an OpenRouter chat or Messages route the echo ask. */
function declaredFor(route: LiveRoute): ReturnType<typeof declaredCapabilitySchema.parse> {
  const echoes = route.providerId === OPENROUTER_PROVIDER_ID && route.api !== "responses";
  const entry = { route: { wire: wireOf(route.api), api: route.api, path: route.path }, extras: ECHO_EXTRAS };
  return declaredCapabilitySchema.parse({ kind: "generation", ...(echoes ? { routes: [entry] } : {}) });
}

/** One stored connection per route on a root, shared by the route's turns. Each is created under the route's own label:
 *  the minted default is the same for every route of one model, and concurrent creates race on the label's uniqueness. */
const CONNECTIONS = new WeakMap<ServerTestHarness, Map<string, Promise<Resolved<"chat">>>>();

/** The route's connection on this root, created on its first turn. */
export function connectionOn(root: ServerTestHarness, route: LiveRoute, key: string): Promise<Resolved<"chat">> {
  const byRoute = CONNECTIONS.get(root) ?? new Map<string, Promise<Resolved<"chat">>>();
  CONNECTIONS.set(root, byRoute);
  const connection = byRoute.get(route.label) ?? createConnection(root, route, key);
  byRoute.set(route.label, connection);
  return connection;
}

/** The stored connection pinned to the route's api, its facts read in full as the editor reads them, resolved, and
 *  addressed to that route alone. The full read warms the catalog mirror a running server keeps warm, so the turn's
 *  resolve folds the vendor's listed facts as a user's turn does. */
async function createConnection(root: ServerTestHarness, route: LiveRoute, key: string): Promise<Resolved<"chat">> {
  const principal = await root.principalFor(root.ownerId);
  const stored = await root.services.connection.create({
    principal,
    providerId: route.providerId,
    credentialId: await credentialFor(root, route.providerId, key),
    label: `${route.label} · ${route.model}`,
    baseUrl: route.baseUrl ?? null,
    model: route.model,
    api: route.api,
    allowBackground: true,
    declared: declaredFor(route),
  });
  const signal = new AbortController().signal;
  await root.services.connection.capabilities({ reach: "full", principal, connectionId: stored.id, signal });
  const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "chat", connectionId: stored.id, reach: "held" });
  // The resolved fields describe the first offered route; `routes` lists every route of the pinned api.
  const offered = [resolved, ...(resolved.routes ?? [])];
  const match = offered.find((candidate) => candidate.api === route.api && candidate.route.path === route.path);
  if (match === undefined) {
    throw new Error(`the ${route.providerId} row offers no ${route.api} route at ${route.path ?? "its base"}`);
  }
  return { ...resolved, ...match, task: "chat", routes: undefined, unpinnedRoutes: undefined };
}

/** The generation facts the resolve folded for the addressed route. */
export function generationOf(connection: Resolved<"chat">): GenerationCapability {
  if (connection.capability.kind !== "generation") {
    throw new Error(`the route resolved a ${connection.capability.kind} model`);
  }
  return connection.capability.generation;
}

interface TurnShape {
  readonly params: UserIntent;
  readonly tools: boolean;
  readonly forced: boolean;
  readonly structured: boolean;
  readonly history: readonly ChatHistoryMessage[];
  readonly system: string;
  /** How many times the turn is sent on one chat. */
  readonly sends: 1 | 2;
}

const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "What is the weather in Oslo?" }] };
const MID_CHAT_ROW: ChatHistoryMessage = { role: "system", content: MID_CHAT_SYSTEM_NOTE };
const CAP = { maxOutputTokens: MAX_OUTPUT_TOKENS } satisfies UserIntent;
const CALL_CAP = { maxOutputTokens: CALL_OUTPUT_TOKENS } satisfies UserIntent;

const PLAIN: TurnShape = { params: CAP, tools: false, forced: false, structured: false, history: [ASK], system: SYSTEM_PROMPT, sends: 1 };

/** What each turn sends. A forced, structured or tools-beside-format turn asks for thinking off, so a model whose
 *  forced choice needs a turn that does not reason can honour it; a mandatory model keeps thinking and says so. */
const TURNS: Record<CrossRouteTurn, TurnShape> = {
  plain: PLAIN,
  "tools-auto": { ...PLAIN, params: CALL_CAP, tools: true },
  "tools-forced": { ...PLAIN, params: { ...CALL_CAP, effort: OFF_EFFORT }, tools: true, forced: true },
  structured: { ...PLAIN, params: { ...CALL_CAP, effort: OFF_EFFORT }, structured: true },
  "thinking-effort": { ...PLAIN, params: { ...CAP, effort: SET_EFFORT } },
  "thinking-off": { ...PLAIN, params: { ...CAP, effort: OFF_EFFORT } },
  "tools-with-thinking": { ...PLAIN, params: { ...CALL_CAP, effort: SET_EFFORT }, tools: true },
  "structured-with-tools": { ...PLAIN, params: { ...CALL_CAP, effort: OFF_EFFORT }, tools: true, structured: true },
  // Mid-chat is depth 0: a system row as the last row before the reply, after the latest user row.
  "system-row-mid-chat": { ...PLAIN, history: [ASK, MID_CHAT_ROW] },
  "cache-write-then-read": { ...PLAIN, system: CACHEABLE_SYSTEM, sends: 2 },
  "stop-sequence": {
    ...PLAIN,
    params: { ...CAP, stop: [STOP_WORD] },
    history: [{ role: "user", content: [{ type: "text", text: `Repeat these words: one two ${STOP_WORD} three.` }] }],
  },
};

/** The cap a turn asks for on the route. */
function capOf(api: ChatApi | null, shape: TurnShape): number {
  return api === "agent-sdk" ? AGENT_SDK_OUTPUT_TOKENS : (shape.params.maxOutputTokens ?? MAX_OUTPUT_TOKENS);
}

/** The request one turn sends on the addressed connection, through the production projection. A forced choice rides
 *  on the array wires only: the chat projection states no choice, and the Agent SDK has no choice field. */
function requestFor(connection: Resolved<"chat">, shape: TurnShape, chatId: ChatId): ChatRequest {
  const input: ChatTurnInput = {
    connection,
    chatId,
    params: { ...shape.params, maxOutputTokens: capOf(connection.api, shape) },
    systemPrompt: { static: shape.system, dynamic: "" },
    history: shape.history,
    responseCache: { enabled: false, refresh: false },
    signal: AbortSignal.timeout(TURN_DEADLINE_MS),
    ...(shape.tools
      ? { tools: { offer: { definitions: [TOOL], turnLimit: 1, execute: () => Promise.resolve({ text: "Sunny, 12 degrees.", isError: false }) } } }
      : {}),
    ...(shape.structured ? { responseFormat: FORMAT } : {}),
  };
  const request = toChatRequest(input);
  return shape.forced && request.api !== "agent-sdk" ? { ...request, toolChoice: { type: "required" } } : request;
}

/** What one case sent and got back: the route's own bodies, and what OpenRouter says it forwarded upstream. */
export interface CaseOutcome {
  readonly connection: Resolved<"chat">;
  readonly results: readonly ChatResult[];
  /** What the turn failed with, before or after a send; null when every send settled. */
  readonly error: unknown;
  readonly bodies: readonly Record<string, unknown>[];
  readonly upstreamBodies: readonly (Record<string, unknown> | undefined)[];
}

/** Runs one case's turn on the root and reads the bodies the route sent for it. */
export async function driveCase(root: ServerTestHarness, connection: Resolved<"chat">, turn: CrossRouteTurn, chatId: ChatId): Promise<CaseOutcome> {
  const shape = TURNS[turn];
  const results: ChatResult[] = [];
  let error: unknown = null;
  try {
    for (let send = 0; send < shape.sends; send += 1) {
      results.push(await root.app.runtime.executor.runChatTurn(requestFor(connection, shape, chatId)));
    }
  } catch (thrown) {
    error = thrown;
  }
  const response = await root.http.request(`/api/_debug/wire/captures?chatId=${chatId}`);
  const { captures } = wireCapturesResponseSchema.parse(await response.json());
  return { connection, results, error, bodies: captures.map((entry) => entry.body), upstreamBodies: captures.map((entry) => entry.upstreamBody) };
}

/** A request body read in one vocabulary, whatever wire wrote it. `undefined` is a field the body does not carry. */
export interface WireView {
  readonly model: unknown;
  readonly cap: number | undefined;
  readonly tools: readonly string[];
  readonly choice: "auto" | "required" | "none" | "named" | undefined;
  readonly nativeFormat: boolean;
  /** `off` names thinking turned off; `on` carries the effort word the body names, if any. */
  readonly reasoning: "on" | "off" | "unset";
  readonly effort: string | undefined;
  /** The off spelling an Anthropic body names (`disabled`, `between_tools`). */
  readonly offSpelling: string | undefined;
  /** System rows the history carries after its first non-system row. */
  readonly midChatSystemRows: number;
  readonly cacheMarkers: number;
  readonly cacheKey: unknown;
  readonly stop: readonly string[] | undefined;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function numberOf(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function wordOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function stringsOf(value: unknown): readonly string[] | undefined {
  if (typeof value === "string") {
    return [value];
  }
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined;
}

/** Every `cache_control` key in the body, at any depth. */
function cacheMarkersIn(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + cacheMarkersIn(item), 0);
  }
  if (typeof value !== "object" || value === null) {
    return 0;
  }
  return Object.entries(value).reduce((sum, [key, item]) => sum + (key === "cache_control" ? 1 : 0) + cacheMarkersIn(item), 0);
}

const SYSTEM_ROLES = new Set(["system", "developer"]);

function systemRowsAfterOpening(rows: readonly unknown[]): number {
  const opening = rows.findIndex((row) => !SYSTEM_ROLES.has(String(record(row)["role"])));
  return opening === -1 ? 0 : rows.slice(opening).filter((row) => SYSTEM_ROLES.has(String(record(row)["role"]))).length;
}

function openAiChoice(value: unknown): WireView["choice"] {
  if (value === "auto" || value === "required" || value === "none") {
    return value;
  }
  return value === undefined ? undefined : "named";
}

type Reasoning = Pick<WireView, "reasoning" | "effort">;
const UNSET: Reasoning = { reasoning: "unset", effort: undefined };

function reasoningAt(effort: unknown, off: boolean): Reasoning {
  return off || effort === OFF_EFFORT ? { reasoning: "off", effort: undefined } : { reasoning: "on", effort: wordOf(effort) };
}

/** Chat Completions: `reasoning_effort`, or OpenRouter's nested `reasoning` block. */
function chatReasoning(body: Record<string, unknown>): Reasoning {
  const flat = body["reasoning_effort"];
  return flat === undefined ? nestedReasoning(body["reasoning"]) : reasoningAt(flat, false);
}

function nestedReasoning(value: unknown): Reasoning {
  if (value === undefined) {
    return UNSET;
  }
  const block = record(value);
  return reasoningAt(block["effort"], block["enabled"] === false);
}

function chatView(body: Record<string, unknown>): WireView {
  return {
    model: body["model"],
    cap: numberOf(body["max_completion_tokens"]) ?? numberOf(body["max_tokens"]),
    tools: list(body["tools"]).map((tool) => String(record(record(tool)["function"])["name"])),
    choice: openAiChoice(body["tool_choice"]),
    nativeFormat: record(body["response_format"])["type"] === "json_schema",
    ...chatReasoning(body),
    offSpelling: undefined,
    midChatSystemRows: systemRowsAfterOpening(list(body["messages"])),
    cacheMarkers: cacheMarkersIn(body),
    cacheKey: body["prompt_cache_key"],
    stop: stringsOf(body["stop"]),
  };
}

function responsesView(body: Record<string, unknown>): WireView {
  return {
    model: body["model"],
    cap: numberOf(body["max_output_tokens"]),
    tools: list(body["tools"]).map((tool) => String(record(tool)["name"])),
    choice: openAiChoice(body["tool_choice"]),
    nativeFormat: record(record(body["text"])["format"])["type"] === "json_schema",
    ...nestedReasoning(body["reasoning"]),
    offSpelling: undefined,
    midChatSystemRows: systemRowsAfterOpening(list(body["input"])),
    cacheMarkers: cacheMarkersIn(body),
    cacheKey: body["prompt_cache_key"],
    stop: stringsOf(body["stop"]),
  };
}

const ANTHROPIC_CHOICE: Readonly<Record<string, WireView["choice"]>> = { auto: "auto", any: "required", none: "none", tool: "named" };
const ANTHROPIC_OFF = new Set(["disabled", "between_tools"]);

function anthropicReasoning(body: Record<string, unknown>): Reasoning {
  const type = record(body["thinking"])["type"];
  if (type === undefined) {
    return UNSET;
  }
  return reasoningAt(record(body["output_config"])["effort"], typeof type === "string" && ANTHROPIC_OFF.has(type));
}

function anthropicView(body: Record<string, unknown>): WireView {
  const choice = wordOf(record(body["tool_choice"])["type"]);
  const thinking = wordOf(record(body["thinking"])["type"]);
  return {
    model: body["model"],
    cap: numberOf(body["max_tokens"]),
    tools: list(body["tools"]).map((tool) => String(record(tool)["name"])),
    choice: choice === undefined ? undefined : ANTHROPIC_CHOICE[choice],
    nativeFormat: record(record(body["output_config"])["format"])["type"] === "json_schema",
    ...anthropicReasoning(body),
    offSpelling: thinking !== undefined && ANTHROPIC_OFF.has(thinking) ? thinking : undefined,
    midChatSystemRows: systemRowsAfterOpening(list(body["messages"])),
    cacheMarkers: cacheMarkersIn(body),
    cacheKey: undefined,
    stop: stringsOf(body["stop_sequences"]),
  };
}

const GOOGLE_CHOICE: Readonly<Record<string, WireView["choice"]>> = { ["AUTO"]: "auto", ["ANY"]: "required", ["NONE"]: "none", ["VALIDATED"]: "auto" };

function googleReasoning(config: Record<string, unknown>): Reasoning {
  const thinking = config["thinkingConfig"];
  if (thinking === undefined) {
    return UNSET;
  }
  const block = record(thinking);
  const level = wordOf(block["thinkingLevel"])?.toLowerCase();
  return reasoningAt(level, block["thinkingBudget"] === 0);
}

function googleView(body: Record<string, unknown>): WireView {
  const config = record(body["generationConfig"]);
  const mode = wordOf(record(record(body["toolConfig"])["functionCallingConfig"])["mode"]);
  return {
    model: body["model"],
    cap: numberOf(config["maxOutputTokens"]),
    tools: list(body["tools"]).flatMap((tool) => list(record(tool)["functionDeclarations"]).map((declaration) => String(record(declaration)["name"]))),
    choice: mode === undefined ? undefined : GOOGLE_CHOICE[mode],
    nativeFormat: config["responseMimeType"] === "application/json",
    ...googleReasoning(config),
    offSpelling: undefined,
    midChatSystemRows: systemRowsAfterOpening(list(body["contents"])),
    cacheMarkers: cacheMarkersIn(body),
    cacheKey: body["cachedContent"],
    stop: stringsOf(config["stopSequences"]),
  };
}

/** The Agent SDK capture is the query input, not an HTTP body: it states the cap, the mounted tools, the format and the
 *  mid-chat system note. Its reasoning is read from the turn's applied effort instead. */
function agentSdkView(body: Record<string, unknown>, result: ChatResult | undefined): WireView {
  const applied = result?.appliedEffort ?? null;
  return {
    model: body["model"],
    cap: numberOf(body["maxTokens"]),
    tools: body["toolsMounted"] === true ? [TOOL_NAME] : [],
    choice: undefined,
    nativeFormat: body["structuredOutput"] === true,
    ...(applied === null ? UNSET : reasoningAt(applied, false)),
    offSpelling: undefined,
    midChatSystemRows: body["hookContext"] === null || body["hookContext"] === undefined ? 0 : 1,
    cacheMarkers: 0,
    cacheKey: undefined,
    stop: undefined,
  };
}

/** The body in the shared vocabulary, read by the api the route speaks. */
export function viewOf(api: ChatApi, body: Record<string, unknown>, result?: ChatResult): WireView {
  switch (api) {
    case "chat-completions":
      return chatView(body);
    case "responses":
      return responsesView(body);
    case "anthropic-messages":
      return anthropicView(body);
    case "google-generative-ai":
      return googleView(body);
    case "agent-sdk":
      return agentSdkView(body, result);
    default:
      throw new Error(`no reader for the ${String(api satisfies never)} api`);
  }
}

/** Whether the route's facts keep thinking on for a turn that asks for it off. */
function thinksWhenAskedOff(generation: GenerationCapability): boolean {
  return generation.reasoning.mode !== "none" && generation.reasoning.mandatory === true;
}

/** The tool choice the route's facts say a forced turn reaches the model with. */
function forcedChoiceOf(connection: Resolved<"chat">, generation: GenerationCapability): WireView["choice"] {
  if (!acceptsRequiredToolChoice(generation)) {
    return "auto";
  }
  const needsOff = connection.features.forcedToolNeedsReasoningOff || generation.tools?.forcedNeedsReasoningOff === true;
  return needsOff && thinksWhenAskedOff(generation) ? "auto" : "required";
}

/** The reasoning state the route's facts say a turn sends, or undefined when the facts leave it to the model. */
function expectedReasoning(generation: GenerationCapability, shape: TurnShape): WireView["reasoning"] | undefined {
  if (shape.tools && generation.tools?.requiresReasoningOff === true) {
    return "off";
  }
  const { effort } = shape.params;
  if (generation.reasoning.mode === "none" || effort === undefined) {
    return undefined;
  }
  if (effort === OFF_EFFORT) {
    return thinksWhenAskedOff(generation) ? "on" : "off";
  }
  return "on";
}

/** The parts of the view a turn's facts decide, as the facts say they must read. */
export type JudgedView = Partial<WireView> & {
  readonly accepted: boolean;
  /** How many requests reached the vendor. */
  readonly sent?: number;
  readonly appliedEffort?: unknown;
  readonly cacheRead?: boolean;
};

/** Whether a turn reasons on this route: a set effort other than off, a mandatory model, or an unset effort on a model
 *  that does not state reasoning off by default. */
function reasons(generation: GenerationCapability, effort: string | undefined): boolean {
  if (generation.reasoning.mode === "none") {
    return false;
  }
  if (effort === undefined) {
    return generation.reasoning.defaultEnabled !== false;
  }
  return effort !== OFF_EFFORT || thinksWhenAskedOff(generation);
}

/** Why the route's facts say the pinned route cannot compose the turn, so it is refused before any send; undefined
 *  when the facts let it compose. */
function refusedBeforeSend(shape: TurnShape, generation: GenerationCapability): string | undefined {
  if (!shape.tools) {
    return undefined;
  }
  if (generation.tools === undefined) {
    return shape.forced ? "the route takes no tools and the turn cannot go without them" : undefined;
  }
  if (generation.tools.requiresReasoningOff === true && reasons(generation, shape.params.effort)) {
    return "the route takes tools only with reasoning off";
  }
  return shape.structured && generation.output.structured?.includes("schema") !== true
    ? "the structured answer would ride a tool beside the turn's own"
    : undefined;
}

function choiceFacts(shape: TurnShape, connection: Resolved<"chat">, generation: GenerationCapability, toolsRide: boolean): object {
  if (connection.api === "agent-sdk" || !toolsRide) {
    return {};
  }
  return { choice: shape.forced ? forcedChoiceOf(connection, generation) : "auto" };
}

function reasoningFacts(route: LiveRoute, shape: TurnShape, generation: GenerationCapability): object {
  const reasoning = expectedReasoning(generation, shape);
  if (reasoning === undefined) {
    return {};
  }
  const setEffort = reasoning === "on" && shape.params.effort === SET_EFFORT && generation.reasoning.effortLevels?.includes(SET_EFFORT) === true;
  const offSpelling =
    reasoning === "off" && route.api === "anthropic-messages"
      ? { offSpelling: reasoningOffModeOf(generation) === "between-tools" ? "between_tools" : "disabled" }
      : {};
  return {
    reasoning,
    ...(setEffort ? { appliedEffort: SET_EFFORT, ...(route.api === "agent-sdk" ? {} : { effort: SET_EFFORT }) } : {}),
    ...offSpelling,
  };
}

function cacheFacts(turn: CrossRouteTurn, connection: Resolved<"chat">, generation: GenerationCapability): object {
  if (turn !== "cache-write-then-read" || connection.api === "agent-sdk") {
    return {};
  }
  const turns = turnsOf(generation);
  const markers = turns.promptCacheFormat === "cache-control" && connection.promptCache.enabled;
  // A marked prefix is written by the first send and read by the second; an implicit cache promises no hit.
  return { cacheMarkers: markers, ...(markers ? { cacheRead: true } : {}), ...(turns.promptCacheKey === true ? { cacheKey: true } : {}) };
}

/** The refusal the route's facts predict for the turn, or undefined when they say it is sent and taken. */
function refusalView(shape: TurnShape, generation: GenerationCapability): JudgedView | undefined {
  return refusedBeforeSend(shape, generation) === undefined ? undefined : { accepted: false, sent: 0 };
}

/** Why the route's facts take the turn out of the executor's hands, so the case does not send it. The executor carries
 *  a mid-chat system row as given; on a route whose facts say the model takes none, the chat assembly folds the row
 *  before a turn reaches the executor, and a router that takes it anyway rewrites it (OpenRouter hoists it into the
 *  top-level system block), so a send here would prove nothing about the route. */
export function factSkip(turn: CrossRouteTurn, connection: Resolved<"chat">): string | undefined {
  return turn === "system-row-mid-chat" && !acceptsMidConversationSystem(generationOf(connection))
    ? "the route's facts take no tail system row (the model accepts it and does not obey it), so the chat assembly folds it before the executor"
    : undefined;
}

/** What the route's resolved facts say the case must read. */
export function expectedView(route: LiveRoute, turn: CrossRouteTurn, connection: Resolved<"chat">): JudgedView {
  const shape = TURNS[turn];
  const generation = generationOf(connection);
  const refused = refusalView(shape, generation);
  if (refused !== undefined) {
    return refused;
  }
  const toolsRide = shape.tools && generation.tools !== undefined;
  const structuredByTool = shape.structured && generation.output.structured?.includes("schema") !== true;
  const budgetAdds = WIRE_ADDS_THINKING_BUDGET[connection.wire] && generation.reasoning.mode === "budget";
  return {
    accepted: true,
    // Google names the model in the URL, not the body.
    model: route.api === "google-generative-ai" ? undefined : connection.model,
    ...(budgetAdds ? {} : { cap: capOf(route.api, shape) }),
    tools: [...(toolsRide ? [TOOL_NAME] : []), ...(structuredByTool ? [FORMAT_NAME] : [])],
    nativeFormat: shape.structured && !structuredByTool,
    ...choiceFacts(shape, connection, generation, toolsRide && !structuredByTool),
    ...reasoningFacts(route, shape, generation),
    midChatSystemRows: turn === "system-row-mid-chat" ? 1 : 0,
    ...(turn === "stop-sequence" && route.api !== "agent-sdk" ? { stop: generation.sampling.stop === true ? [STOP_WORD] : undefined } : {}),
    ...cacheFacts(turn, connection, generation),
  };
}

/** The same parts read off what the case sent and got back. */
export function judgedView(route: LiveRoute, turn: CrossRouteTurn, outcome: CaseOutcome, expected: JudgedView): Readonly<Record<string, unknown>> {
  const { results, bodies } = outcome;
  const shape = TURNS[turn];
  const [first] = bodies;
  const view = viewOf(route.api, first ?? {}, results[0]);
  const accepted =
    outcome.error === null && results.length === shape.sends && bodies.length === shape.sends && results.every((result) => result.finishReason !== null);
  const read: Record<string, unknown> = {
    ...view,
    accepted,
    sent: bodies.length,
    // An unstated choice on a turn with tools is the vendor's default, `auto`.
    choice: view.choice ?? (view.tools.length > 0 ? "auto" : undefined),
    appliedEffort: results[0]?.appliedEffort,
    cacheMarkers: bodies.every((body) => viewOf(route.api, body).cacheMarkers > 0),
    cacheKey: typeof view.cacheKey === "string",
    cacheRead: (results[1]?.usage.cacheReadTokens ?? 0) > 0,
  };
  return Object.fromEntries(Object.keys(expected).map((key) => [key, read[key]]));
}

/** The USD one case spent, or null when a send reported no price. */
export function spendOf(outcome: CaseOutcome): number | null {
  const costs = outcome.results.map((result) => result.usage.costUsd);
  return costs.some((cost) => cost === null) ? null : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
}

/** Every leaf of a JSON value by its dotted path. */
function leaves(value: unknown, path: string, into: Map<string, string>): Map<string, string> {
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      leaves(item, path === "" ? key : `${path}.${key}`, into);
    }
    return into;
  }
  into.set(path, JSON.stringify(value));
  return into;
}

/** One difference between the body OpenRouter forwarded and the body the direct route sent for the same turn. */
export interface BodyDiff {
  readonly path: string;
  readonly upstream: string | null;
  readonly direct: string | null;
}

/** Top-level fields OpenRouter forwards but its echoed upstream body never shows, each proved by its effect on the
 *  vendor's reply (`or-gpt6luna-cache-options` in docs/law/openrouter-api-surface.md). A diff on one says nothing about
 *  forwarding. */
const ECHO_OMITS: ReadonlySet<string> = new Set(["prompt_cache_options"]);

/** The leaves the two bodies disagree on, less the fields the echo is known to omit. */
export function diffBodies(upstream: Record<string, unknown>, direct: Record<string, unknown>): readonly BodyDiff[] {
  const ours = leaves(upstream, "", new Map());
  const theirs = leaves(direct, "", new Map());
  return [...new Set([...ours.keys(), ...theirs.keys()])]
    .toSorted()
    .filter((path) => !(ECHO_OMITS.has(path.split(".")[0] ?? "") && !ours.has(path)))
    .flatMap((path) => (ours.get(path) === theirs.get(path) ? [] : [{ path, upstream: ours.get(path) ?? null, direct: theirs.get(path) ?? null }]));
}
