// @subject packages/inference/src/backends/wire/chat-request-witness.ts
// Every field a chat request states either reaches the route's wire or comes back as a warning that names it. One turn
// per route states every field the route's arm can carry, each with a marker; the request leaves through the production
// projection (`toChatRequest`) and the real executor, and the case reads the provider request (or, on the agent-sdk, the
// runtime's captured query input) for each marker. A carried field must show its marker; a dropped one must not, and
// the turn must say so by name. A third walk does the same for each kind of attachment a history row carries.

import { CARRIED_ONLY_ATTACHMENT_TYPES, MP3_MIME, PDF_MIME, PLAIN_TEXT_MIME, WAV_MIME } from "@orb/contracts/assets";
import type { ChatApi, Dialect, EndpointFeatures, ProviderDef, Wire } from "@orb/contracts/inference";
import {
  BUILTIN_PROVIDERS,
  CUSTOM_OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerDefSchema,
  WARNING_CODE,
  WIRE,
  WIRE_DEFS,
  WIRES,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type {
  AttachmentVerdict,
  ChatEvent,
  ChatHistoryMessage,
  ChatRequest,
  ChatTool,
  ChatToolDefinition,
  ChatTurnInput,
  HistoryMediaKind,
} from "@orb/inference";
import { mediaPart, toChatRequest } from "@orb/inference";
import { projectJsonSchema, projectToolInput } from "@orb/kit/json-schema";
import type { MessageRole } from "@orb/kit/message-role";
import { forEachNonEmpty, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { carriesHistory } from "@orb/testkit/node/helpers";
import { z } from "zod";
import type { ChatRequestField } from "#inference/backends/wire/chat-request-witness.ts";
import {
  CHAT_REQUEST_FIELDS,
  CHAT_REQUEST_WITNESS,
  droppedReason,
  HISTORY_MESSAGE_WITNESS,
  ownDropCode,
} from "#inference/backends/wire/chat-request-witness.ts";
import { attachmentVerdictOf, fileReferenceKeyOf } from "#inference/roles/attachment-fit.ts";
import type { RouteTurn } from "../../conformance/runtime.fixtures.ts";
import { chatCapability, driveRouteTurn, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { OPENROUTER_MESSAGES, wireConnection } from "../../roles/runtime.fixtures.ts";

const TEMPERATURE = 0.4321;
const MAX_OUTPUT_TOKENS = 1234;
const SYSTEM_MARK = "witness-system-static";
const HISTORY_PREFIX = "witness-history";
const PROMPT_MARK = `${HISTORY_PREFIX}-prompt`;
const TAIL_MARK = "witness-tail-system";
const PREFILL_MARK = "witness-prefill-seed";
const NAME_MARK = "Witnessname";
const SLOP_LIST = "witness-slop";
const TOOL_NAME = "witness_tool";
const TERMINAL_NAME = "witness_terminal";
const FORMAT_FIELD = "witness_answer";
const TOOL_TURN_LIMIT = 7;
const PICTURE = "data:image/png;base64,aGk=";
const CACHE_KEYS = ["cache_control", "prompt_cache_breakpoint"] as const;
const DETAIL_SPELLINGS = ['"detail":"low"', "MEDIA_RESOLUTION_LOW"] as const;
const TOOL_CHOICE_KEYS = ["tool_choice", "toolConfig"] as const;
const REPLAY_HEADER = "x-openrouter-cache";

const PARAMS = { temperature: TEMPERATURE, maxOutputTokens: MAX_OUTPUT_TOKENS, slopList: SLOP_LIST } satisfies UserIntent;
const FORMAT = { name: "witness_format", description: "The witness answer.", schema: projectJsonSchema(z.object({ [FORMAT_FIELD]: z.string() })) };
const REPLY = JSON.stringify({ [FORMAT_FIELD]: "seen" });
const TOOL: ChatToolDefinition = {
  type: "function",
  name: TOOL_NAME,
  description: "A witness tool.",
  inputSchema: projectToolInput(z.object({ q: z.string() })),
  inputShape: { q: z.string() },
};
const TERMINAL: ChatTool = {
  type: "function",
  name: TERMINAL_NAME,
  description: "A witness terminal tool.",
  inputSchema: projectToolInput(z.object({ done: z.boolean() })),
};

/** A hosted history: a cacheable early exchange, then a user row with a picture. */
const HOSTED_HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: `${HISTORY_PREFIX}-1` }] },
  { role: "assistant", content: [{ type: "text", text: `${HISTORY_PREFIX}-2` }] },
  {
    role: "user",
    content: [{ type: "text", text: PROMPT_MARK }, mediaPart({ kind: "image", url: PICTURE })],
  },
];

/** A history that ends on an assistant opening, the only shape a continuation can ride. */
const CONTINUATION_HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: `${HISTORY_PREFIX}-1` }] },
  { role: "assistant", content: [{ type: "text", text: `${HISTORY_PREFIX}-opening` }] },
];

const TURN_KINDS = ["main", "continuation", "replay"] as const;
type TurnKind = (typeof TURN_KINDS)[number];

/** The turn that states each field. A continuation rides no turn that offers tools or asks for a structured answer,
 *  and a response replay is a gateway's, whose row ignores an own server's features; each gets a turn of its own, and
 *  every other field rides the main turn together. */
const TURN_OF: Readonly<Record<ChatRequestField, TurnKind>> = {
  params: "main",
  systemPrompt: "main",
  responseCache: "replay",
  attachmentQuality: "main",
  history: "main",
  tools: "main",
  toolChoice: "main",
  responseFormat: "main",
  cacheBreakpointDepth: "main",
  prefillReasoning: "continuation",
  slopAllowNames: "main",
  prompt: "main",
  promptImages: "main",
  tailSystem: "main",
  seed: "main",
  toolServer: "main",
  toolTurnLimit: "main",
  terminalTools: "main",
};

/** An agent history: an earlier exchange to seed the session, a tail system row the hook lifts, and the prompt. */
const AGENT_HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: `${HISTORY_PREFIX}-1` }] },
  { role: "assistant", content: [{ type: "text", text: `${HISTORY_PREFIX}-2` }] },
  { role: "system", content: TAIL_MARK },
  { role: "user", content: [{ type: "text", text: PROMPT_MARK }] },
];

/** A model that takes every field: pictures with a detail level, a slop list, a continuation, app-placed cache
 *  breakpoints in the given spelling (the wire's own when unstated), and a clear-at system row wherever the case puts it.
 *  The `none` floor sends rows as built, so each converter's own handling of a row field is what the case reads. */
function capabilityFor(promptCacheFormat?: "openai-breakpoint"): ReturnType<typeof chatCapability> {
  return chatCapability({
    reasoning: { mode: "none", enabled: false },
    sampling: { temperature: { min: 0, max: 1 }, slopList: true },
    input: ["text", "image"],
    image: { detail: true },
    turns: {
      assistantPrefill: true,
      midConversationSystem: true,
      historySystemRows: true,
      roleHandlingFloor: "none",
      explicitPromptCache: true,
      promptCacheDefaultEnabled: true,
      cacheMinTokens: 1,
      clearAt: true,
      ...(promptCacheFormat === undefined ? {} : { promptCacheFormat }),
    },
  });
}

const CAPABILITY = capabilityFor();
const OPENAI_BREAKPOINTS = capabilityFor("openai-breakpoint");
/** Everything one route's turn left behind, in the forms the probes read. */
interface Observed {
  readonly turn: RouteTurn;
  /** Every provider body and every captured runtime input, serialized. */
  readonly text: string;
  readonly bodies: readonly unknown[];
  readonly capture: Readonly<Record<string, unknown>>;
}

type Probe = (observed: Observed) => boolean;

function someObject(value: unknown, match: (object: Readonly<Record<string, unknown>>) => boolean): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => someObject(item, match));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const object = Object.fromEntries(Object.entries(value));
  return match(object) || Object.values(object).some((item) => someObject(item, match));
}

function has(...marks: readonly string[]): Probe {
  return ({ text }) => marks.some((mark) => text.includes(mark));
}

/** Whether the turn's provider requests or runtime input show the field. Total over the fields, so a new one fails
 *  `tsc` here until the walk can see it. */
const PROBES: Readonly<Record<ChatRequestField, Probe>> = {
  params: ({ bodies, capture }) => JSON.stringify(bodies).includes(String(TEMPERATURE)) || capture["maxTokens"] === MAX_OUTPUT_TOKENS,
  systemPrompt: has(SYSTEM_MARK),
  responseCache: ({ turn }) => turn.sent.some((request) => request.headers[REPLAY_HEADER] === "true"),
  attachmentQuality: has(...DETAIL_SPELLINGS),
  history: has(`${HISTORY_PREFIX}-1`),
  tools: has(TOOL_NAME),
  toolChoice: ({ bodies }) => someObject(bodies, (object) => TOOL_CHOICE_KEYS.some((key) => key in object)),
  responseFormat: ({ bodies, capture }) => JSON.stringify(bodies).includes(FORMAT_FIELD) || capture["structuredOutput"] === true,
  cacheBreakpointDepth: ({ bodies, capture }) =>
    someObject(
      bodies,
      (object) => typeof object["text"] === "string" && object["text"].startsWith(HISTORY_PREFIX) && CACHE_KEYS.some((key) => key in object),
    ) ||
    // The Agent SDK has no provider body here: its capture names where the depth pinned the seed or the prompt.
    someObject(capture["cachePin"], (pin) => (pin["seedTurn"] ?? null) !== null || (pin["promptLength"] ?? null) !== null),
  prefillReasoning: has(PREFILL_MARK),
  slopAllowNames: has(NAME_MARK),
  prompt: ({ capture }) => typeof capture["prompt"] === "string" && capture["prompt"].includes(PROMPT_MARK),
  promptImages: ({ capture }) => typeof capture["promptImages"] === "number" && capture["promptImages"] > 0,
  tailSystem: ({ capture }) => typeof capture["hookContext"] === "string" && capture["hookContext"].includes(TAIL_MARK),
  seed: ({ capture }) => capture["resumed"] === true,
  toolServer: ({ capture }) => capture["toolsMounted"] === true,
  toolTurnLimit: ({ capture }) => capture["maxTurns"] === TOOL_TURN_LIMIT + 1,
  terminalTools: ({ capture }) => Array.isArray(capture["terminalTools"]) && capture["terminalTools"].includes(TERMINAL_NAME),
};

interface RouteRow {
  readonly providerId: string;
  readonly model: string;
  /** A server row the turn's root adds first, where no built-in row serves the route this way. */
  readonly server?: ProviderDef;
}

/** An OpenRouter server that answers `/responses`: OpenRouter's response replay covers that endpoint
 *  (https://openrouter.ai/docs/guides/features/response-caching), so the row states it, and no built-in row routes it. */
const OPENROUTER_RESPONSES: ProviderDef = providerDefSchema.parse({
  id: "openrouter-responses",
  label: "OpenRouter Responses",
  auth: "apiKey",
  baseUrl: "https://openrouter.ai/api/v1",
  catalog: "url",
  metered: true,
  features: { responseReplay: "openrouter-headers" },
  routes: [{ wire: "openai-compat", dialect: "openrouter", apis: ["responses"] }],
});

interface RouteSetup extends RouteRow {
  readonly declaredFeatures?: EndpointFeatures;
  readonly capability: ReturnType<typeof chatCapability>;
  readonly history: readonly ChatHistoryMessage[];
  /** The row the replay turn runs on, where it differs. */
  readonly replayRow?: RouteRow;
}

function builtinRowFor(wire: Wire, api: ChatApi): string {
  const row = BUILTIN_PROVIDERS.find((provider) => provider.routes.some((route) => route.wire === wire && route.apis.includes(api)));
  if (row === undefined) {
    throw new Error(`no built-in provider row serves ${wire}/${api}`);
  }
  return row.id;
}

function hosted(wire: Wire, api: ChatApi, capability = CAPABILITY): RouteSetup {
  return { providerId: builtinRowFor(wire, api), model: modelForWire(wire), capability, history: HOSTED_HISTORY };
}

type WitnessTable = typeof CHAT_REQUEST_WITNESS;

/** One setup per route the witness table rows, so a new route is a missing case here. Chat completions runs on a custom
 *  row with an antislop proxy and the prefix-flag continue declared, and its replay turn on the OpenRouter row, the one
 *  that offers a response replay; both OpenAI routes run a model whose cache takes OpenAI breakpoints. */
const ROUTE_SETUPS: { readonly [W in Wire]: { readonly [A in keyof WitnessTable[W]]: RouteSetup } } = {
  "openai-compat": {
    "chat-completions": {
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      model: modelForWire(WIRE.openaiCompat),
      declaredFeatures: { antislop: true, prefill: "prefix-flag" },
      capability: OPENAI_BREAKPOINTS,
      history: HOSTED_HISTORY,
      replayRow: { providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5.5" },
    },
    responses: {
      ...hosted(WIRE.openaiCompat, "responses", OPENAI_BREAKPOINTS),
      replayRow: { providerId: OPENROUTER_RESPONSES.id, model: modelForWire(WIRE.openaiCompat), server: OPENROUTER_RESPONSES },
    },
  },
  "anthropic-messages": {
    "anthropic-messages": {
      ...hosted(WIRE.anthropicMessages, "anthropic-messages"),
      replayRow: { providerId: OPENROUTER_MESSAGES.id, model: modelForWire(WIRE.anthropicMessages), server: OPENROUTER_MESSAGES },
    },
  },
  "google-generative-ai": { "google-generative-ai": hosted(WIRE.googleGenerativeAi, "google-generative-ai") },
  "agent-sdk": { "agent-sdk": { providerId: "claude-sub", model: modelForWire(WIRE.agentSdk), capability: CAPABILITY, history: AGENT_HISTORY } },
  "local-light": {},
};

function setupFor(wire: Wire, api: ChatApi): RouteSetup | undefined {
  return Object.entries(ROUTE_SETUPS[wire]).find(([key]) => key === api)?.[1];
}

function witnessFor(wire: Wire, api: ChatApi): Parameters<typeof droppedReason>[0] | undefined {
  const rows: Readonly<Partial<Record<ChatApi, Parameters<typeof droppedReason>[0]>>> = CHAT_REQUEST_WITNESS[wire];
  return rows[api];
}

/** The request stating every field, through the production projection; the direct-arm `promptImages` rides on top. */
function stateEverything(input: ChatTurnInput, api: ChatApi): ChatRequest {
  const request = toChatRequest(input);
  return !carriesHistory(request) && api === "agent-sdk" ? { ...request, promptImages: [PICTURE] } : request;
}

async function observe(wire: Wire, api: ChatApi, setup: RouteSetup, kind: TurnKind): Promise<Observed> {
  const row = kind === "replay" ? (setup.replayRow ?? setup) : setup;
  const turn = await driveRouteTurn(
    { wire, api },
    { deltas: [REPLY], stop: wire === WIRE.anthropicMessages ? "end_turn" : "stop", tokensIn: 9, tokensOut: 3, structuredOutput: { [FORMAT_FIELD]: "seen" } },
    async (root, chatId) => {
      if (row.server !== undefined) {
        await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: row.server });
      }
      const connection = await wireConnection(root, {
        task: "chat",
        providerId: row.providerId,
        model: row.model,
        api,
        capability: setup.capability,
        ...(setup.declaredFeatures === undefined ? {} : { declaredFeatures: setup.declaredFeatures }),
      });
      const common = { connection, systemPrompt: { static: SYSTEM_MARK, dynamic: "" }, chatId, signal: new AbortController().signal };
      switch (kind) {
        case "continuation":
          return toChatRequest({
            ...common,
            params: {},
            history: wire === WIRE.agentSdk ? setup.history : CONTINUATION_HISTORY,
            prefillReasoning: PREFILL_MARK,
          });
        case "replay":
          return toChatRequest({ ...common, params: {}, history: setup.history, responseCache: { enabled: true } });
        case "main":
          break;
        default:
          return kind satisfies never;
      }
      return stateEverything(
        {
          ...common,
          // The turn's lists expand once, through the runtime's own mint, as a chat turn expands them.
          params: await root.app.runtime.wordedIntent(connection, PARAMS, [NAME_MARK]),
          history: setup.history,
          attachmentQuality: { imageDetail: "low", videoMaxResolution: "720" },
          cacheBreakpointDepth: 1,
          tools: {
            offer: { definitions: [TOOL], execute: () => Promise.resolve({ text: "", isError: false }), turnLimit: TOOL_TURN_LIMIT },
            terminal: [TERMINAL],
          },
          responseFormat: FORMAT,
          slopAllowNames: [NAME_MARK],
        },
        api,
      );
    },
  );
  const bodies = turn.sent.map((request) => request.body);
  const [capture = {}] = turn.captured;
  return { turn, bodies, capture, text: JSON.stringify([bodies, turn.captured]) };
}

interface SeenWarning {
  readonly code: string;
  readonly field: unknown;
  readonly knob: unknown;
}

function warningsOf(events: readonly ChatEvent[]): readonly SeenWarning[] {
  return events.flatMap((event) =>
    event.kind === "warning" ? [{ code: event.code, field: "field" in event ? event.field : undefined, knob: "knob" in event ? event.knob : undefined }] : [],
  );
}

test("the walk covers every chat route each wire serves, and no other", () => {
  for (const wire of WIRES) {
    expect(Object.keys(ROUTE_SETUPS[wire]).toSorted(), wire).toEqual(WIRE_DEFS[wire].apis.toSorted());
    expect(Object.keys(CHAT_REQUEST_WITNESS[wire]).toSorted(), wire).toEqual(WIRE_DEFS[wire].apis.toSorted());
  }
});

for (const wire of WIRES) {
  for (const api of WIRE_DEFS[wire].apis) {
    test(`${wire}/${api}: every carried field reaches the wire, and every dropped field is named and absent`, async () => {
      const setup = setupFor(wire, api);
      const witness = witnessFor(wire, api);
      if (setup === undefined || witness === undefined) {
        throw new Error(`${wire}/${api} has no walk setup or witness row`);
      }
      const turns: Partial<Record<TurnKind, Observed>> = {};
      for (const kind of TURN_KINDS) {
        turns[kind] = await observe(wire, api, setup, kind);
      }
      const verdicts = CHAT_REQUEST_FIELDS.filter((field) => field in witness).map((field) => {
        const observed = turns[TURN_OF[field]];
        if (observed === undefined) {
          throw new Error(`no ${TURN_OF[field]} turn ran`);
        }
        const warnings = warningsOf(observed.turn.turn.events);
        const dropped = droppedReason(witness, field) !== undefined;
        const own = ownDropCode(field, api);
        const byName = warnings.some((warning) => warning.code === WARNING_CODE.requestFieldDropped && warning.field === field);
        // A field whose runner names its drop under a code of its own is named once: that code, and no second warning.
        const named = own === undefined ? byName : warnings.some((warning) => warning.code === own) && !byName;
        return { field, dropped, seen: PROBES[field](observed), named };
      });
      expect(verdicts).toEqual(verdicts.map(({ field, dropped }) => ({ field, dropped, seen: !dropped, named: dropped })));
      // The names ride only beside the slop list, so a route with no slop list says so once, through the list's own drop.
      const main = warningsOf(turns.main?.turn.turn.events ?? []);
      const namesDropped = "slopAllowNames" in witness && droppedReason(witness, "slopAllowNames") !== undefined;
      expect({
        names: main.filter((warning) => warning.field === "slopAllowNames").length,
        slopList: main.filter((warning) => warning.code === WARNING_CODE.samplingKnobDropped && warning.knob === "slopList").length,
      }).toEqual({ names: 0, slopList: namesDropped ? 1 : 0 });
    });
  }
}

// The history rows' own fields: every route takes the rows, and this walk proves what each does with a row's `name` and
// its `wireMeta`, beside the same exchange with the speaker written into the text instead.

const ROW_NAME = "Rowname";
const CLEAR_MARK = "witness-clear-at";
const NAMED_TEXT = `${PROMPT_MARK}-named`;

const EARLIER_ROWS: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: `${HISTORY_PREFIX}-1` }] },
  { role: "assistant", content: [{ type: "text", text: `${HISTORY_PREFIX}-2` }] },
];
const CLEAR_ROW: ChatHistoryMessage = { role: "system", wireMeta: { clearAt: "next_user_message" }, content: CLEAR_MARK };

/** A clear-at system row, then a named prompt row whose text names no speaker (the names `completion` mode): the prompt,
 *  because it is the row the agent runtime's capture shows. Gemini takes system rows at the head only (the SDK refuses a
 *  later one), so its clear-at row leads. The Messages API takes the row only in its legal slot, after a user row, where
 *  the chat room's turn-scoped cue sits, so there it ends the history and the role floor keeps it. */
function statedRows(wire: Wire): readonly ChatHistoryMessage[] {
  const named: ChatHistoryMessage = { role: "user", name: ROW_NAME, content: [{ type: "text", text: NAMED_TEXT }] };
  if (wire === WIRE.googleGenerativeAi) {
    return [CLEAR_ROW, ...EARLIER_ROWS, named];
  }
  return wire === WIRE.anthropicMessages ? [...EARLIER_ROWS, named, CLEAR_ROW] : [...EARLIER_ROWS, CLEAR_ROW, named];
}

/** The same prompt as the names `content` mode leaves it: the speaker in the text, and no `name`. */
const PREFIXED_ROWS: readonly ChatHistoryMessage[] = [...EARLIER_ROWS, { role: "user", content: [{ type: "text", text: `${ROW_NAME}: ${NAMED_TEXT}` }] }];

type HistoryField = keyof (typeof HISTORY_MESSAGE_WITNESS)["anthropic-messages"]["anthropic-messages"];

/** Whether the turn's provider requests or runtime input show the row field. Total over the fields. */
const HISTORY_PROBES: Readonly<Record<HistoryField, Probe>> = {
  name: has(ROW_NAME),
  wireMeta: ({ bodies, capture }) =>
    someObject(bodies, (object) => "clear_at" in object) || (typeof capture["hookContext"] === "string" && capture["hookContext"].includes(CLEAR_MARK)),
};
const HISTORY_FIELDS = Object.keys(HISTORY_PROBES).filter((key): key is HistoryField => key in HISTORY_PROBES);

async function observeRows(wire: Wire, api: ChatApi, setup: RouteSetup, history: readonly ChatHistoryMessage[]): Promise<Observed> {
  const turn = await driveRouteTurn(
    { wire, api },
    { deltas: [REPLY], stop: wire === WIRE.anthropicMessages ? "end_turn" : "stop", tokensIn: 9, tokensOut: 3 },
    async (root, chatId) => {
      const connection = await wireConnection(root, {
        task: "chat",
        providerId: setup.providerId,
        model: setup.model,
        api,
        capability: setup.capability,
        ...(setup.declaredFeatures === undefined ? {} : { declaredFeatures: setup.declaredFeatures }),
      });
      return toChatRequest({
        connection,
        params: {},
        systemPrompt: { static: SYSTEM_MARK, dynamic: "" },
        history,
        chatId,
        signal: new AbortController().signal,
      });
    },
  );
  const bodies = turn.sent.map((request) => request.body);
  const [capture = {}] = turn.captured;
  return { turn, bodies, capture, text: JSON.stringify([bodies, turn.captured]) };
}

for (const wire of WIRES) {
  for (const api of WIRE_DEFS[wire].apis) {
    test(`${wire}/${api}: every carried history row field reaches the wire, and every dropped one is named and absent`, async () => {
      const setup = setupFor(wire, api);
      const rows: Readonly<Partial<Record<ChatApi, Readonly<Record<HistoryField, string>>>>> = HISTORY_MESSAGE_WITNESS[wire];
      const witness = rows[api];
      if (setup === undefined || witness === undefined) {
        throw new Error(`${wire}/${api} has no walk setup or history witness row`);
      }
      const stated = await observeRows(wire, api, setup, statedRows(wire));
      const warnings = warningsOf(stated.turn.turn.events);
      const verdicts = HISTORY_FIELDS.map((field) => ({
        field,
        dropped: witness[field] !== "carried",
        seen: HISTORY_PROBES[field](stated),
        named: warnings.some((warning) => warning.code === WARNING_CODE.requestFieldDropped && warning.field === `history.${field}`),
      }));
      expect(verdicts).toEqual(verdicts.map(({ field, dropped }) => ({ field, dropped, seen: !dropped, named: dropped })));
      // A speaker written into the text reached the model on every route, so nothing was lost and no drop is named.
      const prefixed = await observeRows(wire, api, setup, PREFIXED_ROWS);
      expect({
        spoken: has(`${ROW_NAME}: ${NAMED_TEXT}`)(prefixed),
        named: warningsOf(prefixed.turn.turn.events).filter((warning) => warning.field === "history.name").length,
      }).toEqual({ spoken: true, named: 0 });
    });
  }
}

// The attachments a history row carries: on every built-in chat route and dialect a history reaches, a model that takes
// every kind is sent one attachment of each type the composer offers, and the turn never fails over one. What the route
// sends must be what `attachmentVerdictOf` says it does: a part or the file's text in the provider body, or nothing and
// the kind's drop warning.

/** One attachment of each type, with what the provider body shows when it rides: its base64 bytes, or a text file's text. */
const ATTACHMENTS = [
  { kind: "image", type: "image/png", url: "data:image/png;base64,d2l0bmVzcy1pbWFnZQ==", seen: ["d2l0bmVzcy1pbWFnZQ=="] },
  { kind: "video", type: "video/mp4", url: "data:video/mp4;base64,d2l0bmVzcy12aWRlbw==", seen: ["d2l0bmVzcy12aWRlbw=="] },
  { kind: "audio", type: WAV_MIME, url: `data:${WAV_MIME};base64,d2l0bmVzcy1hdWRpbw==`, seen: ["d2l0bmVzcy1hdWRpbw=="] },
  { kind: "file", type: PDF_MIME, url: `data:${PDF_MIME};base64,d2l0bmVzcy1wZGY=`, seen: ["d2l0bmVzcy1wZGY="] },
  { kind: "file", type: PLAIN_TEXT_MIME, url: `data:${PLAIN_TEXT_MIME};base64,d2l0bmVzcy10ZXh0`, seen: ["witness-text", "d2l0bmVzcy10ZXh0"] },
  { kind: "audio", type: MP3_MIME, url: `data:${MP3_MIME};base64,d2l0bmVzcy1tcDM=`, seen: ["d2l0bmVzcy1tcDM="] },
] as const satisfies readonly { readonly kind: HistoryMediaKind; readonly type: string; readonly url: string; readonly seen: readonly string[] }[];
type Attachment = (typeof ATTACHMENTS)[number];
// Every type the composer offers only where the route carries it is walked, so a converter's verdict on one is read off a real turn.
test("the attachment walk covers every type the composer offers beside pictures and video", () => {
  expect(nonEmpty(CARRIED_ONLY_ATTACHMENT_TYPES).filter((type) => !ATTACHMENTS.some((attachment) => attachment.type === type))).toStrictEqual([]);
});
const TAKES_EVERY_KIND = chatCapability({ reasoning: { mode: "none", enabled: false }, input: ["text", ...new Set(ATTACHMENTS.map(({ kind }) => kind))] });
const DROP_CODE_OF = {
  image: WARNING_CODE.imageWithheld,
  video: WARNING_CODE.videoWithheld,
  audio: WARNING_CODE.audioWithheld,
  file: WARNING_CODE.fileWithheld,
} as const satisfies Readonly<Record<HistoryMediaKind, string>>;

interface MediaRoute {
  readonly wire: Wire;
  readonly api: ChatApi;
  readonly providerId: string;
  readonly dialect: Dialect | undefined;
}

// One built-in row per route and dialect a history reaches. The agent runtime renders its own markers and takes no
// history, and a row with a native chat route answers in that route's own stream, which the scripted reply is not.
const MEDIA_ROUTES: readonly MediaRoute[] = [
  ...new Map(
    BUILTIN_PROVIDERS.flatMap((provider) =>
      provider.routes.flatMap((route) =>
        route.wire === WIRE.agentSdk || route.features?.nativeChat !== undefined
          ? []
          : route.apis.map((api): [string, MediaRoute] => [
              `${route.wire}/${api}/${route.dialect ?? "row default"}`,
              { wire: route.wire, api, providerId: provider.id, dialect: route.dialect },
            ]),
      ),
    ),
  ).values(),
];

interface AttachmentTurn {
  /** The provider body shows the attachment's bytes or its text. */
  readonly seen: boolean;
  /** The drop warnings the turn raised for the attachment's kind. */
  readonly dropped: number;
  /** What production says this route does with the type. */
  readonly verdict: AttachmentVerdict;
}

async function observeAttachment(
  route: MediaRoute,
  attachment: Attachment,
  options: { readonly capability?: typeof TAKES_EVERY_KIND; readonly role?: Exclude<MessageRole, "system"> } = {},
): Promise<AttachmentTurn> {
  let verdict: AttachmentVerdict = "withheld";
  const observed = await driveRouteTurn(
    { wire: route.wire, api: route.api },
    { deltas: [REPLY], stop: route.wire === WIRE.anthropicMessages ? "end_turn" : "stop", tokensIn: 9, tokensOut: 3 },
    async (root, chatId) => {
      const connection = await wireConnection(root, {
        task: "chat",
        providerId: route.providerId,
        model: modelForWire(route.wire),
        api: route.api,
        capability: options.capability ?? TAKES_EVERY_KIND,
      });
      verdict = attachmentVerdictOf(connection, attachment.type);
      const part = mediaPart({ kind: attachment.kind, url: attachment.url, mediaType: attachment.type });
      const history: readonly ChatHistoryMessage[] =
        options.role === "assistant"
          ? [
              { role: "user", content: [{ type: "text", text: PROMPT_MARK }] },
              { role: "assistant", content: [{ type: "text", text: "assistant-said" }, part] },
              { role: "user", content: [{ type: "text", text: "and then?" }] },
            ]
          : [{ role: "user", content: [{ type: "text", text: PROMPT_MARK }, part] }];
      return toChatRequest({
        connection,
        params: {},
        systemPrompt: { static: SYSTEM_MARK, dynamic: "" },
        history,
        chatId,
        signal: new AbortController().signal,
      });
    },
  );
  return {
    seen: attachment.seen.some((mark) => JSON.stringify(observed.sent.map((request) => request.body)).includes(mark)),
    dropped: warningsOf(observed.turn.events).filter((warning) => warning.code === DROP_CODE_OF[attachment.kind]).length,
    verdict,
  };
}

forEachNonEmpty(MEDIA_ROUTES, "history attachment routes", (route) => {
  test(`${route.wire}/${route.api} (${route.dialect ?? "row default"}, ${route.providerId}): each attachment rides as the route says, or is left out and named`, async () => {
    const verdicts: { type: string; verdict: AttachmentVerdict; seen: boolean; dropped: number }[] = [];
    for (const attachment of ATTACHMENTS) {
      const turn = await observeAttachment(route, attachment);
      verdicts.push({ type: attachment.type, ...turn });
    }
    expect(verdicts).toEqual(verdicts.map(({ type, verdict }) => ({ type, verdict, seen: verdict !== "withheld", dropped: verdict === "withheld" ? 1 : 0 })));
  });
});

// A model that states no `file` input still reads a text file, as the turn's own text, and nothing else of that kind:
// the same on a user row and on an assistant row, which a history can carry.
const TEXT_ONLY_MODEL = chatCapability({ reasoning: { mode: "none", enabled: false }, input: ["text"] });
const TEXT_FILE = ATTACHMENTS[4];
const PDF_FILE = ATTACHMENTS[3];

for (const role of ["user", "assistant"] as const) {
  test(`a model with no file input reads a text file as text and loses a PDF, named, on a ${role} row`, async () => {
    const route = MEDIA_ROUTES.find((candidate) => candidate.wire === WIRE.anthropicMessages);
    if (route === undefined) {
      throw new Error("no built-in anthropic-messages route");
    }
    const options = { capability: TEXT_ONLY_MODEL, role };
    expect(await observeAttachment(route, TEXT_FILE, options)).toMatchObject({ seen: true, dropped: 0 });
    expect(await observeAttachment(route, PDF_FILE, options)).toMatchObject({ seen: false, dropped: 1 });
  });
}

// A file reference rides under the key the route's converter reads it by (`fileReferenceKeyOf`, the table that restates the
// SDK factories' provider names). A key the converter does not read leaves the file out of the body, or fails the turn.
const REFERENCE_ID = "file-witness-reference";

async function observeReference(route: MediaRoute): Promise<{ readonly key: string | null; readonly seen: boolean }> {
  let key: string | null = null;
  const observed = await driveRouteTurn(
    { wire: route.wire, api: route.api },
    { deltas: [REPLY], stop: route.wire === WIRE.anthropicMessages ? "end_turn" : "stop", tokensIn: 9, tokensOut: 3 },
    async (root, chatId) => {
      const connection = await wireConnection(root, {
        task: "chat",
        providerId: route.providerId,
        model: modelForWire(route.wire),
        api: route.api,
        capability: TAKES_EVERY_KIND,
      });
      key = fileReferenceKeyOf(connection, route.api);
      const part = { type: "file", mediaType: PDF_MIME, data: { type: "reference", reference: { [key ?? "none"]: REFERENCE_ID } } } as const;
      return toChatRequest({
        connection,
        params: {},
        systemPrompt: { static: SYSTEM_MARK, dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: PROMPT_MARK }, part] }],
        chatId,
        signal: new AbortController().signal,
      });
    },
  );
  return { key, seen: JSON.stringify(observed.sent.map((request) => request.body)).includes(REFERENCE_ID) };
}

forEachNonEmpty(MEDIA_ROUTES, "file reference routes", (route) => {
  test(`${route.wire}/${route.api} (${route.dialect ?? "row default"}, ${route.providerId}): a file reference under the route's key reaches the provider body, and a route with no key reads none`, async () => {
    const turn = await observeReference(route);
    expect(turn.seen).toBe(turn.key !== null);
  });
});
