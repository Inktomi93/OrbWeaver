// The cross-route live suite's model table and driver: each model on every route we offer for it, one small turn per
// case, through the production funnel (a stored connection, `runtime.resolve`, `toChatRequest`, the executor's route
// selection and backend). Each case reads back the body the route sent from the root's wire capture and holds it to
// what the route is stated to send. The expected wire spellings live in the per-wire readers below: they are each
// vendor's documented request vocabulary, never a copy of the planner.
//
// What a turn's thinking and tool choice reach the vendor as is stated per route and turn (`StatedTurns`), never derived
// from the route's facts: deriving it would restate the conflict rows of `packages/inference/src/plan/compose.ts`, and a
// wrong row would agree with itself. A router route's values are read from its vendor's own model list, recorded in
// `cross-route-listings.json` from the keyless public endpoints; a route with no stated turns runs no turn that would
// need one. `cross-route-replay.int.test.ts` runs the replayable routes offline against the same table, the routers'
// lists answered from that recording.
//
// A route is reached by pinning its api on the connection and addressing the resolved connection to the offered route
// with that api and path. The addressed connection drops the row's other offered routes, because the selector otherwise
// sends on the first route that composes: DeepSeek's `/beta` chat route is reachable on purpose only this way.
//
// A finding the request shows is a known failure every run. A finding the vendor's reply decides (`VENDOR_FINDINGS`)
// passes its case as that finding only when the turn fails with the finding's own error.
//
// An OpenRouter chat or Responses connection asks for `debug.echo_upstream_body`, so its capture also holds the body
// OpenRouter sent upstream; the suite diffs it against the body the direct route sent for the same model and turn. The
// Messages route does not ask: OpenRouter's Messages stream carries no echo (docs/law/openrouter-api-surface.md).
//
// Every send carries a deadline, so a turn that never settles fails its case instead of holding the run, and asks for
// no response-cache replay, so the second send of the cache turn reaches the vendor.
import { readFileSync } from "node:fs";
import { WIRE_CAPTURES_ROUTE, wireCapturesResponseSchema } from "@orb/contracts/debug";
import type { ChatApi, GenerationCapability, Wire } from "@orb/contracts/inference";
import {
  acceptsMidConversationSystem,
  declaredCapabilitySchema,
  LITEROUTER_PROVIDER_ID,
  NANOGPT_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  turnsOf,
  WIRE_ADDS_THINKING_BUDGET,
  WIRE_DEFS,
  WIRES,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatResult, ChatToolDefinition, ChatTurnInput, Resolved } from "@orb/inference";
import { ProviderError, toChatRequest } from "@orb/inference";
import type { ChatId } from "@orb/kit/ids";
import { projectJsonSchema, projectToolInput } from "@orb/kit/json-schema";
import type { expect } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { carriesHistory } from "@orb/testkit/node/helpers";
import type { ProviderKeyName } from "@orb/tooling/floor/process/operator-keys";
import { z } from "zod";
import { conformanceRoot, hostedScript } from "../conformance/runtime.fixtures.ts";
import { eventResponse } from "../conformance/transport.fixtures.ts";
import { keyFromNames, keyNamesOf, resolveHost } from "./live-key.fixtures.ts";

// Whether a case asks the route to reason.
const REASONING_SWITCHES = ["on", "off"] as const;
type ReasoningSwitch = (typeof REASONING_SWITCHES)[number];

/** Every turn a route runs, in the order the item lists them. */
const CROSS_ROUTE_TURNS = [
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

const MAX_OUTPUT_TOKENS = 32;
/** A forced call or a structured answer the cap cuts is a `max_output` refusal, so the turns that end in one get room
 *  for a short call. */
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
  inputSchema: projectToolInput(z.object({ city: z.string() })),
  inputShape: { city: z.string() },
};

const FORMAT = { name: FORMAT_NAME, description: "The city the question names.", schema: projectJsonSchema(z.object({ city: z.string() })) };

const ECHO_EXTRAS = { debug: { ["echo_upstream_body"]: true } };

/** The turns whose thinking or tool choice a route's body decides. */
const STATED_TURN_NAMES = [
  "tools-auto",
  "tools-forced",
  "structured",
  "thinking-effort",
  "thinking-off",
  "tools-with-thinking",
  "structured-with-tools",
] as const satisfies readonly CrossRouteTurn[];
type StatedTurnName = (typeof STATED_TURN_NAMES)[number];

/** What one turn reaches the vendor as on a route: refused before any send, or sent with the choice its tools ride
 *  under (no choice where the tools do not ride), its thinking state, the set effort as the effort word, and the
 *  Anthropic off spelling. A key left out is not judged. */
type StatedTurn =
  | { readonly refused: true }
  | {
      readonly choice?: "auto" | "required";
      readonly reasoning?: ReasoningSwitch;
      readonly effort?: typeof SET_EFFORT;
      readonly offSpelling?: "disabled" | "between_tools";
    };

/** A route's stated turns. A turn left out is one the route's model never runs (a top-tier model runs only the fact
 *  turns), and running it throws. */
type StatedTurns = { readonly [T in StatedTurnName]?: StatedTurn };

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
  /** The label of the direct route the same turn is compared with, on a router route. */
  readonly direct?: string;
  /** What the route sends on each turn that decides thinking or tool choice; absent on a route none is stated for. */
  readonly stated?: StatedTurns;
}

const EFFORT_TURN = { reasoning: "on", effort: SET_EFFORT } as const;
const TOOLS_WITH_THINKING = { choice: "auto", ...EFFORT_TURN } as const;

// The stated turns, one set per behaviour. Each is the vendor's documented behaviour for the models that share it, as
// the model matrices under docs/law record it.

/** Claude with adaptive thinking that a turn can turn off with `disabled`, and a forced tool choice that holds while
 *  thinking is off (Haiku 5.5, Sonnet 4.6, Opus 4.8; docs/law/model-matrix-anthropic.md, Thinking). */
const CLAUDE_DISABLES: StatedTurns = {
  "tools-auto": { choice: "auto" },
  "tools-forced": { choice: "required", reasoning: "off", offSpelling: "disabled" },
  structured: { reasoning: "off", offSpelling: "disabled" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "off", offSpelling: "disabled" },
  "tools-with-thinking": TOOLS_WITH_THINKING,
  "structured-with-tools": { choice: "auto", reasoning: "off", offSpelling: "disabled" },
};

/** Sonnet 5.5: off is `between_tools`, and a forced tool choice is a 400, so it rides as `auto`. */
const CLAUDE_BETWEEN_TOOLS: StatedTurns = {
  "tools-auto": { choice: "auto" },
  "tools-forced": { choice: "auto", reasoning: "off", offSpelling: "between_tools" },
  structured: { reasoning: "off", offSpelling: "between_tools" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "off", offSpelling: "between_tools" },
  "tools-with-thinking": TOOLS_WITH_THINKING,
  "structured-with-tools": { choice: "auto", reasoning: "off", offSpelling: "between_tools" },
};

/** Opus 5.5 and Fable 5.2: thinking cannot be turned off, and a forced tool choice is a 400, so it rides as `auto`. */
const CLAUDE_MANDATORY: StatedTurns = {
  "tools-forced": { choice: "auto", reasoning: "on" },
  structured: { reasoning: "on" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "on" },
  "tools-with-thinking": TOOLS_WITH_THINKING,
};

/** A model that cannot turn thinking off and holds a forced choice while it thinks: the astra models and GPT-6.1 and
 *  6.2 sol on Responses, and every Gemini model here on both Google routes. */
const MANDATORY_FORCE_HOLDS: StatedTurns = {
  "tools-auto": { choice: "auto" },
  "tools-forced": { choice: "required", reasoning: "on" },
  structured: { reasoning: "on" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "on" },
  "tools-with-thinking": TOOLS_WITH_THINKING,
  "structured-with-tools": { choice: "auto", reasoning: "on" },
};

/** OpenAI Chat for a model that takes no tools there and cannot turn thinking off (the astra models, GPT-6.1 and 6.2
 *  sol; docs/law/model-matrix-openai.md, Tools): offered tools are withdrawn, a forced choice is refused. */
const OPENAI_CHAT_NO_TOOLS: StatedTurns = {
  "tools-auto": {},
  "tools-forced": { refused: true },
  structured: { reasoning: "on" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "on" },
  "tools-with-thinking": { reasoning: "on", effort: SET_EFFORT },
  "structured-with-tools": { reasoning: "on" },
};

/** OpenAI Chat for a model that takes tools only at effort `none` (GPT-6 sol and luna, 6.1 terra and the 5.6 models):
 *  a turn that thinks, or leaves the effort to the model's default, cannot offer tools. */
const OPENAI_CHAT_TOOLS_WHEN_OFF: StatedTurns = {
  "tools-auto": { refused: true },
  "tools-forced": { choice: "required", reasoning: "off" },
  structured: { reasoning: "off" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "off" },
  "tools-with-thinking": { refused: true },
  "structured-with-tools": { choice: "auto", reasoning: "off" },
};

/** A model whose thinking turns off and whose forced choice holds, on an OpenAI-shaped route: GPT-6 sol and luna, 6.1
 *  terra and the 5.6 models on Responses, and DeepSeek on its chat, beta and Responses routes. */
const OFF_AND_FORCE: StatedTurns = {
  "tools-auto": { choice: "auto" },
  "tools-forced": { choice: "required", reasoning: "off" },
  structured: { reasoning: "off" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "off" },
  "tools-with-thinking": TOOLS_WITH_THINKING,
  "structured-with-tools": { choice: "auto", reasoning: "off" },
};

/** DeepSeek on its Anthropic-compatible route: off is `disabled`, and a structured answer beside tools is refused,
 *  because the route has no native format and the answer would ride a tool beside the turn's own. */
const DEEPSEEK_MESSAGES: StatedTurns = {
  "tools-auto": { choice: "auto" },
  "tools-forced": { choice: "required", reasoning: "off", offSpelling: "disabled" },
  structured: { reasoning: "off", offSpelling: "disabled" },
  "thinking-effort": EFFORT_TURN,
  "thinking-off": { reasoning: "off", offSpelling: "disabled" },
  "tools-with-thinking": TOOLS_WITH_THINKING,
  "structured-with-tools": { refused: true },
};

/** Kimi K3.1 Pro on OpenRouter's chat route. OpenRouter's list states thinking can be turned off (`none` among its
 *  `supported_efforts`, `mandatory: false`), so the off turns send it off. Its upstream list states `required` refused by
 *  three of the model's 34 upstreams (`supports_tool_choice.required: false`), so a turn that is not pinned to one rides a
 *  forced choice as `auto` (docs/law/model-matrix-open-families.md, Tools; recorded in `cross-route-listings.json`). */
const KIMI_OPENROUTER: StatedTurns = {
  ...OFF_AND_FORCE,
  "tools-forced": { choice: "auto", reasoning: "off" },
};

const GPT_NO_CHAT_TOOLS = { chat: OPENAI_CHAT_NO_TOOLS, responses: MANDATORY_FORCE_HOLDS } as const;
const GPT_CHAT_TOOLS_WHEN_OFF = { chat: OPENAI_CHAT_TOOLS_WHEN_OFF, responses: OFF_AND_FORCE } as const;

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

const ANTHROPIC_KEYS = keyNamesOf("anthropic", true);
const OPENROUTER_KEYS = keyNamesOf(OPENROUTER_PROVIDER_ID, true);
const OPENAI_KEYS = keyNamesOf(OPENAI_PROVIDER_ID, true);
const GOOGLE_KEYS = keyNamesOf("google", true);
const DEEPSEEK_KEYS = keyNamesOf("deepseek", true);
const NANOGPT_KEYS = keyNamesOf(NANOGPT_PROVIDER_ID, true);
const LITEROUTER_KEYS = keyNamesOf(LITEROUTER_PROVIDER_ID, true);
/** The built-in Google row's OpenAI-compatible route. */
const GEMINI_COMPAT_PATH = "/v1beta/openai";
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

function claude(
  direct: string,
  routed: string,
  { tier, stated, agentSdk = false }: { readonly tier: LiveModel["tier"]; readonly stated: StatedTurns; readonly agentSdk?: boolean },
): LiveModel {
  return {
    name: direct,
    tier,
    routes: [
      { label: DIRECT_LABEL, providerId: "anthropic", model: direct, api: "anthropic-messages", path: null, keyNames: ANTHROPIC_KEYS, stated },
      ...openRouterRoutes(routed, () => DIRECT_LABEL),
      ...(agentSdk ? [{ label: "Agent SDK", providerId: "claude-api", model: direct, api: "agent-sdk" as const, path: null, keyNames: ANTHROPIC_KEYS }] : []),
    ],
  };
}

function gpt(id: string, tier: LiveModel["tier"], stated: { readonly chat: StatedTurns; readonly responses: StatedTurns }): LiveModel {
  const direct = { providerId: OPENAI_PROVIDER_ID, model: id, path: null, keyNames: OPENAI_KEYS };
  return {
    name: id,
    tier,
    routes: [
      { ...direct, label: DIRECT_LABEL, api: "chat-completions", stated: stated.chat },
      { ...direct, label: DIRECT_RESPONSES_LABEL, api: "responses", stated: stated.responses },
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
      { label: "native", providerId: "google", model: id, api: "google-generative-ai", path: null, keyNames: GOOGLE_KEYS, stated: MANDATORY_FORCE_HOLDS },
      {
        label: "compat",
        providerId: "google",
        model: id,
        api: "chat-completions",
        path: GEMINI_COMPAT_PATH,
        keyNames: GOOGLE_KEYS,
        stated: MANDATORY_FORCE_HOLDS,
      },
    ],
    ...(skip === undefined ? {} : { skip }),
  };
}

const DEEPSEEK_MODEL = "deepseek-flash";
const KIMI_ROUTED = "moonshotai/kimi-k3.1-pro";

/** The models, newest first in each family. */
export const LIVE_MODELS: readonly LiveModel[] = [
  claude("claude-sonnet-5-5", "anthropic/claude-sonnet-5.5", { tier: "full", stated: CLAUDE_BETWEEN_TOOLS, agentSdk: true }),
  claude("claude-opus-5-5", "anthropic/claude-opus-5.5", { tier: "facts", stated: CLAUDE_MANDATORY }),
  claude("claude-haiku-5-5", "anthropic/claude-haiku-5.5", { tier: "full", stated: CLAUDE_DISABLES }),
  claude("claude-fable-5-2", "anthropic/claude-fable-5.2", { tier: "facts", stated: CLAUDE_MANDATORY }),
  claude("claude-opus-4-8", "anthropic/claude-opus-4.8", { tier: "facts", stated: CLAUDE_DISABLES }),
  claude("claude-sonnet-4-6", "anthropic/claude-sonnet-4.6", { tier: "full", stated: CLAUDE_DISABLES }),
  gpt("gpt-6.2-astra", "facts", GPT_NO_CHAT_TOOLS),
  gpt("gpt-6.2-sol", "full", GPT_NO_CHAT_TOOLS),
  gpt("gpt-6.1-sol", "full", GPT_NO_CHAT_TOOLS),
  gpt("gpt-6.1-terra", "full", GPT_CHAT_TOOLS_WHEN_OFF),
  gpt("gpt-6-astra", "facts", GPT_NO_CHAT_TOOLS),
  gpt("gpt-6-sol", "full", GPT_CHAT_TOOLS_WHEN_OFF),
  gpt("gpt-6-luna", "full", GPT_CHAT_TOOLS_WHEN_OFF),
  gpt("gpt-5.6-sol", "facts", GPT_CHAT_TOOLS_WHEN_OFF),
  gpt("gpt-5.6-terra", "full", GPT_CHAT_TOOLS_WHEN_OFF),
  gpt("gpt-5.6-luna", "full", GPT_CHAT_TOOLS_WHEN_OFF),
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
      { label: "chat", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "chat-completions", path: null, keyNames: DEEPSEEK_KEYS, stated: OFF_AND_FORCE },
      { label: "beta", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "chat-completions", path: "/beta", keyNames: DEEPSEEK_KEYS, stated: OFF_AND_FORCE },
      { label: "Responses", providerId: "deepseek", model: DEEPSEEK_MODEL, api: "responses", path: null, keyNames: DEEPSEEK_KEYS, stated: OFF_AND_FORCE },
      {
        label: "Anthropic",
        providerId: "deepseek",
        model: DEEPSEEK_MODEL,
        api: "anthropic-messages",
        path: "/anthropic",
        keyNames: DEEPSEEK_KEYS,
        stated: DEEPSEEK_MESSAGES,
      },
    ],
  },
  {
    name: "kimi-k3.1-pro",
    tier: "full",
    routes: [
      {
        label: "OpenRouter chat",
        providerId: OPENROUTER_PROVIDER_ID,
        model: KIMI_ROUTED,
        api: "chat-completions",
        path: null,
        keyNames: OPENROUTER_KEYS,
        stated: KIMI_OPENROUTER,
      },
      // NanoGPT's list states `reasoning_efforts` of low, high and max with no `none`: thinking is always on, and every
      // tool-choice form is accepted (its list states none, docs/law/model-matrix-open-families-2.md, Thinking).
      {
        label: "NanoGPT",
        providerId: NANOGPT_PROVIDER_ID,
        model: KIMI_ROUTED,
        api: "chat-completions",
        path: null,
        keyNames: NANOGPT_KEYS,
        stated: MANDATORY_FORCE_HOLDS,
      },
      // A context-variant id: a plain one answers LiteRouter's chat-memory notice (docs/law/literouter-api-surface.md).
      {
        label: "LiteRouter",
        providerId: LITEROUTER_PROVIDER_ID,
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

const KNOWN_FINDINGS: readonly KnownFinding[] = [];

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

const VENDOR_FINDINGS: readonly VendorFinding[] = [];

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
  if (route.stated === undefined && isStatedTurn(turn)) {
    return "no thinking or tool-choice outcome is stated for this route: its facts are the router's or the runtime's own";
  }
  return undefined;
}

function isStatedTurn(turn: CrossRouteTurn): turn is StatedTurnName {
  return STATED_TURN_NAMES.some((name) => name === turn);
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
  return keyFromNames(route.keyNames);
}

/** A failed turn's error as text: its class and message, or none when the turn settled. */
export function errorText(error: unknown): string {
  if (error === null) {
    return "";
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : JSON.stringify(error);
}

/** The composed root with the wire-capture ring on, dialing the real network unless a case scripts `providerFetch`. */
export function crossRouteRoot(options: ServerHarnessOptions = {}): Promise<ServerTestHarness> {
  return conformanceRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost }, ...options });
}

/** The providers whose facts for a route are the router's own model listing. */
const LISTING_FACT_PROVIDERS: ReadonlySet<string> = new Set([OPENROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, LITEROUTER_PROVIDER_ID]);

/** The recorded vendor listing rows the replay serves, held as the vendor sent them. */
const recordedListingsSchema = z.object({
  openrouter: z.object({ row: z.looseObject({ id: z.string() }), endpoints: z.array(z.unknown()) }),
  nanogpt: z.object({ row: z.looseObject({}) }),
});
const recordedListings = recordedListingsSchema.parse(JSON.parse(readFileSync(new URL("./cross-route-listings.json", import.meta.url), "utf8")));

/** The routers whose model list the replay answers: the recorded rows of `cross-route-listings.json`, read keyless from
 *  each vendor's public models endpoint. LiteRouter's list answers 401 without a key, so none is recorded. */
const RECORDED_LISTING_HOSTS: Readonly<Record<string, (path: string) => unknown>> = {
  "openrouter.ai": (path) => {
    const { row, endpoints } = recordedListings.openrouter;
    if (path === "/api/v1/models") {
      return { data: [row] };
    }
    return path === `/api/v1/models/${row.id}/endpoints` ? { data: { endpoints } } : undefined;
  },
  "api.nano-gpt.com": (path) => (path === "/api/v1/models" ? { object: "list", data: [recordedListings.nanogpt.row] } : undefined),
};

/** Why the offline replay does not run a route, or undefined when it does. A router's route runs once its facts are the
 *  recorded list's and its per-turn values are stated. */
export function unreplayedReason(route: LiveRoute): string | undefined {
  if (route.api === "agent-sdk") {
    return "the Agent SDK capture is the runtime's query input, which needs the runtime";
  }
  if (!LISTING_FACT_PROVIDERS.has(route.providerId)) {
    return undefined;
  }
  if (route.providerId === LITEROUTER_PROVIDER_ID) {
    return "LiteRouter's model list answers 401 without a key, so no list is recorded for the route's facts";
  }
  return route.stated === undefined ? "the route's facts are the router's own listing, and no list row of this model is recorded" : undefined;
}

const REPLAY_SCRIPT = { deltas: ["Sunny."], tokensIn: 12, tokensOut: 2 } as const;

/** The scripted vendor of the offline replay: one short text reply to every turn, in the protocol the request's path
 *  names. A read answers the recorded list of a router that has one and 404 otherwise, so a model listing states nothing. */
function replayResponse(request: Request): Response {
  const { host, pathname: path } = new URL(request.url);
  if (request.method === "GET") {
    const recorded = RECORDED_LISTING_HOSTS[host]?.(path);
    return recorded === undefined ? Response.json({ error: { message: "the replay scripts no read" } }, { status: 404 }) : Response.json(recorded);
  }
  if (path.endsWith("/responses")) {
    return eventResponse(hostedScript({ wire: "openai-compat", api: "responses" }, { ...REPLAY_SCRIPT, stop: "stop" }));
  }
  if (path.endsWith("/messages")) {
    return eventResponse(hostedScript({ wire: "anthropic-messages", api: "anthropic-messages" }, { ...REPLAY_SCRIPT, stop: "end_turn" }));
  }
  if (path.includes(":streamGenerateContent")) {
    return eventResponse(hostedScript({ wire: "google-generative-ai", api: "google-generative-ai" }, { ...REPLAY_SCRIPT, stop: "stop" }));
  }
  return eventResponse(hostedScript({ wire: "openai-compat", api: "chat-completions" }, { ...REPLAY_SCRIPT, stop: "stop" }));
}

/** The composed root with the wire-capture ring on and the vendor scripted, for the offline replay. */
export function replayRoot(): Promise<ServerTestHarness> {
  return conformanceRoot({ providerFetch: (input, init) => Promise.resolve(replayResponse(new Request(input, init))) });
}

/** The parts of a judged view the sent body decides: what the vendor answers (acceptance, the applied effort its reply
 *  reports, a cache hit) is left to the live run. */
export function sentFacts(view: JudgedView): Omit<JudgedView, "accepted" | "appliedEffort" | "cacheRead"> {
  const { accepted: _accepted, appliedEffort: _appliedEffort, cacheRead: _cacheRead, ...sent } = view;
  return sent;
}

/** The wire an api speaks. */
function wireOf(api: ChatApi): Wire {
  const wire = WIRES.find((candidate) => WIRE_DEFS[candidate].apis.includes(api));
  if (wire === undefined) {
    throw new Error(`no wire speaks the ${api} api`);
  }
  return wire;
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

/** The connection's stored declaration: the model's kind, and on an OpenRouter chat or Responses route the echo ask. */
function declaredFor(route: LiveRoute): ReturnType<typeof declaredCapabilitySchema.parse> {
  const echoes = route.providerId === OPENROUTER_PROVIDER_ID && route.api !== "anthropic-messages";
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
    baseUrl: null,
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
function generationOf(connection: Resolved<"chat">): GenerationCapability {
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
  return shape.forced && carriesHistory(request) ? { ...request, toolChoice: { type: "required" } } : request;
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

/** How long a case waits for the capture of a send whose turn threw while its reply was still streaming. */
const CAPTURE_WAIT_MS = 30_000;

/** A refusal the turn met before any send: the selector's or the planner's, so no capture follows it. */
function isPreSendRefusal(error: unknown): boolean {
  return error instanceof ProviderError && error.kind === "uncomposable";
}

/** The running case's own `expect`: a concurrent case's poll needs its context. */
type CaseExpect = Pick<typeof expect, "poll">;

/** Runs one case's turn on the root and reads the bodies the route sent for it. */
export async function driveCase(
  root: ServerTestHarness,
  connection: Resolved<"chat">,
  turn: CrossRouteTurn,
  { chatId, caseExpect }: { readonly chatId: ChatId; readonly caseExpect: CaseExpect },
): Promise<CaseOutcome> {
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
  // A send's capture lands when the tap's own branch finishes reading, which on a turn that threw mid-stream is after
  // the rejection: the rest of the reply is still arriving. So the read waits for one capture per send made.
  const sends = results.length + (error === null || isPreSendRefusal(error) ? 0 : 1);
  const read = async (): Promise<z.infer<typeof wireCapturesResponseSchema>["captures"]> => {
    const response = await root.http.request(`${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
    return wireCapturesResponseSchema.parse(await response.json()).captures;
  };
  await caseExpect.poll(async () => (await read()).length, { timeout: CAPTURE_WAIT_MS }).toBeGreaterThanOrEqual(sends);
  const captures = await read();
  return { connection, results, error, bodies: captures.map((entry) => entry.body), upstreamBodies: captures.map((entry) => entry.upstreamBody) };
}

/** A request body read in one vocabulary, whatever wire wrote it. `undefined` is a field the body does not carry. */
interface WireView {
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

/** Every key in the body, at any depth, that the route spells a cache marker with: `cache_control` on chat and
 *  Messages, `prompt_cache_breakpoint` on a Responses `input_text` (docs/law/openrouter-api-surface.md, Responses route). */
function cacheMarkersIn(value: unknown, markerKey = "cache_control"): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + cacheMarkersIn(item, markerKey), 0);
  }
  if (typeof value !== "object" || value === null) {
    return 0;
  }
  return Object.entries(value).reduce((sum, [key, item]) => sum + (key === markerKey ? 1 : 0) + cacheMarkersIn(item, markerKey), 0);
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
    cacheMarkers: cacheMarkersIn(body, "prompt_cache_breakpoint"),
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
function viewOf(api: ChatApi, body: Record<string, unknown>, result?: ChatResult): WireView {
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

/** The parts of the view a case judges, as the route's statements and facts say they must read. */
export type JudgedView = Partial<WireView> & {
  readonly accepted: boolean;
  /** How many requests reached the vendor. */
  readonly sent?: number;
  readonly appliedEffort?: unknown;
  readonly cacheRead?: boolean;
};

/** What the route is stated to send on this turn; undefined for a turn that decides no thinking or tool choice. */
function statedTurnOf(route: LiveRoute, turn: CrossRouteTurn): StatedTurn | undefined {
  if (!isStatedTurn(turn)) {
    return undefined;
  }
  const stated = route.stated?.[turn];
  if (stated === undefined) {
    throw new Error(`the ${route.label} route of ${route.model} states nothing for the ${turn} turn, which it runs`);
  }
  return stated;
}

/** The stated turn as the parts of the view it judges: a set effort is the effort word and the turn's applied effort. */
function statedFacts(stated: Exclude<StatedTurn, { readonly refused: true }>): Partial<JudgedView> {
  const { effort, ...rest } = stated;
  return { ...rest, ...(effort === undefined ? {} : { effort, appliedEffort: effort }) };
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

/** Why the route's facts take the turn out of the executor's hands, so the case does not send it. The executor carries
 *  a mid-chat system row as given; on a route whose facts say the model takes none, the chat assembly folds the row
 *  before a turn reaches the executor, and a router that takes it anyway rewrites it (OpenRouter hoists it into the
 *  top-level system block), so a send here would prove nothing about the route. */
export function factSkip(turn: CrossRouteTurn, connection: Resolved<"chat">): string | undefined {
  return turn === "system-row-mid-chat" && !acceptsMidConversationSystem(generationOf(connection))
    ? "the route's facts take no tail system row (the model accepts it and does not obey it), so the chat assembly folds it before the executor"
    : undefined;
}

/** What the case must read: the route's stated thinking and tool choice for the turn, and the parts one resolved fact
 *  decides (the cap, the format carrier, the stop words, the cache markers). */
export function expectedView(route: LiveRoute, turn: CrossRouteTurn, connection: Resolved<"chat">): JudgedView {
  const shape = TURNS[turn];
  const generation = generationOf(connection);
  const stated = statedTurnOf(route, turn);
  if (stated !== undefined && "refused" in stated) {
    return { accepted: false, sent: 0 };
  }
  // The caller's tools ride exactly where a choice is stated for them.
  const toolsRide = stated?.choice !== undefined;
  const structuredByTool = shape.structured && generation.output.structured?.includes("schema") !== true;
  const budgetAdds = WIRE_ADDS_THINKING_BUDGET[connection.wire] && generation.reasoning.mode === "budget";
  return {
    accepted: true,
    // Google names the model in the URL, not the body.
    model: route.api === "google-generative-ai" ? undefined : connection.model,
    ...(budgetAdds ? {} : { cap: capOf(route.api, shape) }),
    tools: [...(toolsRide ? [TOOL_NAME] : []), ...(structuredByTool ? [FORMAT_NAME] : [])],
    nativeFormat: shape.structured && !structuredByTool,
    ...(stated === undefined ? {} : statedFacts(stated)),
    midChatSystemRows: turn === "system-row-mid-chat" ? 1 : 0,
    ...(turn === "stop-sequence" && route.api !== "agent-sdk" ? { stop: generation.sampling.stop === true ? [STOP_WORD] : undefined } : {}),
    ...cacheFacts(turn, connection, generation),
  };
}

/** The same parts read off what the case sent and got back. */
export function judgedView(route: LiveRoute, turn: CrossRouteTurn, outcome: CaseOutcome, expected: Partial<JudgedView>): Readonly<Record<string, unknown>> {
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
