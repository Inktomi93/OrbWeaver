// backends/wire/chat-request-witness — what each chat route does with each thing a chat request states.
// Every field a request arm can state has a verdict per route: carried on the route's own channel, or dropped with the
// primary source that shows the route has no channel for it. The table is total over the arm's fields and over the
// wires, so a new request field or a new wire fails `tsc` here until its row says what happens to it. A dropped field
// the request states is reported by name through `requestFieldWarnings`, which every chat runner calls with its row; a
// field with a drop code of its own (`OWN_DROP_CODES`) is reported by its runner under that code instead.
//
// `HISTORY_MEDIA_WITNESS` does the same for each attachment kind a history file part can be, and its verdicts gate what
// the chat domain admits (`carriedInputOf`); a request built for another route is refused by `uncarriedMediaRefusal`.
//
// `toolChoice` is carried with `tools`: a forced choice that names no tool to call is refused by the tools planner
// (`plan/tools.ts`) before any route reads it, so no row here states what a route does with it.
//
// The keys that are not statements to the model (the sinks, the abort, the correlation keys, the reply-reading hints)
// are `CHAT_REQUEST_PLUMBING`, each with what it is instead.

import type { ChatApi, GenerationInputModality, ResolvedWarning, RouteKey, WarningCode, Wire } from "@orb/contracts/inference";
import { CHAT_APIS, describeRoute, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatRequest, HistoryRow, Resolved } from "#contract";
import { historyCarriesMedia, mediaKindOf } from "#contract";
import { ProviderError } from "#src/contract/errors.ts";
import type { RefusedVerdict, Witness } from "#src/contract/wire-vocabulary.ts";
import { DROPPED_PREFIX } from "#src/contract/wire-vocabulary.ts";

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
  onRouteChosen: "the caller's callback naming the route the selector sends the turn on",
  chatId: "the wire-capture correlation key and the agent-sdk session lineage",
  buddyStep: "the wire-capture correlation key of a buddy build step",
  posture: "selects how `params` resolve; the knob resolver witnesses what that puts on the wire",
  reasoningTags:
    "how the reply's inline reasoning splits: the openai-compat stream splitter reads it, and every other route leaves the split to the engine's post-hoc pass",
  terminalToolsAttached: "a marker derived from `tools`, read by the template-thinking rule and by the tools planner, which refuses an uncarried terminal set",
  toolRoundGate: "the caller's between-rounds callback, asked by the runtime that owns the tool loop",
  routeOffer: "the route selector's answer on a pinned turn that took a fallback, which the compose names in a warning",
  withheld: "the structured vehicles the caller's gate ruled out, which the compose withholds from every candidate",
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

// A chat field rides or is dropped; no route refuses a turn over one.
type FieldWitness = Exclude<Witness, RefusedVerdict>;
type RouteWitness<A extends ChatApi> = Readonly<Record<StatedOf<A>, FieldWitness>> & Readonly<Record<Unlisted, FieldWitness>>;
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
      responseCache: "carried",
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

// The statements a history row makes besides its role and its parts: a route row says `history: "carried"` for the rows,
// and this table says what each route does with each row's own fields. Total over `ChatHistoryMessage` the same way.

type HistoryMessageKey = keyof ChatHistoryMessage;
/** The arms that carry the history rows; the agent-sdk projection applies its route's verdicts before its runner. */
type HistoryChatRequestArm = Exclude<ChatRequest, { readonly api: "agent-sdk" }>;

/** The row keys that are the row itself, or a marker for this package, each with what it is instead. */
const HISTORY_MESSAGE_PLUMBING = {
  role: "the row's speaker role, which the route's message shape carries",
  content: "the row's parts, whose drops the converters name per part",
  toolExchange: "a within-turn tool exchange marker the cache-depth axis reads; nothing on the wire",
  providerOptions: "the SDK message's own provider options, which the hosted routes' converters read",
} as const satisfies Partial<Record<HistoryMessageKey, string>>;

/** Every field a history row states to the model besides its role and parts. */
const HISTORY_MESSAGE_FIELDS = ["name", "wireMeta"] as const satisfies readonly Exclude<HistoryMessageKey, keyof typeof HISTORY_MESSAGE_PLUMBING>[];
type HistoryMessageField = (typeof HISTORY_MESSAGE_FIELDS)[number];

/** A row key that neither list names: `never` while both are complete, and a required key of every route row below. */
type UnlistedHistoryKey = Exclude<HistoryMessageKey, HistoryMessageField | keyof typeof HISTORY_MESSAGE_PLUMBING>;
type HistoryWitness = Readonly<Record<HistoryMessageField, FieldWitness>> & Readonly<Record<UnlistedHistoryKey, FieldWitness>>;

// Assembly's names pass (`applyNamesBehavior`) either writes the speaker into the row text as `Name: ` or sets `name`,
// never both, so a row that states `name` is a row whose speaker is in no text: dropping it loses the speaker, and a
// row whose speaker rides the text states nothing here and warns nothing.
const NAME_IN_TEXT =
  "a row states `name` only where the names mode left its text unprefixed (`completion` on a non-merging role floor); `content` mode and a merging floor write `Name: ` into the text instead";
const CLEAR_AT_BETA =
  "`clearAt` is the Anthropic Messages beta `clear_at` on a system message (`@ai-sdk/anthropic@4.0.85` dist, the system message `clear_at`), and this route has no per-message clear";

export const HISTORY_MESSAGE_WITNESS = {
  "openai-compat": {
    // `name` rides the message's own `name` field (`openai-compat/body.ts`, from `WirePlan.names`).
    "chat-completions": {
      name: "carried",
      wireMeta: `dropped: ${CLEAR_AT_BETA} (https://platform.openai.com/docs/api-reference/chat/create)`,
    },
    responses: {
      name: `dropped: an input message holds only \`content\`, \`role\`, \`phase\` and \`type\` (https://developers.openai.com/api/reference/typescript/resources/responses, EasyInputMessage); ${NAME_IN_TEXT}`,
      wireMeta: `dropped: ${CLEAR_AT_BETA} (https://developers.openai.com/api/reference/resources/responses)`,
    },
  },
  "anthropic-messages": {
    // `clearAt` rides the system message's `clear_at` through the row's provider options (`rowOptionsFor`).
    "anthropic-messages": {
      name: `dropped: a message holds only \`content\` and \`role\` (\`@anthropic-ai/sdk@1.0.0\` messages.d.ts, UserMessageParam and AssistantMessageParam); ${NAME_IN_TEXT}`,
      wireMeta: "carried",
    },
  },
  "google-generative-ai": {
    "google-generative-ai": {
      name: `dropped: a \`Content\` holds only \`role\` and \`parts\` (https://ai.google.dev/api/generate-content#Content); ${NAME_IN_TEXT}`,
      wireMeta: `dropped: ${CLEAR_AT_BETA} (https://ai.google.dev/api/generate-content#Content)`,
    },
  },
  // The projection (`agent-sdk/turn-input.ts`) applies both before the runner sees the request, which holds no history:
  // it stamps a row's name into its seed frame text as `Name: `, and the only system rows this wire takes are the
  // trailing run (no agent-sdk cell declares `historySystemRows`), which rides the per-turn `UserPromptSubmit` hook
  // and never enters the transcript, so a `clearAt` row is gone at the next turn as it asks.
  "agent-sdk": {
    "agent-sdk": {
      name: "carried",
      wireMeta: "carried",
    },
  },
  "local-light": {},
} as const satisfies { readonly [W in Wire]: { readonly [A in keyof (typeof CHAT_REQUEST_WITNESS)[W]]: HistoryWitness } };

/** The rows that make each statement: a participant's name on a user or assistant row (the rows a participant speaks),
 *  and a row hint on any row. */
const HISTORY_STATES: Readonly<Record<HistoryMessageField, (row: ChatHistoryMessage) => boolean>> = {
  name: (row) => row.name !== undefined && row.name.length > 0 && (row.role === "user" || row.role === "assistant"),
  wireMeta: (row) => row.wireMeta?.clearAt !== undefined,
};

/** One `request_field_dropped` warning per history row field the request states on any row and the route has no
 *  channel for, as `history.<field>`. */
function historyFieldWarnings(req: HistoryChatRequestArm, route: RouteKey): ResolvedWarning[] {
  const rows: Readonly<Partial<Record<ChatApi, HistoryWitness>>> = HISTORY_MESSAGE_WITNESS[req.connection.wire];
  const witness = rows[req.api];
  if (witness === undefined) {
    return [];
  }
  return HISTORY_MESSAGE_FIELDS.flatMap((field) => {
    const verdict = witness[field];
    const label = `history.${field}`;
    return verdict === "carried" || !req.history.some(HISTORY_STATES[field])
      ? []
      : [
          {
            code: WARNING_CODE.requestFieldDropped,
            field: label,
            route,
            message: `${describeRoute(route)}: ${label} was not sent: ${verdict.slice(DROPPED_PREFIX.length)}`,
          },
        ];
  });
}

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
  return historyCarriesMedia(req.history, "image");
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
export function droppedReason(witness: Readonly<Partial<Record<ChatRequestField, FieldWitness>>>, field: ChatRequestField): string | undefined {
  const verdict = witness[field];
  return verdict === undefined || verdict === "carried" ? undefined : verdict.slice(DROPPED_PREFIX.length);
}

// What each chat route does with each kind of attachment a history row carries as a file part: carried on the route's own
// part, or dropped with the source that shows the converter has none. The chat domain admits an attachment only where the
// route's capability states its kind AND this table carries it (`carriedInputOf`), so a drop here is the same witnessed
// drop a capability drop is: the part leaves as its alt text and the turn says which kind it lost.

/** The kinds of attachment a history file part can be. */
type AttachmentKind = Exclude<GenerationInputModality, "text">;
type MediaWitness = Readonly<Record<AttachmentKind, FieldWitness>>;

const ANTHROPIC_BLOCKS =
  "a Messages user block is text, an image or a document of PDF or plain text, and `@ai-sdk/anthropic@4.0.115`'s user file arm refuses any other media type (dist, `media type:` UnsupportedFunctionalityError)";
const RESPONSES_FILES =
  "a Responses input file part that is not an image is an `input_file`, and `@ai-sdk/openai@4.0.130`'s converter refuses any one but a PDF (dist, `file part media type` UnsupportedFunctionalityError)";
const AGENT_PROMPT =
  "the runtime's prompt carries text and the turn's images (`promptImages`), and the projection renders any other file part as its marker (`agent-sdk/turn-input.ts`)";

export const HISTORY_MEDIA_WITNESS = {
  "openai-compat": {
    // `image_url`, `video_url`, `input_audio` (WAV or MP3 data) and `file` (PDF data) parts
    // (`@ai-sdk/openai-compatible@3.0.100` dist, `convertToOpenAICompatibleContentPart`).
    "chat-completions": { image: "carried", video: "carried", audio: "carried", file: "carried" },
    responses: { image: "carried", video: `dropped: ${RESPONSES_FILES}`, audio: `dropped: ${RESPONSES_FILES}`, file: "carried" },
  },
  "anthropic-messages": {
    "anthropic-messages": { image: "carried", video: `dropped: ${ANTHROPIC_BLOCKS}`, audio: `dropped: ${ANTHROPIC_BLOCKS}`, file: "carried" },
  },
  "google-generative-ai": {
    // Every data part rides as `inlineData` under its own media type (`@ai-sdk/google@4.0.133` dist, the user file arm).
    "google-generative-ai": { image: "carried", video: "carried", audio: "carried", file: "carried" },
  },
  "agent-sdk": {
    "agent-sdk": { image: "carried", video: `dropped: ${AGENT_PROMPT}`, audio: `dropped: ${AGENT_PROMPT}`, file: `dropped: ${AGENT_PROMPT}` },
  },
  "local-light": {},
} as const satisfies { readonly [W in Wire]: { readonly [A in keyof (typeof CHAT_REQUEST_WITNESS)[W]]: MediaWitness } };

function mediaWitnessOf(wire: Wire, api: ChatApi | null): MediaWitness | undefined {
  const routes: Readonly<Partial<Record<ChatApi, MediaWitness>>> = HISTORY_MEDIA_WITNESS[wire];
  return api === null ? undefined : routes[api];
}

/** What a turn on this route may carry: the capability's `input`, less every attachment kind the route's converter has
 *  no part for. A route with no chat api carries text only. */
export function carriedInputOf(connection: Pick<Resolved, "wire" | "api" | "capability">): GenerationInputModality[] {
  const witness = mediaWitnessOf(connection.wire, connection.api);
  if (connection.capability.kind !== "generation" || witness === undefined) {
    return ["text"];
  }
  return connection.capability.generation.input.filter((modality) => modality === "text" || witness[modality] === "carried");
}

/** The refusal for a request whose history carries an attachment kind its chosen route has no part for, naming the kind,
 *  the route and why; `null` when every part rides. The chat domain drops such a part before the request is built, so this
 *  refuses only a request built for another route of the same row, before the converter throws a vaguer error. */
export function uncarriedMediaRefusal(req: ChatRequest): ProviderError | null {
  if (req.api === "agent-sdk") {
    return null;
  }
  const witness = mediaWitnessOf(req.connection.wire, req.api);
  const kinds = new Set(req.history.flatMap((row) => (row.role === "user" || row.role === "assistant" ? row.content : [])).flatMap(fileKindOf));
  for (const kind of kinds) {
    const verdict = witness?.[kind];
    if (verdict !== undefined && verdict !== "carried") {
      return new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `${describeRoute(req.connection.route)} cannot carry the ${kind} attachment in this chat: ${verdict.slice(DROPPED_PREFIX.length)}`,
      });
    }
  }
  return null;
}

function fileKindOf(part: HistoryRow<"user" | "assistant">["content"][number]): AttachmentKind[] {
  if (part.type !== "file") {
    return [];
  }
  const kind = mediaKindOf(part);
  return kind === null ? [] : [kind];
}

/** One `request_field_dropped` warning per field the request states and the route has no channel for, naming the field
 *  and the route, then one per history row field the same way (`history.<field>`). A field with a drop code of its own
 *  is left to its runner. */
export function requestFieldWarnings(req: ChatRequest, witness: Readonly<Partial<Record<ChatRequestField, FieldWitness>>>): ResolvedWarning[] {
  const { route } = req.connection;
  const fields = CHAT_REQUEST_FIELDS.flatMap((field) => {
    const reason = droppedReason(witness, field);
    return reason === undefined || ownDropCode(field, req.api) !== undefined || !STATES[field](req)
      ? []
      : [{ code: WARNING_CODE.requestFieldDropped, field, route, message: `${describeRoute(route)}: ${field} was not sent: ${reason}` }];
  });
  return req.api === "agent-sdk" ? fields : [...fields, ...historyFieldWarnings(req, route)];
}
