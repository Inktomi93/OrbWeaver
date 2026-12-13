import type { ChatApi, RouteKey, WarningCode, Wire, WireOfApi } from "@orb/contracts/inference";
import { describeRoute, WARNING_CODE } from "@orb/contracts/inference";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import type {
  AgentSeedBlock,
  ChatHistoryMessage,
  ChatRequest,
  ChatRequestOn,
  ChatWire,
  HistoryMediaKind,
  ScrubbedWarning,
  TranscriptChatRequest,
} from "#contract";
import { carriesHistory, historyCarriesImage, ownText } from "#contract";
import type { RefusedVerdict, Witness } from "#src/contract/wire-vocabulary.ts";
import { DROPPED_PREFIX } from "#src/contract/wire-vocabulary.ts";
import { flooredRowsOf } from "#src/plan/role-floor.ts";
import { DOCUMENT_NEEDS_KEY_REASON, NO_PART_REASON } from "./withheld-copy.ts";

type KeysOfUnion<T> = T extends unknown ? keyof T : never;
// Every key any arm of the request names.
type ChatRequestKey = KeysOfUnion<ChatRequest>;

// The keys a request carries that are not statements to the model, each with what it is instead.
const CHAT_REQUEST_PLUMBING = {
  connection: "the resolved route the turn runs on, whose wire picks the arm and whose api names the protocol",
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
  withheldAttachments:
    "the attachment kinds the executor took out for the chosen route, or the session projection left as markers, which `requestFieldWarnings` reports by kind",
  documentsNeedKey: "a PDF the executor left out because an upload needs a saved key, which `requestFieldWarnings` reports under its own code",
  roleFloor: "the role-floor step's warning on the history an Agent SDK turn seeds from, which the runner reports beside its own",
  promptPinnedLength: "where the Agent SDK projection resolved `cacheBreakpointDepth` inside the prompt; the prompt's own text is unchanged",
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
  "slopAllowNames",
  "prompt",
  "promptImages",
  "tailSystem",
  "seed",
  "toolServer",
  "toolTurnLimit",
  "terminalTools",
] as const satisfies readonly Exclude<ChatRequestKey, ChatPlumbing>[];
export type ChatRequestField = (typeof CHAT_REQUEST_FIELDS)[number];

// A key the request carries that neither list names: `never` while both are complete. Every route row requires it as
// a key, so `tsc` fails at each row until the key is listed and witnessed.
type Unlisted = Exclude<ChatRequestKey, ChatRequestField | ChatPlumbing>;

type ArmOf<A extends ChatApi> = ChatRequestOn<Extract<WireOfApi<A>, ChatWire>>;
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
      slopAllowNames: "carried",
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
      slopAllowNames:
        "dropped: the Responses body carries `temperature` and `top_p` and no slop list for the names to be exempted from (`@ai-sdk/openai@4.0.133` responses `prepareRequest`)",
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
      slopAllowNames: "dropped: the Messages body has no word list for the names to be exempted from (https://platform.claude.com/docs/en/api/messages)",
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
      slopAllowNames: "dropped: `GenerationConfig` has no word list for the names to be exempted from (https://ai.google.dev/api/generate-content)",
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
      // The projection pins the seed frame or the prompt block at the depth (`agent-sdk/turn-input.ts`), and the
      // runtime sends a caller's `cache_control` on a block as written.
      cacheBreakpointDepth: "carried",
      prefillReasoning:
        "dropped: the runtime owns the prompt, and its query input has no continuation row (`@anthropic-ai/claude-agent-sdk@0.3.306` sdk.d.ts `query`)",
      slopAllowNames:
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

// The row keys that are the row itself, or a marker for this package, each with what it is instead.
const HISTORY_MESSAGE_PLUMBING = {
  role: "the row's speaker role, which the route's message shape carries",
  content: "the row's parts, whose drops the converters name per part",
  toolExchange: "a within-turn tool exchange marker the cache-depth axis reads; nothing on the wire",
  turnCue: "the turn's own cue marker the cache-depth axis and the role floor read; nothing on the wire",
  providerOptions: "the SDK message's own provider options, which the hosted routes' converters read",
} as const satisfies Partial<Record<HistoryMessageKey, string>>;

// Every field a history row states to the model besides its role and parts.
const HISTORY_MESSAGE_FIELDS = ["name", "wireMeta"] as const satisfies readonly Exclude<HistoryMessageKey, keyof typeof HISTORY_MESSAGE_PLUMBING>[];
type HistoryMessageField = (typeof HISTORY_MESSAGE_FIELDS)[number];

// A row key that neither list names: `never` while both are complete, and a required key of every route row below.
type UnlistedHistoryKey = Exclude<HistoryMessageKey, HistoryMessageField | keyof typeof HISTORY_MESSAGE_PLUMBING>;
type HistoryWitness = Readonly<Record<HistoryMessageField, FieldWitness>> & Readonly<Record<UnlistedHistoryKey, FieldWitness>>;

// Assembly's names pass (`applyNamesBehavior`) either writes the speaker into the row text as `Name: ` or sets `name`,
// never both, so a row that states `name` is a row whose speaker is in no text: dropping it loses the speaker, and a
// row whose speaker rides the text states nothing here and warns nothing.
const NAME_IN_TEXT =
  "a row states `name` only where the names mode left its text unprefixed (`completion` on a non-merging role floor); `content` mode and a merging floor write `Name: ` into the text instead";
const CLEAR_AT_BETA =
  "`clearAt` is the Anthropic Messages beta `clear_at` on a system message (`@ai-sdk/anthropic@4.0.119` dist, the system message `clear_at`), and this route has no per-message clear";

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
      name: `dropped: a message holds only \`content\` and \`role\` (\`@anthropic-ai/sdk@1.20.0\` messages.d.ts, UserMessageParam and AssistantMessageParam); ${NAME_IN_TEXT}`,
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

// The rows that make each statement: a participant's name on a user or assistant row (the rows a participant speaks),
// and a row hint on any row.
const HISTORY_STATES: Readonly<Record<HistoryMessageField, (row: ChatHistoryMessage) => boolean>> = {
  name: (row) => row.name !== undefined && row.name.length > 0 && (row.role === "user" || row.role === "assistant"),
  wireMeta: (row) => row.wireMeta?.clearAt !== undefined,
};

// One `request_field_dropped` warning per history row field the request states on any row and the route has no
// channel for, as `history.<field>`.
function historyFieldWarnings(req: TranscriptChatRequest, route: RouteKey): ScrubbedWarning[] {
  const rows: Readonly<Partial<Record<ChatApi, HistoryWitness>>> = HISTORY_MESSAGE_WITNESS[req.connection.wire];
  const witness = rows[req.connection.api];
  if (witness === undefined) {
    return [];
  }
  // The rows the route lays out: a speaker the role floor wrote into the text reached the model.
  const history = flooredRowsOf(req).rows;
  return HISTORY_MESSAGE_FIELDS.flatMap((field) => {
    const verdict = witness[field];
    const label = ownText`history.${field}`;
    return verdict === "carried" || !history.some(HISTORY_STATES[field])
      ? []
      : [
          {
            code: WARNING_CODE.requestFieldDropped,
            field: label,
            route,
            message: quotedText(`${describeRoute(route)}: ${label} was not sent: ${verdict.slice(DROPPED_PREFIX.length)}`, NO_PROVIDER_SECRETS),
          },
        ];
  });
}

// The drops a runner reports under a code of its own, and the routes whose runner does: the authored reasoning's drop
// is shown in the room, and a response cache is refused by the cache resolver every hosted runner calls.
// A route with no entry for a field reports its drop under `request_field_dropped`. The names ride only beside the slop
// list, and a route with no slop list drops the list itself under its knob code, so a second warning for the names
// would report one dropped intent twice.
type OwnDropCodes = Partial<Record<ChatRequestField, WarningCode>>;
const OWN_DROP_CODES = {
  "chat-completions": { prefillReasoning: WARNING_CODE.prefillReasoningDropped, responseCache: WARNING_CODE.cacheControlAdjusted },
  responses: {
    prefillReasoning: WARNING_CODE.prefillReasoningDropped,
    responseCache: WARNING_CODE.cacheControlAdjusted,
    slopAllowNames: WARNING_CODE.samplingKnobDropped,
  },
  "anthropic-messages": {
    prefillReasoning: WARNING_CODE.prefillReasoningDropped,
    responseCache: WARNING_CODE.cacheControlAdjusted,
    slopAllowNames: WARNING_CODE.samplingKnobDropped,
  },
  "google-generative-ai": {
    prefillReasoning: WARNING_CODE.prefillReasoningDropped,
    responseCache: WARNING_CODE.cacheControlAdjusted,
    slopAllowNames: WARNING_CODE.samplingKnobDropped,
  },
  "agent-sdk": { prefillReasoning: WARNING_CODE.prefillReasoningDropped, slopAllowNames: WARNING_CODE.samplingKnobDropped },
} as const satisfies Record<ChatApi, OwnDropCodes>;

/** The code the route's runner reports a dropped field under, when it is not `request_field_dropped`. */
export function ownDropCode(field: ChatRequestField, api: ChatApi): WarningCode | undefined {
  const owned: OwnDropCodes = OWN_DROP_CODES[api];
  return owned[field];
}

function carriesImage(req: ChatRequest): boolean {
  if (carriesHistory(req)) {
    return historyCarriesImage(req.history);
  }
  return (req.promptImages?.length ?? 0) > 0 || (req.seed ?? []).some((turn) => turn.content.some((block) => block.type === IMAGE_BLOCK));
}

const IMAGE_BLOCK = "image" satisfies AgentSeedBlock["type"];

function present(field: ChatRequestField): (req: ChatRequest) => boolean {
  return (req) => Object.entries(req).some(([key, value]) => key === field && value !== undefined);
}

// Whether the request states each field with a value that would change the turn on a route that carried it: a detail
// level other than the default on a turn with an image, a response cache switched on, names beside a slop list. Every
// other field counts when it is present.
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
  slopAllowNames: (req) => req.params.slopList !== undefined && present("slopAllowNames")(req),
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

/** One `request_field_dropped` warning per field the request states and the route has no channel for, naming the field
 *  and the route, then one per history row field the same way (`history.<field>`). A field with a drop code of its own
 *  is left to its runner. */
export function requestFieldWarnings(req: ChatRequest, witness: Readonly<Partial<Record<ChatRequestField, FieldWitness>>>): ScrubbedWarning[] {
  const { route } = req.connection;
  const fields = CHAT_REQUEST_FIELDS.flatMap((field) => {
    const reason = droppedReason(witness, field);
    return reason === undefined || ownDropCode(field, req.connection.api) !== undefined || !STATES[field](req)
      ? []
      : [
          {
            code: WARNING_CODE.requestFieldDropped,
            field: ownText`${field}`,
            route,
            message: quotedText(`${describeRoute(route)}: ${field} was not sent: ${reason}`, NO_PROVIDER_SECRETS),
          },
        ];
  });
  return carriesHistory(req)
    ? [...fields, ...historyFieldWarnings(req, route), ...attachmentWarnings(req), ...documentWarnings(req)]
    : [...fields, ...attachmentWarnings(req)];
}

/** The code each withheld attachment kind is reported under. */
const ATTACHMENT_DROP_CODES = {
  image: WARNING_CODE.imageWithheld,
  video: WARNING_CODE.videoWithheld,
  audio: WARNING_CODE.audioWithheld,
  file: WARNING_CODE.fileWithheld,
} as const satisfies Readonly<Record<HistoryMediaKind, WarningCode>>;

// One warning per attachment kind the route has no part for: the executor withheld it from a history, or the session
// projection left it as its marker.
function attachmentWarnings(req: ChatRequest): ScrubbedWarning[] {
  const route = describeRoute(req.connection.route);
  return (req.withheldAttachments ?? []).map((kind) => ({
    code: ATTACHMENT_DROP_CODES[kind],
    message: quotedText(`${route}: the ${kind} attachment was left out: ${NO_PART_REASON}`, NO_PROVIDER_SECRETS),
  }));
}

// The document no saved key could upload.
function documentWarnings(req: TranscriptChatRequest): ScrubbedWarning[] {
  return req.documentsNeedKey === true
    ? [
        {
          code: WARNING_CODE.documentNeedsKey,
          message: quotedText(`${describeRoute(req.connection.route)}: the document was left out: ${DOCUMENT_NEEDS_KEY_REASON}`, NO_PROVIDER_SECRETS),
        },
      ]
    : [];
}
