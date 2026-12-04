// The chat task's request + result shapes. The domain builds ONE `ChatRequest` around the `Resolved<"chat">`
// the runtime handed it and calls the executor; it never sees sessions, seed frames, child env or transport
// spelling. Discriminated on `api` (the protocol axis) — never on a wire or a provider id.

import type { ChatContentPart, ChatSource, TextSignature, VariantProviderMetadata } from "@orb/contracts/chat";
import type {
  AttachmentQuality,
  BUDDY_TASK,
  BuddyStepRef,
  ChatApi,
  ChatUsage,
  ModelDeltaSink,
  NormalizedFinishReason,
  ProviderGenerationId,
  ResolvedWarning,
} from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { EffortLevel, ReasoningTagPair, ResponseCacheControl, UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import type { ZodRawShape } from "zod";
import type { ChatEvent, RateLimitSnapshot } from "./events.ts";
import type { GeneratedImage } from "./generation.ts";
import type { Resolved } from "./resolved.ts";
import type { ChatPosture } from "./side-gen.ts";

// Deliberately not kit MESSAGE_ROLES: `tool` exists only between the engine request seam and a converter;
// `system` normally rides `systemPrompt` — the ONE exception is a capability-kept mid-conversation system
// row (`turns.midConversationSystem`), delivered over each wire's own system-authority channel.
export const HISTORY_ROLES = ["user", "assistant", "tool", "system"] as const;
export type HistoryRole = (typeof HISTORY_ROLES)[number];

/** The assembly's per-row hint the hosted wires forward (§8.0): a `clearAt` on a mid-conversation system row. The
 *  converter maps it; a hint the curated row says the model does not honour is dropped with a warning. NOTE the
 *  FIRST system row is hoisted by the anthropic converter, so `wireMeta` on it is inert by construction. */
export interface WireMeta {
  readonly clearAt?: "next_user_message" | undefined;
}

/** One assembled history turn. `name` carries the per-participant label the view-builder stamped. */
export interface ChatHistoryMessage {
  readonly role: HistoryRole;
  readonly content: readonly ChatContentPart[];
  readonly name?: string | undefined;
  readonly wireMeta?: WireMeta | undefined;
  /** Part of a WITHIN-TURN tool exchange: a `tool` result the backend is about to append, or the assistant row
   *  carrying its calls. Such a row postdates the cache depth's computation, so the depth axis treats it as
   *  transparent; a STORED exchange (a prior step's call and result) is ordinary conversation and stays unflagged,
   *  because the depth was computed over it. Producers that materialize a row after the depth are computed set
   *  this; everyone else leaves it unset and the row counts. */
  readonly toolExchange?: boolean | undefined;
}

/** The tool-call part of the wire DTO: the assistant row's call, as a stored record replays it. */
type ToolCallPart = Extract<ChatContentPart, { readonly type: "tool-call" }>;

/** The transport provenance a call needs back on the next round — Gemini's thought signature, OpenRouter's reasoning
 *  details — never a public tool record. */
interface ToolCallProvenance {
  readonly thoughtSignature?: string | undefined;
  readonly openrouter?: ToolCallPart["openrouter"];
}

/** A stored call as the wire part both domains' copies carry: the ONE constructor, so the ids a result joins to and the
 *  provenance a wire needs back cannot drift between chat and the buddy loop. */
export function toolCallPart(call: Pick<ToolCallPart, "toolCallId" | "name" | "arguments">, provenance?: ToolCallProvenance | undefined): ToolCallPart {
  return {
    type: "tool-call",
    toolCallId: call.toolCallId,
    name: call.name,
    arguments: call.arguments,
    ...(provenance?.thoughtSignature === undefined ? {} : { thoughtSignature: provenance.thoughtSignature }),
    ...(provenance?.openrouter === undefined ? {} : { openrouter: provenance.openrouter }),
  };
}

/** A stored result as the wire row both domains' copies carry. `materialized` marks a row produced AFTER the cache
 *  depth was computed (chat's within-turn exchange), so the depth treats it as transparent; a stored exchange (the
 *  buddy's record) leaves it unset and the row counts. A null result — a call with no stored answer — reads as the
 *  empty text the wire has always sent. `isError` rides only when true, the wire's own shape. */
export function toolResultRow(
  result: { readonly toolCallId: ToolCallPart["toolCallId"]; readonly result: string | null; readonly isError: boolean },
  { materialized = false }: { readonly materialized?: boolean } = {},
): ChatHistoryMessage {
  return {
    role: "tool",
    ...(materialized ? { toolExchange: true } : {}),
    content: [{ type: "tool-result", toolCallId: result.toolCallId, content: result.result ?? "", ...(result.isError ? { isError: true } : {}) }],
  };
}

/** One wire-projected tool (registry → `tools[]`). `parameters` is the JSON-Schema projection cached at registration. */
export interface WireTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  /** STRICT tool-input mode: the provider constrains generation so the input ALWAYS validates,
   *  at the cost of a narrower supported schema subset. CALLER-SET, and only ever an override — what the
   *  ENDPOINT can do is `features.strictJson` (`default-on` ⇒ strict unless this says otherwise ·
   *  `declared-only` ⇒ strict only where this says so · `never` ⇒ the row has no strict mode and the ask
   *  drops loudly). Distinct from the RESPONSE-FORMAT strictness the same feature key gates: OpenAI models
   *  the two independently (`LanguageModelV4FunctionTool.strict` vs `response_format.json_schema.strict`),
   *  and every `strict` on this tree before now was the response-format one. */
  readonly strict?: boolean | undefined;
  /** Worked INPUT examples the provider shows the model alongside the schema (`input_examples` on the
   *  Anthropic wire; every other tool array carries them appended to the description, which the planner writes). A
   *  registry tool whose arguments are easy to get subtly wrong is what this is for. */
  readonly inputExamples?: readonly Record<string, unknown>[] | undefined;
}

export type ToolChoice =
  | { readonly mode: "auto" }
  | { readonly mode: "none" }
  | { readonly mode: "required" }
  | { readonly mode: "tool"; readonly name: string };

/** One assembled model-emitted call off the stream. `arguments` is the raw JSON string, parsed once inside execute. */
export type ToolCallInput = Pick<Extract<ChatContentPart, { type: "tool-call" }>, "toolCallId" | "name" | "arguments" | "thoughtSignature" | "openrouter"> & {
  /** Original UTF-16 reply position and relative tool/file part order, captured by the stream producer. */
  readonly atChars?: number;
  readonly partOrdinal?: number;
};

/** One tool a caller EXECUTES, offered backend-neutrally: the {@link WireTool} declaration every array wire
 *  sends, plus the zod raw shape that declaration was projected from. The in-process MCP projection needs the
 *  shape — the Agent SDK's `tool()` takes no JSON Schema — and it must be the SAME schema, never a re-lift of
 *  `parameters`, or the two wires would validate different argument sets for one tool. */
export interface ChatToolDefinition extends WireTool {
  readonly inputShape: ZodRawShape;
}

/** What one executed call hands back to a backend that runs the tool loop itself: the serialized result the
 *  model reads, and whether it is an error. */
export interface ChatToolExecution {
  readonly text: string;
  readonly isError: boolean;
}

/** The tools the caller executes this turn. `execute` runs ONE model-emitted call and is invoked only by a
 *  backend that owns the tool loop (the Agent SDK); an array wire returns its calls on
 *  {@link ChatResult.toolCalls} with `finishReason: "tool"` and the CALLER's loop runs them. So the caller keeps
 *  every decision about what happens after a call, whichever side drives the loop. */
export interface ChatToolOffer {
  readonly definitions: readonly ChatToolDefinition[];
  readonly execute: (call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">) => Promise<ChatToolExecution>;
  /** The round ceiling a backend that owns the loop enforces. A caller-owned loop enforces its own. */
  readonly turnLimit: number;
  /** Asked by a backend that owns the loop after each round of calls: `null` runs another round, and a reason ends
   *  the turn there with the reply and usage it has. The reason reaches no output: the Agent SDK's runtime shows it to
   *  nobody, so a caller that shows why it stopped keeps the reason itself. A caller-owned loop never asks; it decides
   *  between rounds itself. */
  readonly afterRound?: (() => Promise<string | null>) | undefined;
}

/** The tools offered on one chat turn, in their two classes. Both absent ⇒ a tool-less turn, byte-identical to a
 *  request with no tool field at all. */
export interface ChatTurnTools {
  readonly offer?: ChatToolOffer | undefined;
  /** TERMINAL tools (D112 R1): declared on the completion, never executed; the co-emitted calls come back on
   *  {@link ChatResult.toolCalls}. */
  readonly terminal?: readonly WireTool[] | undefined;
}

/** The content a seed frame may carry — DERIVED from `ChatContentPart`, never re-spelled. Media is excluded
 *  (the agent-sdk seed has no image channel); the tool-exchange parts ride as STRUCTURE. */
export type AgentSeedBlock = Extract<ChatContentPart, { type: "text" | "tool-call" | "tool-result" }>;

/** The model's own thinking as a content part — DERIVED from `ChatContentPart`, never re-spelled. The turn
 *  produces these (`ChatResult.reasoningParts`), the record persists them, and the assembly materializes
 *  them back onto the assistant row so the next leg of a tool loop replays verified reasoning. */
export type ReasoningContentPart = Extract<ChatContentPart, { type: "reasoning" }>;

export interface AgentSeedTurn {
  readonly role: Exclude<MessageRole, "system">;
  readonly content: readonly AgentSeedBlock[];
}

/** How a multi-row prompt tail joins into the one `prompt` string an agent-sdk turn sends. */
export const AGENT_PROMPT_TAIL_JOINER = "\n\n";

/** THE CONTINUATION STUB — the one `prompt` an agent-sdk turn sends when the transcript has no trailing USER
 *  row. Host-authored, session-only, never persisted; it carries NO role label so content cannot imitate a
 *  turn boundary. */
export const AGENT_CONTINUATION_PROMPT_STUB = "*The scene continues.*";

/** The resolved attribution of one completed call, without credential or transport secrets. */
export type GenerationObservationSource = Pick<Resolved<"chat">, "ownerId" | "connectionId" | "providerId" | "model" | "wire">;

/** Awaited after provider completion, before result decoding or refusal. */
export type GenerationObservationCallback = (result: ChatResult, source: GenerationObservationSource) => Promise<void>;

/** A durable producer failed after paid completion; consumer fallback must not purchase another result. */
export class GenerationObservationPersistenceError extends Error {
  constructor(message: string, options: Required<Pick<ErrorOptions, "cause">>) {
    super(message, options);
    this.name = "GenerationObservationPersistenceError";
  }
}

/** The tasks a chat turn runs for: the chat role and the buddy role (D364). */
export type ChatTurnTask = "chat" | typeof BUDDY_TASK;

export interface ChatRequestBase {
  readonly responseCache?: ResponseCacheControl | undefined;
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  readonly attachmentQuality?: AttachmentQuality | undefined;
  /** A chat turn, or a buddy loop step on the buddy role. The executor funds the turn as the connection's own task, so
   *  a buddy step on a row without background consent runs nothing. */
  readonly connection: Resolved<ChatTurnTask>;
  /** The buddy build step this turn runs for; absent on a chat turn, which has a `chatId` instead. Every backend stamps
   *  it on the wire capture, so a build's request carries the same ref its own trace record does. */
  readonly buddyStep?: BuddyStepRef | undefined;
  readonly params: UserIntent;
  /** How the turn's reasoning resolves ({@link ChatPosture}); absent is a delivered chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** Split system prompt: a stable static prefix + a volatile dynamic tail (cache placement). */
  readonly systemPrompt: { readonly static: string; readonly dynamic: string };
  readonly signal: AbortSignal;
  readonly onEvent?: ((event: ChatEvent) => void) | undefined;
}

/** Delta delivery is a plain sink: the caller's callback receives each `ModelDelta` the backend generates, and a
 *  caller with no sink passes none. The chat room's correlation key rides beside it, never inside the chunk — the ONE
 *  bus emit site that knows the room stamps it (`ChatDeltaEvent`) — so a turn with no room in it (a buddy build step)
 *  streams the same text a chat turn does. `chatId` stays on the request for wire capture and agent-sdk session
 *  lineage. */
export interface ChatDeltaSubscription {
  readonly chatId?: ChatId | undefined;
  readonly onDelta?: ModelDeltaSink | undefined;
}

type ChatRequestCommon = ChatRequestBase & ChatDeltaSubscription;

/** The array-shaped wires share one arm body: an assembled history + the OpenAI-spec tool channel. */
type HistoryChatRequest = ChatRequestCommon & {
  readonly history: readonly ChatHistoryMessage[];
  readonly tools?: readonly WireTool[] | undefined;
  readonly toolChoice?: ToolChoice | undefined;
  readonly responseFormat?: ResponseFormat | undefined;
  /** The assembly's rolling-history cache depth (`computeHistoryBreakpoint`, in ROLE SWITCHES from the end);
   *  the backend's placer turns it into the `d`/`d+2` breakpoint pair when the capability says
   *  `explicitPromptCache`. Absent ⇒ only the static system block (and any `wireMeta.cacheBreakpoint`) caches. */
  readonly cacheBreakpointDepth?: number | undefined;
  /** The preset's inline-reasoning tag pair (`reasoningParse`), present only when the user has AUTO-PARSE
   *  ON. The openai-compat transport turns an XML-shaped pair into `extractReasoningMiddleware` so the split
   *  happens at STREAM time (the F-table "Adopt" row); every other shape, and every other wire, leaves the
   *  engine's post-hoc split to do it. Absent ⇒ no inline split is wanted at all. */
  readonly reasoningTags?: ReasoningTagPair | undefined;
  /** `tools` carries TERMINAL declarations (D112 R1), so the turn must co-emit prose and state calls. */
  readonly terminalToolsAttached?: boolean | undefined;
  /** The authored chain of thought (`prefillReasoning`) the model continues FROM: rule 5a (`body.ts`) stamps it
   *  on the `prefix-flag` continue row beside the flag, and the model treats it as its own reasoning. Dropped
   *  with `prefill_reasoning_dropped` on a turn that stamps no continue row; routes without a continuation
   *  never carry it. Measured on the `prefix-flag` row: `docs/law/deepseek-api-surface.md`. */
  readonly prefillReasoning?: string | undefined;
  /** The names of the room's characters and its user, which a server's word list must leave alone
   *  (`features.slopList` rides them as the proxy's allow list). Absent ⇒ none known. */
  readonly speakerNames?: readonly string[] | undefined;
};

/**
 * The discriminated input every backend consumes:
 *   - `agent-sdk` — a single prompt string (history is implicit in the resumed session) + the seed.
 *   - `chat-completions` / `anthropic-messages` — an assembled history array.
 */
export type ChatRequest =
  | (ChatRequestCommon & {
      readonly api: "agent-sdk";
      readonly prompt: string;
      /** Images on the prompt's user turn, as URLs or data URLs; they ride beside the prompt text. Absent ⇒ none. */
      readonly promptImages?: readonly string[] | undefined;
      /** The system rows below the history (a depth-0 system injection the capability kept), lifted off the
       *  transcript. The runner delivers them beside the prompt through the `UserPromptSubmit` hook, their own
       *  position. Absent ⇒ none. */
      readonly tailSystem?: string | undefined;
      /** Model-visible transcript before this turn, for canon-derived session seeding (D8). */
      readonly seed?: readonly AgentSeedTurn[] | undefined;
      /** The in-process MCP tool server — the STATEFUL wire's tool channel; absent ⇒ the tool-less base. */
      readonly toolServer?: unknown;
      readonly toolTurnLimit?: number | undefined;
      /** The offer's {@link ChatToolOffer.afterRound}, asked after each round the runtime runs. */
      readonly toolRoundGate?: ChatToolOffer["afterRound"];
      readonly responseFormat?: ResponseFormat | undefined;
      /** TERMINAL tools (D112 R1): declared on THIS completion, denied at `PreToolUse`, the co-emitted calls
       *  handed back on {@link ChatResult.toolCalls}. */
      readonly terminalTools?: readonly WireTool[] | undefined;
      /** Rides here ONLY so the runner can name its own drop: the SDK owns the prompt and its wire expresses
       *  no continuation row, so a stated seed can never land. Dropped with `prefill_reasoning_dropped`. */
      readonly prefillReasoning?: string | undefined;
      /** These ride ONLY so the runner names their drop (`backends/wire/chat-request-witness.ts`): the runtime places
       *  its own cache markers and carries no slop list for the names to be exempted from. */
      readonly cacheBreakpointDepth?: number | undefined;
      readonly speakerNames?: readonly string[] | undefined;
    })
  | (HistoryChatRequest & { readonly api: Exclude<ChatApi, "agent-sdk"> });

/**
 * The BACKEND-NEUTRAL chat turn: one shape whatever the connection's wire, projected onto the {@link ChatRequest}
 * arm that wire reads by `toChatRequest` (`roles/chat-request.ts`). The history is always an array and the tools
 * are always {@link ChatTurnTools}; how either reaches a backend — seed frames and a prompt, an MCP server, a
 * `tools[]` array — is this package's decision, so a caller never branches on a backend. The array-wire knobs
 * (`cacheBreakpointDepth`, `reasoningTags`) ride here and a backend with no slot for them drops them.
 */
export type ChatTurnInput = ChatRequestCommon & {
  readonly history: readonly ChatHistoryMessage[];
  readonly tools?: ChatTurnTools | undefined;
  readonly responseFormat?: ResponseFormat | undefined;
  readonly cacheBreakpointDepth?: number | undefined;
  readonly reasoningTags?: ReasoningTagPair | undefined;
  /** The authored chain of thought (see the {@link HistoryChatRequest} field of the same name). The
   *  array-wire arms stamp it on the continue row; every other backend drops it with its own notice. */
  readonly prefillReasoning?: string | undefined;
  /** The room's character and user names (see the {@link HistoryChatRequest} field of the same name). */
  readonly speakerNames?: readonly string[] | undefined;
};

/**
 * A one-shot SCHEMA-CONSTRAINED generation on a CHAT connection, whatever its wire: the caller hands over the two
 * prompts and the response format, and `runStructuredChat` (`roles/chat-rounds.ts`) runs it as one side-generation
 * chat turn. The format passes through untouched — the backend plans how it rides.
 */
export interface StructuredChatInput {
  readonly connection: Resolved<"chat">;
  /** The wire-capture correlation key; only the backends whose request carries a chat id stamp it. */
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly responseFormat: ResponseFormat;
  readonly signal: AbortSignal;
}

/**
 * A state-only TOOL ROUND on a CHAT connection: one request whose model MUST answer with tool calls
 * (`toolChoice: required`), no prose expected. `toForcedToolRoundRequest` (`roles/chat-rounds.ts`) projects it; a
 * backend with no wire `tools[]` cannot carry it, which `carriesForcedToolRound` answers before the caller builds one.
 */
export interface ForcedToolRoundInput {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  readonly connection: Resolved<"chat">;
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly history: readonly ChatHistoryMessage[];
  readonly tools: readonly WireTool[];
  readonly signal: AbortSignal;
}

export type AgentSdkChatRequest = ChatRequest & { readonly api: "agent-sdk" };
export type OpenAiCompatChatRequest = ChatRequest & { readonly api: "chat-completions" };
/** The `/responses` protocol arm of the same wire (`responses.ts` is its runner). */
export type ResponsesChatRequest = ChatRequest & { readonly api: "responses" };
export type GoogleChatRequest = ChatRequest & { readonly api: "google-generative-ai" };
export type AnthropicChatRequest = ChatRequest & { readonly api: "anthropic-messages" };

/** The per-wire raw → normalized fold. `other` is a NAMED arm for a recognised-but-unclassified value; an
 *  unrecognised non-empty string ALSO lands on `other`, and the raw string rides `stopReason` beside it. */
const FINISH_REASON_MAP: ReadonlyMap<string, NormalizedFinishReason> = new Map<string, NormalizedFinishReason>([
  ["end_turn", "stop"],
  ["stop", "stop"],
  ["stop_sequence", "stop"],
  ["completed", "stop"],
  ["max_tokens", "length"],
  ["length", "length"],
  ["max_output_tokens", "length"],
  ["model_context_window_exceeded", "length"],
  ["prompt_too_long", "length"],
  ["budget_exhausted", "length"],
  ["content_filter", "filter"],
  ["refusal", "filter"],
  ["tool_use", "tool"],
  ["tool_calls", "tool"],
  ["function_call", "tool"],
  // The Vercel V4 vocabulary (`LanguageModelV4FinishReason`).
  ["tool-calls", "tool"],
  ["content-filter", "filter"],
  ["error", "other"],
  ["other", "other"],
  ["unknown", "other"],
]);

export function normalizeFinishReason(raw: string | null | undefined): NormalizedFinishReason | null {
  if (raw === null || raw === undefined || raw === "") {
    return null;
  }
  return FINISH_REASON_MAP.get(raw.toLowerCase()) ?? "other";
}

/** The authored chain of thought (`prefillReasoning`) has no channel on a wire without a continue row: the
 *  seed can only ride a row the model is told to extend. One home for the drop, read by every runner whose
 *  protocol models no continuation — a stated seed never vanishes silently. */
export function prefillSeedDrop(channel: string, route: string): ResolvedWarning {
  return {
    code: WARNING_CODE.prefillReasoningDropped,
    message: `prefill reasoning dropped: ${channel} on ${route} has no continue row to seed`,
  };
}

/** "How full is my context window" after one turn — present only when the backend supports the control call. */
export interface ContextUsage {
  readonly totalTokens: number;
  readonly maxTokens: number;
  readonly percentage: number;
  readonly model: string;
}

/** The result every chat backend returns. No session id — the session is backend-internal. */
export interface ChatResult {
  readonly reply: string;
  readonly textSignatures?: readonly TextSignature[] | undefined;
  /** The web sources the model cited this turn, in arrival order and WITHOUT deduplication — one URL cited for
   *  two spans is two facts, and a consumer that wants a distinct URL set collapses it itself.
   *
   *  ONE OFFSET FRAME, TWO ARRIVAL FORMS: a source part (OpenRouter's `url_citation` annotations) and a text
   *  block's `citations` (Anthropic's `text-end`) both land here, and every entry's `atChars`/`endChars` are
   *  offsets into {@link reply} — the fold adds the block's own arrival point, so a reader never has to know
   *  which wire produced an entry. Absent when the turn cited nothing. */
  readonly sources?: readonly ChatSource[] | undefined;
  readonly toolCalls?: readonly ToolCallInput[] | undefined;
  readonly reasoning: string;
  /** The model's thinking as REPLAYABLE parts, in stream order, each carrying the wire's own opaque
   *  provenance (Anthropic signature / redacted payload, OpenRouter `reasoning_details`). Distinct from
   *  `reasoning`, which is the rendered prose: these are what a tool loop must hand back. Absent on the
   *  wires that surface no per-part provenance. */
  readonly reasoningParts?: readonly ReasoningContentPart[] | undefined;
  /** True when the model reasoned but the trace was withheld — a REAL redacted block, never inferred from
   *  "no text but some reasoning tokens" (that shape is also an adaptive model with display off). */
  readonly reasoningRedacted: boolean;
  /** The raw upstream stop word — declared-opaque provenance for `finishReason`. */
  readonly stopReason: string | null;
  readonly terminalReason: string | null;
  readonly finishReason: NormalizedFinishReason | null;
  readonly ttftMs: number | null;
  readonly durationApiMs: number | null;
  /** Non-null when transient API errors occurred but retries recovered the turn. */
  readonly apiErrorStatus: number | null;
  readonly numTurns: number;
  /** The provider's response id for this generation — OpenRouter's `gen-…` (the cost-settlement key), Anthropic's
   *  `msg_…` (the support handle); null where a wire reports none (agent-sdk). Opaque provenance (§5.3c class 4). */
  readonly generationId?: ProviderGenerationId | null | undefined;
  /** The vendor's per-generation `system_fingerprint` — the backend's own model-mix identity for this
   *  generation, read off the raw body where the SDK's schema does not model it. `null` where the wire reports
   *  none or the route models no such field; absent on a backend that never reads one (agent-sdk). Opaque
   *  provenance (§5.3c class 4): recorded, never compared. */
  readonly systemFingerprint?: string | null | undefined;
  /** The reasoning effort the wire ACTUALLY CARRIED, in the preset's 7-member vocabulary (the `reasoning_effort`
   *  column's CHECK): `"none"` when the transport spelled thinking OFF, the wire word when it spelled a level,
   *  `null` when it spelled no effort field at all (a row with `features.effort: "none"`, a budget-mode turn, an
   *  SDK vocabulary drop, a mandatory-reasoning replay) — the model then reasoned at ITS default, which we do not
   *  know. The REQUESTED intent stays in `params`; this field is what the record stores.
   *  Read back from the options the transport built, never recomputed from the knobs. */
  readonly appliedEffort: EffortLevel | null;
  readonly usage: ChatUsage;
  /** Wire-opaque facts the normalized core cannot carry (the 5m/1h cache-creation split, warm-spare, the
   *  OpenRouter upstream vendor + its pre-fee charge) — ALREADY NARROWED to the closed per-provider union
   *  `message_variants.metadata.providerMetadata` stores (§5.3c class 3).
   *
   *  WHY THE NARROW HAPPENS HERE AND NOT AT THE CONSUMER: the SDK's bag is `Record<string, unknown>` keyed
   *  by the vendor's own name, and only the BACKEND knows which keys that vendor spells. Typing this field
   *  as the bag would push per-provider shape knowledge up into the server's compose seam — the exact
   *  inversion `Tier-3b-Providers` forbids in the other direction — and would leave an open bag crossing a
   *  package boundary with a closed union sitting one hop away.
   *  So the untyped bag never leaves `backends/**`: `backends/wire/provider-metadata.ts` is its ONE reader,
   *  and what crosses this contract is a value a reader narrows by `provider` or does not compile. */
  readonly providerMetadata?: VariantProviderMetadata | undefined;
  /** Inline reply pictures (§6.7) — a chat model whose `output.modalities ∋ image` answered with them. */
  readonly images?: readonly GeneratedImage[] | undefined;
  readonly contextUsage?: ContextUsage | undefined;
  readonly events: readonly ChatEvent[];
  readonly rateLimit: RateLimitSnapshot | null;
}
