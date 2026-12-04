// backends/wire/chat-request-witness — what each chat route does with each thing a chat request states.
// Every field a request arm can state has a verdict per route: carried on the route's own channel, or dropped with the
// primary source that shows the route has no channel for it. The table is total over the arm's fields and over the
// wires, so a new request field or a new wire fails `tsc` here until its row says what happens to it. A dropped field
// the request states is reported by name through `requestFieldWarnings`, which every chat runner calls with its row; a
// field with a drop code of its own (`OWN_DROP_CODES`) is reported by its runner under that code instead.
//
// The keys that are not statements to the model (the sinks, the abort, the correlation keys, the reply-reading hints)
// are `CHAT_REQUEST_PLUMBING`, each with what it is instead.

import type { ChatApi, ResolvedWarning, WarningCode, Wire } from "@orb/contracts/inference";
import { CHAT_APIS, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatRequest } from "#contract";

type KeysOfUnion<T> = T extends unknown ? keyof T : never;
/** Every key any arm of the request names. */
type ChatRequestKey = KeysOfUnion<ChatRequest>;

/** The keys a request carries that are not statements to the model, each with what it is instead. */
const CHAT_REQUEST_PLUMBING = {
  api: "the arm's discriminant: the protocol the route speaks",
  connection: "the resolved route the turn runs on",
  signal: "the caller's abort",
  onEvent: "the caller's event sink",
  onDelta: "the caller's delta sink",
  onObservedResult: "the caller's completion callback",
  chatId: "the wire-capture correlation key and the agent-sdk session lineage",
  buddyStep: "the wire-capture correlation key of a buddy build step",
  posture: "selects how `params` resolve; the knob resolver witnesses what that puts on the wire",
  reasoningTags:
    "how the reply's inline reasoning splits: the openai-compat stream splitter reads it, and every other route leaves the split to the engine's post-hoc pass",
  terminalToolsAttached: "a marker derived from `tools`, read by the template-thinking rule",
  toolRoundGate: "the caller's between-rounds callback, asked by the runtime that owns the tool loop",
} as const satisfies Partial<Record<ChatRequestKey, string>>;
type ChatPlumbing = keyof typeof CHAT_REQUEST_PLUMBING;

/** Every field a chat request states to the model, on any arm. */
export const CHAT_REQUEST_FIELDS = [
  "params",
  "systemPrompt",
  "responseCache",
  "attachmentQuality",
  "history",
  "tools",
  "toolChoice",
  "responseFormat",
  "cacheBreakpointDepth",
  "prefillReasoning",
  "speakerNames",
  "prompt",
  "promptImages",
  "tailSystem",
  "seed",
  "toolServer",
  "toolTurnLimit",
  "terminalTools",
] as const satisfies readonly Exclude<ChatRequestKey, ChatPlumbing>[];
export type ChatRequestField = (typeof CHAT_REQUEST_FIELDS)[number];

/** A key the request carries that neither list names: `never` while both are complete. Every route row requires it as
 *  a key, so `tsc` fails at each row until the key is listed and witnessed. */
type Unlisted = Exclude<ChatRequestKey, ChatRequestField | ChatPlumbing>;

type ArmOf<A extends ChatApi> = ChatRequest & { readonly api: A };
type StatedOf<A extends ChatApi> = Extract<keyof ArmOf<A>, ChatRequestField>;

const DROPPED_PREFIX = "dropped: ";
type Witness = "carried" | `${typeof DROPPED_PREFIX}${string}`;
type RouteWitness<A extends ChatApi> = Readonly<Record<StatedOf<A>, Witness>> & Readonly<Record<Unlisted, Witness>>;
type WireRoutes = { readonly [A in ChatApi]?: RouteWitness<A> };

export const CHAT_REQUEST_WITNESS = {
  "openai-compat": {
    // `detail` rides each `image_url` part where the model honours it; the names ride an antislop proxy's
    // `slop_allow`; the depth places `cache_control` markers on a row with explicit prompt caching; the authored
    // reasoning rides the `prefix-flag` continue row.
    "chat-completions": {
      params: "carried",
      systemPrompt: "carried",
      responseCache: "carried",
      attachmentQuality: "carried",
      history: "carried",
      tools: "carried",
      toolChoice: "carried",
      responseFormat: "carried",
      cacheBreakpointDepth: "carried",
      prefillReasoning: "carried",
      speakerNames: "carried",
    },
    // `detail` rides each `input_image` part through the SDK's part option `openai.imageDetail`; a history breakpoint
    // rides the marked row's last block as `prompt_cache_breakpoint` through the part option `openai.promptCacheBreakpoint`;
    // a response replay rides OpenRouter's `X-OpenRouter-Cache` header on an OpenRouter-dialect row, which covers
    // `/responses` (https://openrouter.ai/docs/guides/features/response-caching).
    responses: {
      params: "carried",
      systemPrompt: "carried",
      responseCache: "carried",
      attachmentQuality: "carried",
      history: "carried",
      tools: "carried",
      toolChoice: "carried",
      responseFormat: "carried",
      cacheBreakpointDepth: "carried",
      prefillReasoning:
        "dropped: a Responses input models no continuation of a trailing assistant item (https://developers.openai.com/api/reference/resources/responses)",
      speakerNames:
        "dropped: the Responses body carries `temperature` and `top_p` and no slop list for the names to be exempted from (`@ai-sdk/openai@4.0.99` responses `prepareRequest`)",
    },
  },
  "anthropic-messages": {
    "anthropic-messages": {
      params: "carried",
      systemPrompt: "carried",
      responseCache:
        "dropped: a complete-response replay is OpenRouter's `X-OpenRouter-Cache` header (https://openrouter.ai/docs/guides/features/response-caching), and the Messages API states none (https://platform.claude.com/docs/en/api/messages)",
      attachmentQuality:
        "dropped: an image block holds only `source`, `cache_control` and `transformations.oversized_image`, no detail level (https://platform.claude.com/docs/en/api/messages, ImageBlockParam)",
      history: "carried",
      tools: "carried",
      toolChoice: "carried",
      responseFormat: "carried",
      cacheBreakpointDepth: "carried",
      prefillReasoning:
        "dropped: a thinking block replays only with the signature the API returned, which verifies Claude wrote it (https://platform.claude.com/docs/en/api/messages, ThinkingBlockParam.signature)",
      speakerNames: "dropped: the Messages body has no word list for the names to be exempted from (https://platform.claude.com/docs/en/api/messages)",
    },
  },
  "google-generative-ai": {
    // `detail` rides `generationConfig.mediaResolution` on a turn that carries an image.
    "google-generative-ai": {
      params: "carried",
      systemPrompt: "carried",
      responseCache:
        "dropped: a complete-response replay is OpenRouter's `X-OpenRouter-Cache` header (https://openrouter.ai/docs/guides/features/response-caching), and `generateContent` states none (https://ai.google.dev/api/generate-content)",
      attachmentQuality: "carried",
      history: "carried",
      tools: "carried",
      toolChoice: "carried",
      responseFormat: "carried",
      cacheBreakpointDepth:
        "dropped: Gemini caches a matching prefix implicitly and takes no breakpoint; an explicit cache is a `cachedContents` resource the row names, not a position in the request (https://ai.google.dev/gemini-api/docs/caching)",
      prefillReasoning:
        "dropped: a request states no continuation of a trailing model turn, and a thought part is the model's own (https://ai.google.dev/api/generate-content, Part.thought)",
      speakerNames: "dropped: `GenerationConfig` has no word list for the names to be exempted from (https://ai.google.dev/api/generate-content)",
    },
  },
  "agent-sdk": {
    // The runtime builds the Messages body itself; the capture is its query input (`runner.ts`).
    "agent-sdk": {
      params: "carried",
      systemPrompt: "carried",
      responseCache: "dropped: the runtime's query options name no response cache (`@anthropic-ai/claude-agent-sdk@0.3.306` sdk.d.ts `Options`)",
      attachmentQuality:
        "dropped: the runtime sends the Messages image block, which has no detail level (https://platform.claude.com/docs/en/api/messages, ImageBlockParam)",
      cacheBreakpointDepth:
        "dropped: the runtime places its own prompt-cache markers, and its query options name no history breakpoint (`@anthropic-ai/claude-agent-sdk@0.3.306` sdk.d.ts `Options`)",
      prefillReasoning:
        "dropped: the runtime owns the prompt, and its query input has no continuation row (`@anthropic-ai/claude-agent-sdk@0.3.306` sdk.d.ts `query`)",
      speakerNames:
        "dropped: the runtime's query options carry no sampler field, so no slop list rides for the names to be exempted from (`@anthropic-ai/claude-agent-sdk@0.3.306` sdk.d.ts `Options`)",
      responseFormat: "carried",
      prompt: "carried",
      promptImages: "carried",
      tailSystem: "carried",
      seed: "carried",
      toolServer: "carried",
      toolTurnLimit: "carried",
      terminalTools: "carried",
    },
  },
  "local-light": {},
} as const satisfies Record<Wire, WireRoutes>;

/** The drops a runner reports under a code of its own, and the routes whose runner does: the authored reasoning's drop
 *  is shown in the room, and a response cache is refused by the cache resolver every hosted runner calls. */
const OWN_DROP_CODES = {
  prefillReasoning: { code: WARNING_CODE.prefillReasoningDropped, apis: CHAT_APIS },
  responseCache: { code: WARNING_CODE.cacheControlAdjusted, apis: ["chat-completions", "responses", "anthropic-messages", "google-generative-ai"] },
  // The names ride only beside the slop list, and a route with no slop list drops the list itself under its knob code,
  // so a second warning for the names would report one dropped intent twice.
  speakerNames: { code: WARNING_CODE.samplingKnobDropped, apis: ["responses", "anthropic-messages", "google-generative-ai", "agent-sdk"] },
} as const satisfies Partial<Record<ChatRequestField, { readonly code: WarningCode; readonly apis: readonly ChatApi[] }>>;

/** The code the route's runner reports a dropped field under, when it is not `request_field_dropped`. */
export function ownDropCode(field: ChatRequestField, api: ChatApi): WarningCode | undefined {
  for (const [owned, { code, apis }] of Object.entries(OWN_DROP_CODES)) {
    if (owned === field && apis.some((each) => each === api)) {
      return code;
    }
  }
  return undefined;
}

function carriesImage(req: ChatRequest): boolean {
  if (req.api === "agent-sdk") {
    return (req.promptImages?.length ?? 0) > 0;
  }
  return req.history.some((row) => row.content.some((part) => part.type === "image"));
}

function present(field: ChatRequestField): (req: ChatRequest) => boolean {
  return (req) => Object.entries(req).some(([key, value]) => key === field && value !== undefined);
}

/** Whether the request states each field with a value that would change the turn on a route that carried it: a detail
 *  level other than the default on a turn with an image, a response cache switched on, names beside a slop list. Every
 *  other field counts when it is present. */
const STATES: Readonly<Record<ChatRequestField, (req: ChatRequest) => boolean>> = {
  params: present("params"),
  systemPrompt: present("systemPrompt"),
  responseCache: (req) => req.responseCache?.enabled === true,
  attachmentQuality: (req) => req.attachmentQuality !== undefined && req.attachmentQuality.imageDetail !== "auto" && carriesImage(req),
  history: present("history"),
  tools: present("tools"),
  toolChoice: present("toolChoice"),
  responseFormat: present("responseFormat"),
  cacheBreakpointDepth: present("cacheBreakpointDepth"),
  prefillReasoning: present("prefillReasoning"),
  speakerNames: (req) => req.params.slopList !== undefined && present("speakerNames")(req),
  prompt: present("prompt"),
  promptImages: present("promptImages"),
  tailSystem: present("tailSystem"),
  seed: present("seed"),
  toolServer: present("toolServer"),
  toolTurnLimit: present("toolTurnLimit"),
  terminalTools: present("terminalTools"),
};

/** The reason a route drops a field, or `undefined` when it carries it. */
export function droppedReason(witness: Readonly<Partial<Record<ChatRequestField, Witness>>>, field: ChatRequestField): string | undefined {
  const verdict = witness[field];
  return verdict === undefined || verdict === "carried" ? undefined : verdict.slice(DROPPED_PREFIX.length);
}

/** One `request_field_dropped` warning per field the request states and the route has no channel for, naming the field
 *  and the route. A field with a drop code of its own is left to its runner. */
export function requestFieldWarnings(req: ChatRequest, witness: Readonly<Partial<Record<ChatRequestField, Witness>>>): ResolvedWarning[] {
  const route = `${req.connection.providerId} ${req.api}`;
  return CHAT_REQUEST_FIELDS.flatMap((field) => {
    const reason = droppedReason(witness, field);
    return reason === undefined || ownDropCode(field, req.api) !== undefined || !STATES[field](req)
      ? []
      : [{ code: WARNING_CODE.requestFieldDropped, field, route, message: `${route}: ${field} was not sent: ${reason}` }];
  });
}
