// @orb/contracts/chat/messages — the D26 message/variant wire contract: `messages` is a pure SLOT
// (identity + attribution + selection ONLY), ALL content/economics live on `message_variants`, and
// `MessageView` is the slot joined with its SELECTED variant. Also the per-variant tool-call records (D48)
// and the runtime variable-delta wire (D46) parsed at the DB read seam. A swipe APPENDs a variant + flips a
// pointer (never a content copy); attribution is slot-level (a swipe never changes the voiced speaker).

import type { Branded, CharacterId, ChatId, ChatTurnId, MessageId, MessageVariantId, ModelId, PersonaId, UserConnectionId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import type { MacroFreeze, VarOp } from "@orb/kit/macro";
import type { MessageKind } from "@orb/kit/message-author";
import type { MessageRole } from "@orb/kit/message-role";
import { z } from "zod";
import type { NormalizedFinishReason } from "../inference/finish-reasons.ts";
import { normalizedFinishReasonSchema } from "../inference/finish-reasons.ts";
import type { ProviderId } from "../inference/provider-id.ts";
import { providerIdSchema } from "../inference/provider-id.ts";
import type { ReasoningItemOrigin, RouteOrigin } from "../inference/route-key.ts";
import { reasoningItemOriginSchema, routeOriginSchema } from "../inference/route-key.ts";
import type { ProviderGenerationId, TokenDetails, UnpricedReason } from "../inference/usage.ts";
import {
  isNotionalWire,
  modalityTokensSchema,
  providerGenerationIdSchema,
  storedGenerationUsageLegSchema,
  tokenUsageSchema,
  unpricedReasonSchema,
} from "../inference/usage.ts";
import type { Wire } from "../inference/wires.ts";
import { WIRE } from "../inference/wires.ts";
import type { WordCutCounts } from "../word-lists/index.ts";
import { wordCutCountsOf, wordCutCountsSchema, wordCutSchema } from "../word-lists/index.ts";
import { messageKindSchema, messageRoleSchema } from "./participants.ts";
import type { TokenProvenance } from "./token-provenance.ts";
import { tokenProvenanceSchema } from "./token-provenance.ts";

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════
// THE MESSAGE / VARIANT WIRE CONTRACT (D26) — `messages` is a pure SLOT; ALL content/economics live on
// `message_variants`. `MessageView` is the slot joined with its SELECTED variant.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════

const SEQ_MIN = 0;

/** WHY a `message_assets` link exists: `attached` = a user turn's upload;
 *  `illustration` = a narrator `/imagine` post; `generated-post` = a caller-authored generated-picture post;
 *  `inline-reply` = a picture the model itself emitted mid-turn — the ONLY origin the wire-history
 *  projection sends back as an assistant image part. `assets.kind` (`attachment` vs `generated`) cannot
 *  separate these three generated-image placements; this per-LINK column is the reason it exists. NOT NULL,
 *  no default — every writer stamps it. */
export const MESSAGE_ASSET_ORIGINS = ["attached", "illustration", "generated-post", "inline-reply"] as const;
export type MessageAssetOrigin = (typeof MESSAGE_ASSET_ORIGINS)[number];

/** The ONE origin `substrate/wire-history` rides back to the model as an assistant image part —
 *  named because three sites must agree on it exactly: the commit that STAMPS it (the turn's inline-reply
 *  asset rows), the loader that reads the origin set, and the predicate that admits it. A fourth spelling of
 *  the literal is how a fence silently widens to every assistant-row asset. */
export const INLINE_REPLY_ORIGIN: MessageAssetOrigin = "inline-reply";

/** The role a reply's cue went out in (`message_variants.cue_role`): a user row, or a system row that clears at the
 *  next user message. A prefix-bound carry replays the stored role, never a role re-derived from today's settings
 *  (D262). */
export const CUE_ROLES = ["user", "turn-scoped-system"] as const;
export type CueRole = (typeof CUE_ROLES)[number];

/** Whether a variant ever carried a connection id. The provenance survives the FK's SET NULL, so
 *  `recorded` + null is a proven deleted connection while `unrecorded` + null is an honest missing record. */
export const CONNECTION_ATTRIBUTION_PROVENANCES = ["recorded", "unrecorded"] as const;
export type ConnectionAttributionProvenance = (typeof CONNECTION_ATTRIBUTION_PROVENANCES)[number];
const connectionAttributionProvenanceSchema = z.enum(CONNECTION_ATTRIBUTION_PROVENANCES) satisfies z.ZodType<ConnectionAttributionProvenance>;

/** The `listMessages` page CEILING, enforced at the transport trust boundary (the `CHAT_LIST_MAX_LIMIT` /
 *  `character.list` precedent). An unclamped `limit` is an unbounded SQL `.limit()` DoS surface; an over-bound
 *  ask is refused as BAD_REQUEST. The same 100 the domain DoS backstop (`read.ts` `Math.min`, for internal
 *  callers) references, homed HERE so the wire ceiling and the backstop never drift. */
export const CHAT_MESSAGE_LIST_MAX_LIMIT = 100;

/** The most characters (UTF-16 code units, `String.length`) one stored variant's content or reasoning may hold.
 *  Every canon writer refuses a longer text with {@link MESSAGE_TOO_LONG_OP_CODE} and never truncates it.
 *
 *  @remarks Sized from the owner's library of 101,434 variants: the largest content is 264,216 characters, the
 *  99.9th percentile 15,071, the median 2,298, the largest AI reply 66,889 and the largest reasoning 20,517. Every
 *  row over 50,000 is a user message in an imported SillyTavern chat. A real row over the cap moves this number;
 *  it never shortens the row. */
export const MESSAGE_TEXT_MAX_CHARS = 4_000_000;
/** The `message_variants` columns, by their drizzle names, that {@link MESSAGE_TEXT_MAX_CHARS} caps. The canon writers
 *  check each one, and `orb/canon-text-write` refuses a write of one outside them. */
export const MESSAGE_TEXT_CAPPED_COLUMNS = [
  "content",
  "rawContent",
  "reasoning",
  "preContinueContent",
  "preContinueReasoning",
  "lastContinuationContent",
  "lastContinuationReasoning",
] as const;
/** The longest file name a sent attachment is named by in the transcript and to the model. */
export const ATTACHMENT_NAME_MAX_CHARS = 200;
/** The alt a sent attachment carries when no file name came with it: the transcript names it by its kind instead. */
export const ATTACHMENT_FALLBACK_ALT = "attachment";

/** The `DomainOperationError.code` a canon write refuses an over-{@link MESSAGE_TEXT_MAX_CHARS} text with; the
 *  server's `CHAT_OP_CODES.messageTooLong` derives this literal. */
export const MESSAGE_TOO_LONG_OP_CODE = "message_too_long" as const;

/** The `DomainOperationError.code` a send or commit refuses with when the macro pass over its draft exceeds the
 *  macro engine's byte budget, which would otherwise render the typed text as empty; the server's
 *  `CHAT_OP_CODES.messageMacroBudget` derives this literal. */
export const MESSAGE_MACRO_BUDGET_OP_CODE = "message_macro_budget" as const;

/** The PER-WIRE opaque provenance a `reasoning` part carries so the next leg of a tool loop — or a
 *  `carryReasoning: "conversation"` replay of a prior turn — can hand the model back its own verified
 *  thinking. CLOSED by wire, never an open bag: each arm is exactly what that provider's SDK reads off a
 *  replayed reasoning part, spelled in the provider's own vocabulary.
 *
 *  • `anthropic` — `signature` on a normal thinking block, `redactedData` on a redacted one
 *    (`@ai-sdk/anthropic` emits them on `reasoning-delta` / `reasoning-start` respectively and requires one
 *    of the two back, else it drops the block with a warning).
 *  • `openai` — a Responses reasoning item: its `itemId`, which groups the item's summary blocks back into one
 *    item, and the `encryptedContent` the vendor returned for it, which rides the last block of the item. With nothing
 *    kept on the vendor's side, the encrypted content is the whole replay. `origin` is the route that produced it: the
 *    item goes back only to a route of the same origin.
 *  • `openrouter` — the whole `reasoning_details` list verbatim. It is provider-shaped JSON (Anthropic
 *    signatures, Gemini thought signatures, OpenAI encrypted reasoning) that OUR layer never interprets: the
 *    OR provider re-validates it and strips entries whose signature is missing, so round-tripping the exact
 *    bytes is the whole contract. `JsonValue` (not `unknown`) keeps it serializable and re-parsable.
 *
 *  HOMED HERE, beside the variant DTO whose `reasoning_parts` column persists them: this module also owns
 *  {@link chatReasoningPartSchema}, the read seam for that column. This is the RECORD shape; the prompt part a
 *  tool loop replays is the AI SDK's reasoning part, built from it by `reasoningPart` in the inference contract.
 *
 *  DELIBERATELY NOT ON `MessageView`: the parts are HOST-SIDE replay material, not a render surface, and a
 *  signature / encrypted-reasoning blob has no business crossing to a browser. The assembly reads them
 *  through the engine's own `loadReasoningParts` op instead. */
export interface ReasoningPartMeta {
  readonly google?: { readonly thoughtSignature: string } | undefined;
  readonly anthropic?: { readonly signature?: string | undefined; readonly redactedData?: string | undefined } | undefined;
  readonly openrouter?: { readonly reasoningDetails: readonly JsonValue[] } | undefined;
  readonly openai?:
    | { readonly itemId: ResponsesItemId; readonly encryptedContent?: string | undefined; readonly origin?: ReasoningItemOrigin | undefined }
    | undefined;
}

/** The id a Responses vendor gave one output item (`rs_…`): opaque, and never one of ours. */
export const responsesItemIdSchema = brandedId("ResponsesItemId");
export type ResponsesItemId = z.infer<typeof responsesItemIdSchema>;

/** The tag on a stored thinking block that carries no vendor provenance: text a route streamed bare, kept only
 *  because the model that wrote it takes plain text back. A route that replays only signed thinking refuses a part
 *  with this tag by name, never by a missing `meta`. */
export const PLAIN_REASONING_PROVENANCE = "plain" as const;

/** The model's own THINKING as one stored block, the record a replayed reasoning part is built from. Content, not
 *  display: the rendered reasoning a user reads is the variant's `reasoning` string. `text` may be EMPTY — a
 *  redacted thinking block is provenance only. */
export interface ChatReasoningPart {
  readonly type: "reasoning";
  readonly text: string;
  readonly meta?: ReasoningPartMeta | undefined;
  readonly provenance?: typeof PLAIN_REASONING_PROVENANCE | undefined;
}

// Strip mode: also reads stored rows.
/** The PARSE-ON-READ seam for `message_variants.reasoning_parts` (the `toolCalls` / `variableDelta` idiom — a
 *  malformed or absent blob degrades, never throws and never a drizzle `$type` cast). The provenance bodies
 *  stay `jsonValueSchema`-shaped: this layer re-serialises the provider's own bytes and never interprets
 *  them, so tightening them here would only invent a schema the provider does not owe us. */
export const chatReasoningPartSchema = z
  .object({
    type: z.literal("reasoning"),
    text: z.string(),
    meta: z
      .object({
        google: z.object({ thoughtSignature: z.string() }).strip().optional(),
        anthropic: z.object({ signature: z.string().optional(), redactedData: z.string().optional() }).strip().optional(),
        openrouter: z
          .object({ reasoningDetails: z.array(jsonValueSchema).transform((details): readonly JsonValue[] => details) })
          .strip()
          .optional(),
        openai: z
          .object({ itemId: responsesItemIdSchema, encryptedContent: z.string().optional(), origin: reasoningItemOriginSchema.optional() })
          .strip()
          .optional(),
      })
      .strip()
      .optional(),
    provenance: z.literal(PLAIN_REASONING_PROVENANCE).optional(),
  })
  .strip() satisfies z.ZodType<ChatReasoningPart>;

/** THE ONE SPELLING of the `message_variants.metadata` key carrying a generation's REASONING TIME in ms.
 *
 *  The column is closed onto {@link variantMetadataSchema}, so the type binds its writers to its readers and
 *  this constant is the key's one spelling: the live turn's writer
 *  (`domain/chat/engine/engine.ts`) and the live stats mirror (`domain/chat/substrate/stats-delta.ts`) both
 *  spell it from here. DECLARED LIMIT: the two SQL readers in `domain/stats/persistence/rebuild-from-canon.ts`
 *  address it as a JSON PATH inside a `sql` template, where an interpolated value would bind as a
 *  PARAMETER rather than a path literal — those two sites cite this constant in a comment instead. */
export const VARIANT_METADATA_REASONING_MS_KEY = "reasoning_duration";

/** THE ONE SPELLING of the `message_variants.metadata` key carrying SillyTavern's `extra.token_count` — the
 *  count of the ROW'S OWN TEXT (not an API usage split), which only the ST import writes and only
 *  `domain/import`'s token-usage backfill reads (`substrate/token-usage.ts`
 *  `recordedTokenCountFromMetadata`). It is a DECLARED key of this sidecar rather than foreign residue for
 *  exactly that reason: it has a named live reader, so closing the column has to bind that reader too or the
 *  backfill silently degrades every `exactRecovered` row to `estimated`. */
export const VARIANT_METADATA_TOKEN_COUNT_KEY = "token_count";

/** THE ONE SPELLING of the `message_variants.metadata` key carrying a generation's vendor FINGERPRINT (the
 *  OpenAI-compatible `system_fingerprint`): the backend's own model-mix identity for that generation, which the
 *  normalized usage core cannot express and no `message_variants` column holds. An operator reads it to tell a
 *  reloaded backend from a stable one across a room's turns, and the turn's `provider.finish` span attribute
 *  reports the same value live. A TOP-LEVEL key rather than a {@link variantProviderMetadataSchema} field: every
 *  wire that reports one spells it the same. Absent when the wire reports none — never an empty string standing in for one. */
export const VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY = "system_fingerprint";

/** THE ONE SPELLING of the `message_variants.metadata` key marking that the provider redacted the reply's reasoning
 *  (`ChatResult.reasoningRedacted`). Present only when true. The replay parts that hold the redacted payload never
 *  cross to a client, and the subscription wire keeps none, so this flag is the only record the view can read. */
export const VARIANT_METADATA_REASONING_REDACTED_KEY = "reasoning_redacted";

/** The provider states a generation answered under a rate limit: warned or rejected, never a plain allowance. */
const MESSAGE_RATE_LIMIT_STATUSES = ["allowed_warning", "rejected"] as const;
export type MessageRateLimitStatus = (typeof MESSAGE_RATE_LIMIT_STATUSES)[number];

/** What a reader needs of the provider's rate-limit snapshot on one reply: how close or how far over the limit the
 *  reply ran, and when the window resets (epoch ms; null when the provider reported no reset). */
export interface MessageRateLimit {
  status: MessageRateLimitStatus;
  resetsAt: number | null;
}
const messageRateLimitSchema = z
  .object({ status: z.enum(MESSAGE_RATE_LIMIT_STATUSES), resetsAt: z.number().nullable() })
  .strip() satisfies z.ZodType<MessageRateLimit>;

/** THE ONE SPELLING of the `message_variants.metadata` key carrying that snapshot. A top-level key, like the vendor
 *  fingerprint beside it, because every wire that reports a limit spells it the same and no provider arm owns it.
 *  Written only for a warned or rejected reply; absent otherwise. */
export const VARIANT_METADATA_RATE_LIMIT_KEY = "rate_limit";

/** THE ONE SPELLING of the `message_variants.metadata` key the chat engine writes when it continues a reply whose call
 *  stopped on the output cap, so the continued variant keeps that fact after the continue's own sidecar replaces the
 *  stopped call's. A top-level key because the continue is the domain's, not a wire's. Absent when no call stopped on
 *  the cap; its value says which body ran past it ({@link OUTPUT_CAP_REACH}). */
export const VARIANT_METADATA_OUTPUT_CAP_KEY = "output_cap_reached";

/** Which body ran past the output cap. `carried`: the body before the last continue already had, so the fact survives
 *  an undo of that continue. `lastContinue`: only the last continue did, so the fact holds while that continue stands
 *  and clears while it is undone, the way a revert brings it back. */
export const OUTPUT_CAP_REACH = { carried: "carried", lastContinue: "last-continue" } as const;

const modalitySplitSchema = z.strictObject({ input: z.array(modalityTokensSchema).readonly(), output: z.array(modalityTokensSchema).readonly() });
/** {@link TokenDetails} as a view states it: both sides present, so a reader never tells an absent side from an empty one. */
export type ModalitySplit = z.infer<typeof modalitySplitSchema>;

/** The view's split of a stored {@link TokenDetails}. */
export function modalitySplitOf(details: TokenDetails | null): ModalitySplit | null {
  return details === null ? null : { input: details.input ?? [], output: details.output ?? [] };
}

/** How full the session's context window was after a turn, as the Claude runtime itself reported it. */
const reportedContextFillSchema = z.strictObject({ used: z.int().nonnegative(), window: z.int().positive() });
export type ReportedContextFill = z.infer<typeof reportedContextFillSchema>;

/** The closed list of response headers a provider names its request id in: Anthropic's `request-id`, and the
 *  `x-request-id` OpenAI and the servers that copy its API send. A header outside the list is never stored. */
export const REQUEST_ID_HEADERS = ["request-id", "x-request-id"] as const;

/** The request ids one response named, keyed by the header that carried each. Stored in `message_variants.request_ids`. */
export const requestIdsSchema = z.partialRecord(z.enum(REQUEST_ID_HEADERS), z.string().min(1));
export type RequestIds = z.infer<typeof requestIdsSchema>;

const tokenAlternativeSchema = z.strictObject({ token: z.string(), logprob: z.number() });

/** One reply token as the vendor scored it: its own logprob and the most likely alternatives, best first. Stored in
 *  `message_variants.logprobs` as the reply's tokens in order. */
export const tokenLogprobSchema = z.strictObject({ token: z.string(), logprob: z.number(), top: z.array(tokenAlternativeSchema).readonly() });
export type TokenLogprob = z.infer<typeof tokenLogprobSchema>;

/** What a wire hands back beside a reply that no arm field models: the vendor's metadata bag and the raw usage frame,
 *  kept whole as received. Opaque by declaration: stored and re-parsed, never read by key. */
const unmodelledProviderFactsSchema = z.object({ metadata: jsonValueSchema.optional(), usage: jsonValueSchema.optional() }).strip();

// The `wire` of the sidecar arm whose wire the record cannot name.
const UNKNOWN_SIDECAR_WIRE = "unknown";

// Strip mode: also reads stored rows and upstream responses.
/** The per-generation sidecar a variant carries, one arm per WIRE (`message_variants.provider` already names who served
 *  it): typed fields for what a reader names, and `raw` for what the wire reported that no field models, so the record
 *  keeps the same facts for a hosted provider and a local server.
 *
 *  WHAT MAY BE A TYPED FIELD: only a fact the normalized core cannot carry. A value the same `message_variants` row
 *  stores in a COLUMN (cache read and write totals, the generation id, the turn cost) is never a field here, or the two
 *  drift.
 *
 *  The `unknown` arm holds a sidecar whose wire the record cannot name, kept whole as `raw`; only the migration that
 *  re-keyed the stored arms by wire writes it, and a reader shows no wire facts for it. */
const variantProviderMetadataSchema = z.discriminatedUnion("wire", [
  z
    .object({
      wire: z.literal("openai-compat"),
      /** WHICH UPSTREAM a router sent the generation to ("Anthropic", "DeepInfra", …): the router frames'
       *  `provider`. Without it the vendor that actually billed is unrecoverable from the record. */
      upstreamProvider: z.string().optional(),
      /** `usage.cost_details.upstream_inference_cost`: what the upstream charged before the router's own fee. It
       *  reaches `cost_details.upstreamUsd` only on a BYOK turn; otherwise this is the only record of the figure. */
      upstreamCost: z.number().optional(),
      raw: unmodelledProviderFactsSchema.optional(),
    })
    .strip(),
  z
    .object({
      wire: z.literal("anthropic-messages"),
      /** The ephemeral cache-creation split by TTL (`usage.cache_creation.ephemeral_{5m,1h}_input_tokens`);
       *  `cache_write_tokens` is their sum, and the split itself has no normalized home. */
      cacheCreation5mTokens: z.number().optional(),
      cacheCreation1hTokens: z.number().optional(),
      /** How many replayed thinking blocks the API dropped because the prefix before them changed
       *  (`input_transformations` with reason `prefix_binding_mismatch`). Absent when the response listed none. */
      thinkingDropped: z.number().optional(),
      raw: unmodelledProviderFactsSchema.optional(),
    })
    .strip(),
  z.object({ wire: z.literal("google-generative-ai"), raw: unmodelledProviderFactsSchema.optional() }).strip(),
  z
    .object({
      wire: z.literal("agent-sdk"),
      /** The same TTL split as the Messages arm. */
      cacheCreation5mTokens: z.number().optional(),
      cacheCreation1hTokens: z.number().optional(),
      /** Server-side web-search calls the SDK billed for this turn; `ChatUsage` has no axis for them. */
      webSearchRequests: z.number().optional(),
      warmSpareClaimed: z.boolean().optional(),
      durationApiMs: z.number().optional(),
      numTurns: z.number().optional(),
      /** A model call stopped on the output cap and the runtime continued the reply, so `tokens_out` can exceed the
       *  requested cap; the reply is also truncated when the finish reason is `length`. Absent otherwise. */
      outputCapReached: z.literal(true).optional(),
      /** The context the turn's last model call left, against the runtime's window for that model; absent when the call
       *  reported no usage or the runtime stated no window. */
      contextFill: reportedContextFillSchema.optional(),
      // The Anthropic SDK's own session handle, kept as foreign provenance; never the BFF session row id.
      sdkSessionId: brandedId("AgentSdkSessionId").optional(),
      servedModel: z.string().optional(),
      raw: unmodelledProviderFactsSchema.optional(),
    })
    .strip(),
  z.object({ wire: z.literal("local-light"), raw: unmodelledProviderFactsSchema.optional() }).strip(),
  z.object({ wire: z.literal(UNKNOWN_SIDECAR_WIRE), raw: jsonValueSchema }).strip(),
]);
/** The parsed sidecar arm a reader narrows on by `wire`. */
export type VariantProviderMetadata = z.infer<typeof variantProviderMetadataSchema>;
/** The arm a wire's builder writes: {@link VariantProviderMetadata} narrowed to one wire. */
export type WireProviderMetadata<W extends Wire> = Extract<VariantProviderMetadata, { readonly wire: W }>;

/** The run facts a message view reads off its selected variant's sidecar: whether a model call stopped on the output
 *  cap and the reply was continued past it (the runtime's own continue, or a domain continue the engine stamped), and
 *  the context the last call left. `continuationUndone` is whether the variant's last continue is undone, its body back
 *  to the pre-continue snapshot. The one projection the read seam and the commit seam share. */
export function variantRunFactsOf(
  metadata: VariantMetadata | null | undefined,
  continuationUndone = false,
): {
  readonly outputCapReached: boolean;
  readonly reportedContextFill: ReportedContextFill | null;
} {
  const provider = metadata?.providerMetadata;
  const sdk = provider?.wire === WIRE.agentSdk ? provider : null;
  const reach = metadata?.[VARIANT_METADATA_OUTPUT_CAP_KEY];
  return {
    outputCapReached: reach === OUTPUT_CAP_REACH.carried || (reach === OUTPUT_CAP_REACH.lastContinue && !continuationUndone) || sdk?.outputCapReached === true,
    reportedContextFill: sdk?.contextFill ?? null,
  };
}

/** The room's part of the native phrase ban's record on a variant: the cut counts, absent when it cut nothing. The one
 *  projection the read seam and the commit seam share, so no member view ever carries a phrase. */
export function variantWordCutsOf(metadata: VariantMetadata | null | undefined): Pick<MessageView, "wordCuts"> {
  const counts = wordCutCountsOf(metadata?.wordCuts);
  return counts === undefined ? {} : { wordCuts: counts };
}

// Strip mode: also reads stored rows.
/** Host-only replay provenance, matched against the selected variant's exact canonical content. */
const textSignatureSchema = z.object({ text: z.string(), thoughtSignature: z.string() }).strip();
export type TextSignature = z.infer<typeof textSignatureSchema>;

// Strip mode: also reads stored rows.
/** ONE source a turn cited, with its span in the reply — the ONE spelling the fold emits
 *  (`ChatResult.sources`), the engine stores (`message_variants.metadata.sources`) and
 *  {@link parseVariantMetadata} returns. An entry never carries a wire's own `startIndex`/`endIndex`:
 *  the two wires that report citations measure from different origins, so the arrival points are
 *  normalized at the fold and every consumer reads one frame.
 *
 *  NO DOCUMENT MEMBER, on purpose: a `sourceType: "document"` arm is refused rather than widened,
 *  because no producer in this graph builds one — the OpenRouter provider emits `url` sources only and
 *  Anthropic's document citations need a document content block this app never sends. A member no
 *  producer builds is a member to delete. */
export interface ChatSource {
  readonly url: string;
  /** Absent when the wire named none. OpenRouter substitutes `""` for a missing title; the fold maps that
   *  to absent. */
  readonly title?: string | undefined;
  /** Where the cited span starts, as an offset into the turn's reply text. */
  readonly atChars: number;
  /** Where it ends, where the wire supplied a span; the end is exclusive, matching every offset in this file. */
  readonly endChars?: number | undefined;
  /** The supporting passage, where the wire supplied one. */
  readonly citedText?: string | undefined;
}

const chatSourceSchema = z
  .object({
    url: z.url(),
    title: z.string().optional(),
    atChars: z.number().int().nonnegative(),
    endChars: z.number().int().nonnegative().optional(),
    citedText: z.string().optional(),
  })
  .strip() satisfies z.ZodType<ChatSource>;

/** THE READ SEAM for a stored source list: one malformed ENTRY drops and its neighbours survive, so a row
 *  whose citation blob went bad still lists its other citations instead of degrading the whole sidecar to
 *  `{}` (the `versioned-config` rule: heal element-wise, never whole-array). */
const chatSourcesSchema = z
  .array(chatSourceSchema.nullable().catch(null))
  .transform((entries): readonly ChatSource[] => entries.filter((entry): entry is ChatSource => entry !== null));
// Strip mode: also reads stored rows.
/** The handle a provider gives one tool call, kept verbatim to join the call to its result and for signed replay.
 *  @remarks Provider-local and reusable across exchanges; the host names an occurrence by turn and ordinal. */
export type ToolCallId = Branded<"ToolCallId">;
// Any text, the empty string included: a provider's handle is kept verbatim, and stored rows hold what providers sent.
export const toolCallIdSchema = z.string().pipe(z.custom<ToolCallId>());
/** The one mint of a call handle the host itself composes, for a call no provider named. */
export const mintToolCallId = (handle: string): ToolCallId => toolCallIdSchema.parse(handle);

/** The vendor's per-part metadata bag, keyed by the SDK's provider key, kept as the stream gave it. */
type ProviderItemMetadata = Readonly<Record<string, Readonly<Record<string, JsonValue>>>>;

/** One half of a tool the PROVIDER ran inside its own turn (a server tool: web search, code execution), stored
 *  with the variant so a later turn sends it back verbatim. Never ours to run: the stream fold keeps these apart
 *  from `ChatResult.toolCalls`. `input` is the call's JSON text as the stream gave it; `result` is the provider's
 *  output value, never interpreted here. `origin` is the route that produced it: another vendor's converter rebuilds it
 *  into a request that vendor refuses, so it goes back only to a route of the same origin. `turnId` and `exchangeOrdinal`
 *  place it in the tool loop: the item ran in the model call that emitted that turn's tool batch of the same
 *  {@link ToolCallRecord.exchangeOrdinal}, ahead of the batch's calls. An item of the answering call carries no ordinal.
 *
 *  @remarks Host-side replay material like {@link ChatReasoningPart}, so it is not on `MessageView`. Stored in
 *  `message_variants.provider_items` and read back through {@link providerExecutedItemSchema}. */
export type ProviderExecutedItem =
  | {
      readonly type: "tool-call";
      readonly toolCallId: ToolCallId;
      readonly toolName: string;
      readonly input: string;
      readonly providerMetadata?: ProviderItemMetadata | undefined;
      readonly origin?: RouteOrigin | undefined;
      readonly turnId?: ChatTurnId | undefined;
      readonly exchangeOrdinal?: number | undefined;
    }
  | {
      readonly type: "tool-result";
      readonly toolCallId: ToolCallId;
      readonly toolName: string;
      readonly result: JsonValue;
      readonly isError: boolean;
      readonly providerMetadata?: ProviderItemMetadata | undefined;
      readonly origin?: RouteOrigin | undefined;
      readonly turnId?: ChatTurnId | undefined;
      readonly exchangeOrdinal?: number | undefined;
    };

const providerItemMetadataSchema = z.record(z.string(), z.record(z.string(), jsonValueSchema));

// Strip mode: also reads stored rows.
/** The parse-on-read seam for `message_variants.provider_items`. */
export const providerExecutedItemSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("tool-call"),
      toolCallId: toolCallIdSchema,
      toolName: z.string(),
      input: z.string(),
      providerMetadata: providerItemMetadataSchema.optional(),
      origin: routeOriginSchema.optional(),
      turnId: typeIdSchema(ID_PREFIX.chatTurn).optional(),
      exchangeOrdinal: z.int().nonnegative().optional(),
    })
    .strip(),
  z
    .object({
      type: z.literal("tool-result"),
      toolCallId: toolCallIdSchema,
      toolName: z.string(),
      result: jsonValueSchema,
      isError: z.boolean(),
      providerMetadata: providerItemMetadataSchema.optional(),
      origin: routeOriginSchema.optional(),
      turnId: typeIdSchema(ID_PREFIX.chatTurn).optional(),
      exchangeOrdinal: z.int().nonnegative().optional(),
    })
    .strip(),
]) satisfies z.ZodType<ProviderExecutedItem>;

const contentSignatureSnapshotSchema = z
  .object({
    content: z.string().optional(),
    text: z.array(textSignatureSchema.partial({ thoughtSignature: true })),
    images: z.array(z.object({ assetId: typeIdSchema(ID_PREFIX.asset), thoughtSignature: z.string() }).strip()),
    tools: z
      .array(
        z
          .object({
            toolCallId: toolCallIdSchema,
            callOrdinal: z.int().nonnegative().optional(),
            thoughtSignature: z.string().optional(),
            openrouter: chatReasoningPartSchema.shape.meta.unwrap().shape.openrouter,
            reasoningParts: z.array(chatReasoningPartSchema).optional(),
            turnId: typeIdSchema(ID_PREFIX.chatTurn).optional(),
          })
          .strip(),
      )
      .optional(),
  })
  .strip();
const contentSignaturesSchema = contentSignatureSnapshotSchema.extend({ previous: contentSignatureSnapshotSchema.optional() });
export type ContentSignatures = z.infer<typeof contentSignaturesSchema>;

// Strip mode: also reads stored rows.
//  `message_variants.metadata` PARSED (never cast) at the read seam: the measured reasoning window under
//  {@link VARIANT_METADATA_REASONING_MS_KEY}, the provider sidecar, the turn's cited sources, and the ST
//  import's foreign residue.
//
//  A PARSED JSON sidecar with a zod schema at the read seam and a producer-side parse on
//  write, never `Record<string, unknown>` past the seam. The column's `$type` is this shape
//  (`db/schema/chat.ts`), every reader goes through {@link parseVariantMetadata}, and every writer builds
//  this object rather than a bag, so the SQL rollup readers'
//  `json_extract(metadata, '$.reasoning_duration')` reads a declared key.
//
//  `importResidue` is the ST import's OWN doorway and the reason closing this type is not a data drop: an ST
//  `swipe_info[i].extra` carries arbitrary foreign keys (`api`, `bias`, `send_date`, a tool's own residue)
//  which the import preserved verbatim by flattening them into this column. They keep landing — under ONE
//  named, `JsonValue`-typed field, which is declared-OPAQUE provenance: never compared,
//  switched on or joined, and unreadable by key without an explicit narrow. Flattening them back into the
//  modeled level is what let a foreign file's `providerMetadata` key masquerade as ours.
const variantMetadataSchema = z
  .object({
    [VARIANT_METADATA_REASONING_MS_KEY]: z.number().optional(),
    [VARIANT_METADATA_TOKEN_COUNT_KEY]: z.number().optional(),
    [VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY]: z.string().optional(),
    [VARIANT_METADATA_RATE_LIMIT_KEY]: messageRateLimitSchema.optional(),
    [VARIANT_METADATA_REASONING_REDACTED_KEY]: z.literal(true).optional(),
    [VARIANT_METADATA_OUTPUT_CAP_KEY]: z.enum(Object.values(OUTPUT_CAP_REACH)).optional(),
    /** The estimated cost of the system prompt the generating turn sent (agent-sdk turns only). The next turn's
     *  pre-turn managed-compaction check prices it before its own prompt is assembled. */
    systemTokens: z.number().optional(),
    providerMetadata: variantProviderMetadataSchema.optional(),
    /** Ordered normalized executions for this operation; funding context never rides in this copied sidecar. */
    usageLegs: z.array(storedGenerationUsageLegSchema).optional(),
    contentSignatures: contentSignaturesSchema.optional(),
    /** Explicit phase survives lossy member projections; missing phase is a legacy body-equality read. */
    continuationTools: z
      .lazy(() =>
        z
          .object({ beforeContent: z.string(), before: z.array(toolCallRecordSchema), after: z.array(toolCallRecordSchema), undone: z.boolean().optional() })
          .strip(),
      )
      .optional(),
    importResidue: jsonValueSchema.optional(),
    /** Every source the turn CITED, in arrival order and never deduplicated — one URL cited for two spans is
     *  two facts, and a consumer that wants a distinct URL set collapses it itself. Spans are offsets into the
     *  variant's own reply text (`content`, before any host post-transform rewrites it), so a reader never has
     *  to know which wire produced an entry. Absent on a turn that cited nothing: an unreported fact stays
     *  absent, never an empty array. */
    sources: chatSourcesSchema.optional(),
    /** Each cut the native phrase ban made in this reply, in order. Host text: the room reads only their counts
     *  ({@link MessageView.wordCuts}). Absent on a reply the ban never cut. */
    wordCuts: z.array(wordCutSchema).optional(),
  })
  .strip();
/** The parsed `message_variants.metadata` sidecar — the type the column's `$type` carries and every reader
 *  holds. Every field optional: an absent sidecar and a sidecar that recorded nothing are one value. */
export type VariantMetadata = z.infer<typeof variantMetadataSchema>;

/** The `{}` a degraded read yields — frozen so the `.catch` fallback can never be mutated by a caller into a
 *  shared stand-in that then looks like real recorded provenance. */
const EMPTY_VARIANT_METADATA: VariantMetadata = Object.freeze({});

/** THE READ SEAM for `message_variants.metadata` (the `macroFreezes`/`toolCalls`/
 *  `handoffOffer` idiom). A malformed, absent or foreign-shaped blob DEGRADES to `{}`; it never throws,
 *  because a history read must not fail on one old row whose shape nobody models, and it is never the
 *  drizzle `$type` cast — the annotation states the contract, this function proves it. */
export function parseVariantMetadata(raw: unknown): VariantMetadata {
  return variantMetadataSchema.catch(EMPTY_VARIANT_METADATA).parse(raw);
}

/** A no-leg legacy price is notional only where its parsed sidecar names the wire it ran over and that wire's cost is
 *  notional ({@link isNotionalWire}); a sidecar of no known wire proves nothing. */
export function legacyNotionalCostSamples(costUsd: number | null | undefined, metadata: VariantMetadata | null | undefined): number {
  const sidecar = metadata?.providerMetadata;
  const wire = sidecar === undefined || sidecar.wire === UNKNOWN_SIDECAR_WIRE ? null : sidecar.wire;
  return costUsd !== null && costUsd !== undefined && (metadata?.usageLegs?.length ?? 0) === 0 && wire !== null && isNotionalWire(wire) ? 1 : 0;
}

// Strip mode: also reads plugin guest data, imported files and stored rows.
/** ONE recorded runtime variable mutation (D46) — the read-parse boundary for `message_variants.variable_delta`.
 *  A discriminated union on `op` MIRRORING the kit {@link VarOp} (`set`/`add` carry a string `value`; `inc`/`dec`/
 *  `delete` don't). The db column is `$type<readonly VarOp[]>`; every read parses through {@link variableDeltaSchema}
 *  (the `parseChatMetadata` `.safeParse` pattern — never a cast). `satisfies z.ZodType<VarOp>` checks the
 *  schema-to-contract direction; the output-twin gate checks the reverse direction so neither may drift. */
export const varOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set"), key: z.string(), value: z.string() }).strip(),
  z.object({ op: z.literal("add"), key: z.string(), value: z.string() }).strip(),
  z.object({ op: z.literal("inc"), key: z.string() }).strip(),
  z.object({ op: z.literal("dec"), key: z.string() }).strip(),
  z.object({ op: z.literal("delete"), key: z.string() }).strip(),
]) satisfies z.ZodType<VarOp>;

/** The ordered per-variant delta (`message_variants.variable_delta`). Parsed at the read seam; folded along the
 *  selected-variant chain (`foldVarOps`) into `chats.runtime_variables` (D46 runtime plane). */
export type VariableDelta = readonly VarOp[];
export const variableDeltaSchema = z.array(varOpSchema).transform((ops): VariableDelta => ops) satisfies z.ZodType<VariableDelta>;

/** ONE write-time precondition on a runtime-variable write: "I believe `key` currently reads
 *  `expected`" — `null` meaning "I believe the key is UNSET". The writer applies its ops only if EVERY
 *  precondition still holds against the fold it is writing over; otherwise nothing is written and the caller
 *  is told what the value actually is.
 *
 *  DELIBERATELY NOT A MEMBER OF {@link VarOp}, and that is the load-bearing decision. A `VarOp` is a DURABLE,
 *  REPLAYED record: it is persisted in `message_variants.variable_delta` / `chats.standalone_variable_deltas`
 *  and re-folded from scratch on every swipe, fork and mutator refold. A precondition is a fact about ONE
 *  moment at the write door — replaying it later would either be silently ignored (making the stored op a lie)
 *  or re-evaluated against a different chain (making the fold non-deterministic, which is the exact property
 *  D46's derive-don't-stamp model exists to guarantee). So the precondition rides the CALL and never the LOG.
 *
 *  It is also NOT a version counter, on purpose: a counter is blind to a writer that does not bump it, and
 *  this plane's writers (an automation arm, the analysis arm, the plugin membrane, a `{{setvar}}` turn) do not
 *  share one. Comparing the VALUE is the same idiom `applyProseRewrite`'s `expectedContentHash` uses. */
export interface VariablePrecondition {
  readonly key: string;
  readonly expected: string | null;
}
// Strip mode: also reads plugin guest data.
const variablePreconditionSchema = z.object({ key: z.string(), expected: z.string().nullable() }).strip() satisfies z.ZodType<VariablePrecondition>;
export type VariablePreconditions = readonly VariablePrecondition[];
export const variablePreconditionsSchema = z
  .array(variablePreconditionSchema)
  .transform((preconditions): VariablePreconditions => preconditions) satisfies z.ZodType<VariablePreconditions>;

/** What a runtime-variable write answers. `applied` = the ops landed. `stale` = at least one
 *  {@link VariablePrecondition} did not hold, NOTHING was written, and `actual` carries the live value of every
 *  precondition key (`null` = unset) so the caller can re-derive and retry without a second read — which would
 *  reopen the very window the precondition closed.
 *
 *  A REFUSAL IS DATA, NEVER A THROW. This value crosses the plugin membrane, where three uncaught crashes
 *  auto-disable a plugin (`domain/plugin/activation/crash-policy.ts`): losing a race is the NORMAL outcome of a
 *  contended write and must not spend a crash strike. An unconditional write (no preconditions) can only ever
 *  answer `applied`. */
export type VariableWriteResult = { readonly outcome: "applied" } | { readonly outcome: "stale"; readonly actual: Record<string, string | null> };

// Strip mode: also reads stored rows.
// One standalone (out-of-turn) delta batch (`chats.standalone_variable_deltas`) —
//  a seq-stamped `applyVariableOps` write made with no turn in flight. Parsed at the read seam; folded into
//  `chats.runtime_variables` interleaved with the message-variant deltas by `seq`.
const standaloneVariableDeltaSchema = z.object({ seq: z.number(), delta: variableDeltaSchema }).strip();
export type StandaloneVariableDelta = z.infer<typeof standaloneVariableDeltaSchema>;
export type StandaloneVariableDeltas = StandaloneVariableDelta[];
export const standaloneVariableDeltasSchema = z.array(standaloneVariableDeltaSchema) satisfies z.ZodType<StandaloneVariableDeltas>;

/** The per-turn user-macro random-pick draw record — the read-parse boundary for
 *  `message_variants.macro_draws`: macro name → input name → the drawn option value (a bare string per
 *  input). Written at turn commit (the frozen ∪ fresh effective record) in the SAME atomic batch as the
 *  variant; the swipe/continue path replays it as kit's `frozenDraws` so a re-generation of the same slot
 *  resolves the IDENTICAL draw (freeze-at-commit determinism — the `{{roll}}` class). Absent/null ⇒ this
 *  turn drew nothing (no random-pick user macro, or none authored). Parsed at the read seam
 *  (`loadSlotTarget` / the variant read), never cast — a malformed blob degrades to `null`. */
export const userMacroDrawsSchema = z.record(z.string(), z.record(z.string(), z.string()));
export type UserMacroDraws = z.infer<typeof userMacroDrawsSchema>;

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** ONE volatile-macro occurrence frozen into a stored body — the read-parse boundary for
 *  `message_variants.macro_freezes`. `name` is the REGISTERED macro name (`roll`/`random`/`pick`/the clock
 *  family), `args` its delivered argument text when it took one (`{{roll::2d6}}` ⇒ `"2d6"`), `value` the
 *  string the freeze substituted. Occurrence-ordered, so a replay walks it positionally exactly as the freeze
 *  wrote it. `satisfies z.ZodType<MacroFreeze>` checks the schema-to-contract direction, and the output-twin
 *  gate checks the reverse direction against the kit {@link MacroFreeze} the macro engine EMITS. */
export const macroFreezeSchema = z
  .object({
    name: z.string(),
    args: z.string().optional(),
    value: z.string(),
  })
  .strip() satisfies z.ZodType<MacroFreeze>;

/** The per-variant VOLATILE-FREEZE record (the `macroDraws` idiom generalized).
 *
 *  WHY IT EXISTS: a `{{roll}}`/`{{random}}`/clock macro FREEZES at commit — destructively baked into the
 *  stored text (D51's one-post-transform-text rule) — and until this column it left NO record and NO
 *  pre-freeze raw. So a swipe could never replay the roll, a re-attribution could never re-resolve the row,
 *  and the documented greeting-swipe gap (a post-first-turn swipe to a never-frozen greeting variant) was
 *  structurally unfixable. With `rawContent` + this record, every nondeterministic input to a variant's turn
 *  is recorded per-variant (draws ∪ freezes ∪ params ∪ promptSnapshot): running the volatile registry over
 *  the raw with these as frozen values reproduces `content`'s macro spans byte-exactly, and running it with
 *  FRESH values is an intentional re-roll rather than data loss.
 *
 *  Absent/null ⇒ nothing froze (the common case). Parsed at the read seam, never cast — a malformed blob
 *  degrades to null (the `parseChatMetadata` pattern). HOST-PLANE: it is served only on the host-gated
 *  variant wire view beside `rawContent`, never on `MessageView`. */
export const macroFreezeRecordSchema = z.array(macroFreezeSchema);
export type MacroFreezeRecord = z.infer<typeof macroFreezeRecordSchema>;

/** One model-emitted exchange on the active variant (D48), never reconstructed from prose.
 *  `result` preserves the tool's actual text, including plain prose or JSON; null records an unexecuted
 *  call. The request-local provider id is preserved, while `turnId` plus `callOrdinal` identifies the persisted occurrence.
 *  `textOffset` addresses exact canonical UTF-16 prose, not the display-only paragraph projection. */
export interface ToolCallRecord {
  readonly turnId?: ChatTurnId;
  readonly callOrdinal?: number;
  /** Batch identity keeps same-offset native-id reuse in separate original exchanges. */
  readonly exchangeOrdinal?: number;
  /** The completion may emit prose/media after its calls; those parts precede this batch's results. */
  readonly exchangeTextEnd?: number;
  readonly toolCallId: ToolCallId;
  readonly name: string;
  readonly arguments: string;
  readonly result: string | null;
  readonly isError: boolean;
  readonly durationMs: number | null;
  readonly displayName?: string;
  readonly replayHistory?: boolean;
  readonly hidden?: boolean;
  readonly deleted?: boolean;
  readonly textOffset?: number;
}

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
const toolCallRecordInputSchema = z
  .object({
    turnId: typeIdSchema(ID_PREFIX.chatTurn).optional(),
    callOrdinal: z.int().nonnegative().optional(),
    exchangeOrdinal: z.int().nonnegative().optional(),
    exchangeTextEnd: z.int().nonnegative().optional(),
    toolCallId: toolCallIdSchema,
    name: z.string(),
    /** RAW model-emitted JSON string (provenance-faithful; parsed once, at execute). */
    arguments: z.string(),
    /** Exact tool-result text; `null` = not executed (recurse-limit — D48). */
    result: z.string().nullable(),
    isError: z.boolean(),
    /** `null` when unexecuted; else the execute duration (injected clock). */
    durationMs: z.number().nullable(),
    displayName: z.string().optional(),
    replayHistory: z.boolean().optional(),
    hidden: z.boolean().optional(),
    deleted: z.boolean().optional(),
    /** UTF-16 position in stored canon, rebased together with the body on a member view. */
    textOffset: z.int().nonnegative().optional(),
  })
  .strip();

function toolCallRecordOf(record: z.output<typeof toolCallRecordInputSchema>): ToolCallRecord {
  return {
    ...(record.turnId === undefined ? {} : { turnId: record.turnId }),
    ...(record.callOrdinal === undefined ? {} : { callOrdinal: record.callOrdinal }),
    ...(record.exchangeOrdinal === undefined ? {} : { exchangeOrdinal: record.exchangeOrdinal }),
    ...(record.exchangeTextEnd === undefined ? {} : { exchangeTextEnd: record.exchangeTextEnd }),
    toolCallId: record.toolCallId,
    name: record.name,
    arguments: record.arguments,
    result: record.result,
    isError: record.isError,
    durationMs: record.durationMs,
    ...(record.displayName === undefined ? {} : { displayName: record.displayName }),
    ...(record.replayHistory === undefined ? {} : { replayHistory: record.replayHistory }),
    ...(record.hidden === undefined ? {} : { hidden: record.hidden }),
    ...(record.deleted === undefined ? {} : { deleted: record.deleted }),
    ...(record.textOffset === undefined ? {} : { textOffset: record.textOffset }),
  };
}

export const toolCallRecordSchema = toolCallRecordInputSchema.transform(toolCallRecordOf) satisfies z.ZodType<ToolCallRecord>;
// Stored records strip private provider fields; outgoing normalized records refuse undeclared fields.
const toolCallRecordOutputSchema = toolCallRecordInputSchema.strict().transform(toolCallRecordOf);
/** Transcript-only call edits never execute or undo a tool's effects. */
export const TOOL_CALL_EDIT_ACTIONS = ["hide", "show", "delete"] as const;
export type ToolCallEditAction = (typeof TOOL_CALL_EDIT_ACTIONS)[number];

// The selected run's token counts the view shows, in the one usage spelling.
const MESSAGE_TOKEN_COUNTS = tokenUsageSchema.pick({ tokensIn: true, tokensOut: true, cacheReadTokens: true, cacheWriteTokens: true });
type MessageTokenCounts = z.infer<typeof MESSAGE_TOKEN_COUNTS>;

/** The client read-model: the SLOT joined with its SELECTED variant (D26). The slot owns attribution + the
 *  `selectedVariantId` pointer; the joined variant supplies the displayed content + the per-turn economics
 *  readout. `variantCount`/`selectedVariantIdx` drive the "3 / 5" swipe counter. The cost/latency readout is
 *  exact for whichever swipe is shown (the economics live on each variant — D26 ends the swipe-overwrite). */
export interface MessageView extends MessageTokenCounts {
  id: MessageId;
  chatId: ChatId;
  seq: number;
  /** This row's 1-based place among the rows the viewer can read. Stamped per viewer on history reads and delivered
   *  bus events; absent on every other view, so a floorless server read cannot disclose a room-wide count. */
  position?: number;
  role: MessageRole;
  /** The row's declared PURPOSE (see {@link messageKindSchema}). Member-visible and safe — it is chrome
   *  vocabulary, not content: the client renders narrator tint / speaker splitting / OOC treatment off THIS
   *  field instead of re-deriving purpose from attribution + the room's current output mode. */
  kind: MessageKind;
  authorUserId: UserId | null;
  characterId: CharacterId | null;
  personaId: PersonaId | null;
  excludedFromPrompt: boolean;
  createdAt: number;
  editedAt: number | null;
  selectedVariantId: MessageVariantId;
  /** Which swipe is shown (the selected variant's `idx`). */
  selectedVariantIdx: number;
  /** Total variants for this slot (1 = single generation). */
  variantCount: number;
  /** The SELECTED variant carries a continue snapshot (`preContinue*` + `lastContinuation*` both set, D26)
   *  — i.e. a guided/plain continue has run on this swipe, so `chat.undoContinue`/`revertContinue` have
   *  something to restore. Per-swipe (the columns live on `message_variants`); stays true after an undo (the
   *  snapshot is retained so revert can re-apply). Powers the ⋯ menu's undo/revert phase-gate — false ⇒ the
   *  items disable with the "continue this reply first" reason, never hidden. */
  hasContinuation: boolean;
  /** The selected provider run reached its requested output cap and continued the same reply. This is
   *  derived from the closed provider metadata at the server read seam; the opaque sidecar never crosses
   *  into the client view. */
  outputCapReached: boolean;
  content: string;
  reasoning: string | null;
  /** The provider redacted the selected run's reasoning (a redacted thinking block), read from the variant sidecar at
   *  the server read seam; withheld wherever `reasoning` is. */
  reasoningRedacted: boolean;
  /** The provider warned or refused on the selected run's rate limit, with its reset time. Derived from the variant
   *  sidecar at the server read seam; null when the run drew no warning. */
  rateLimit: MessageRateLimit | null;
  model: ModelId | null;
  provider: ProviderId | null;
  /** The NORMALIZED reason (`NORMALIZED_FINISH_REASONS`); `stopReason` and `terminalReason` are raw words, opaque
   *  provenance never switched on, with one exception: a kept stopped reply stores the `TurnAbortReason` that cut it as its
   *  `terminalReason`, so `user` there means the reader stopped it. */
  finishReason: NormalizedFinishReason | null;
  stopReason: string | null;
  terminalReason: string | null;
  /** Origin of the selected variant's token columns. `unrecorded` means both columns are absent. */
  tokenProvenance: TokenProvenance;
  /** The provider's per-modality split of the run's tokens, each side empty where it split none; null when it reported
   *  no split. */
  modalitySplit: ModalitySplit | null;
  contextWindow: number | null;
  /** The context fill the provider's runtime reported after the selected run, derived from the variant sidecar at the
   *  server read seam; null on every backend that reports none, where a reader estimates the fill instead. */
  reportedContextFill: ReportedContextFill | null;
  /** The history-budget fit-pass boundary: the id of the earliest message actually included in the
   *  assembled history for this generation. Null = nothing was dropped / the fit-pass never ran. Powers
   *  a client "last-in-context boundary" divider. */
  contextBoundaryMessageId: MessageId | null;
  costUsd: number | null;
  /** WHERE `costUsd` came from — the SAME tuple as {@link tokenProvenance} (never a second
   *  accounting vocabulary). `measured` = the wire reported a figure, `estimated` = catalog/declared pricing
   *  × normalized tokens, `unrecorded` = neither. The cost pill needs it to say whether its number is a
   *  receipt or an estimate, and the commit-time view has always carried it — this is the read half. */
  costProvenance: TokenProvenance;
  /** Why the swipe recorded no cost, from the variant sidecar at the server read seam; null when it recorded one, or when
   *  the row holds no sidecar. */
  unpricedReason: UnpricedReason | null;
  ttftMs: number | null;
  /** Generation-window bounds (epoch-ms) for this swipe — the wall time the turn engine began/finished
   *  the model call. Both null on a non-generated row (user/system/draft-greeting). `gf − gs` (when both
   *  present and ordered) is the generation duration the `showGenerationTimer` chip reads. */
  genStartedAt: number | null;
  genFinishedAt: number | null;
  /** Any sibling variant records a generation-window bound; selected-swipe timing remains separate. */
  hasGeneratedVariant: boolean;
  /** The provider's response id this shown swipe billed under (OpenRouter's `gen-…`, Anthropic's `msg_…`). Null
   *  where the transport reports none (agent-sdk / endpoint rows / user/system rows). */
  generationId: ProviderGenerationId | null;
  /** The request ids the provider's response headers named ({@link REQUEST_ID_HEADERS}), for a support ticket or a log
   *  search. Null where the response named none (agent-sdk, local-light, user/system rows, a server that sends none). */
  requestIds: RequestIds | null;
  /** WHETHER this swipe ever carried a connection id. `recorded` + null means the referenced connection was
   *  deleted; `unrecorded` + null means no connection was recorded for this variant. */
  connectionAttributionProvenance: ConnectionAttributionProvenance;
  /** WHICH of the funder's connection rows generated this swipe — SET NULL after the
   *  row is deleted. Interpret null together with {@link connectionAttributionProvenance}; owner-scoped lookup
   *  failure alone never proves deletion. */
  connectionId: UserConnectionId | null;
  /** The selected variant's persisted tool exchanges (D48), in emission/execution
   *  order — the client's ONLY tool read surface (chips render from this; NEVER body-parse). Empty on every
   *  non-tool turn. Parsed with `toolCallRecordSchema` at the DB read seam (never cast); the wire shape is a
   *  plain array (`[]` = no calls), so a client maps it unconditionally through the `TOOL_RENDERERS` seam. */
  toolCalls: readonly ToolCallRecord[];
  /** How many phrases the native phrase ban cut from this swipe, per reason; absent when it cut none. Counts only: the
   *  phrases are the host's, read through the host's wire record. */
  wordCuts?: WordCutCounts;
}

// ── the `reattributePersona` SCOPE (the ONE stamp writer's two arms) ────────────────────────────────────
// Chat-Macro-Resolution §5: re-stamping `messages.personaId` is the ONLY persona repair a history ever
// needs, because every renderable surface (display + the assembled prompt) resolves the NAME live off the
// stamp. `messages` is the explicit slot set (a per-row correction). `mine` is SERVER-resolved — every
// user-role slot in the chat the CALLER authored, optionally floored at `fromSeq` — and exists because a
// client cannot enumerate what it cannot page: a panel that assembled ids from the last page of messages
// could not reach a wrong-persona stretch older than that. `mine` is a SELF-stamp: the rows it resolves are
// the caller's own, so it widens reach, never authority (the verb's author-or-host belt is unchanged).
export const reattributeScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("messages"), messageIds: z.array(typeIdSchema(ID_PREFIX.message)) }),
  z.strictObject({ kind: z.literal("mine"), fromSeq: z.int().min(SEQ_MIN).optional() }),
]);

export type ReattributeScope = z.infer<typeof reattributeScopeSchema>;

/** The most slots one `reattributeMessages` call may re-voice. Each slot writes per-variant rollup deltas in one batch. */
export const REATTRIBUTE_MESSAGES_MAX = 100;

// The STATE-ANCHOR selectors (`isStateAnchorSlot` / `lastVisibleRow` / `lastVisibleAssistant`) are GONE
// (D124). They existed because rpg minted empty-body assistant slots to key hand-written snapshots, so
// "the tail" and "the last assistant" had to mean "skipping the rows that are not messages". Those rows no
// longer exist — a hand-written snapshot is a message-less `rpg_snapshots` row — so every consumer is back
// to a plain `findLast`, and the regression class the seam guarded died with the rows.

export const messageViewSchema: z.ZodType<MessageView> = z.strictObject({
  id: typeIdSchema(ID_PREFIX.message),
  chatId: typeIdSchema(ID_PREFIX.chat),
  seq: z.number(),
  position: z.int().min(1).exactOptional(),
  role: messageRoleSchema,
  kind: messageKindSchema,
  authorUserId: brandedId("UserId").nullable(),
  characterId: typeIdSchema(ID_PREFIX.character).nullable(),
  personaId: typeIdSchema(ID_PREFIX.persona).nullable(),
  excludedFromPrompt: z.boolean(),
  createdAt: z.number(),
  editedAt: z.number().nullable(),
  selectedVariantId: typeIdSchema(ID_PREFIX.messageVariant),
  selectedVariantIdx: z.number(),
  variantCount: z.number(),
  hasContinuation: z.boolean(),
  outputCapReached: z.boolean(),
  content: z.string(),
  reasoning: z.string().nullable(),
  reasoningRedacted: z.boolean(),
  rateLimit: messageRateLimitSchema.strict().nullable(),
  model: brandedId("ModelId").nullable(),
  provider: providerIdSchema.nullable(),
  finishReason: normalizedFinishReasonSchema.nullable(),
  stopReason: z.string().nullable(),
  terminalReason: z.string().nullable(),
  tokenProvenance: tokenProvenanceSchema,
  ...MESSAGE_TOKEN_COUNTS.shape,
  modalitySplit: modalitySplitSchema.nullable(),
  contextWindow: z.number().nullable(),
  reportedContextFill: reportedContextFillSchema.nullable(),
  contextBoundaryMessageId: typeIdSchema(ID_PREFIX.message).nullable(),
  costUsd: z.number().nullable(),
  costProvenance: tokenProvenanceSchema,
  unpricedReason: unpricedReasonSchema.nullable(),
  ttftMs: z.number().nullable(),
  genStartedAt: z.number().nullable(),
  genFinishedAt: z.number().nullable(),
  hasGeneratedVariant: z.boolean(),
  generationId: providerGenerationIdSchema.nullable(),
  requestIds: requestIdsSchema.nullable(),
  connectionAttributionProvenance: connectionAttributionProvenanceSchema,
  connectionId: typeIdSchema(ID_PREFIX.userConnection).nullable(),
  toolCalls: z.array(toolCallRecordOutputSchema).readonly(),
  wordCuts: wordCutCountsSchema.exactOptional(),
});

/** A slot a host may re-voice onto another character: an ordinary assistant reply. A user line and an agent's reply
 *  cannot carry a character stamp (`messages_attribution_shape`). A narrator row voices every character, so one
 *  character's stamp would mislabel it, and a comment is not prompt canon. */
export function isReattributableReply(view: Pick<MessageView, "role" | "kind" | "authorUserId">): boolean {
  return view.role === "assistant" && view.kind === "standard" && view.authorUserId === null;
}

/** A character-voiced assistant slot with no recorded generation window on any variant.
 *  Unstamped imported or authored text remains eligible, but a card step preserves it as a swipe.
 *  The greeting consumer and write door share this predicate; missing evidence never proves eligibility. */
export function isSeededGreetingRow<T extends Pick<MessageView, "role" | "characterId" | "hasGeneratedVariant">>(
  view: T,
): view is T & { readonly characterId: NonNullable<T["characterId"]> } {
  return view.role === "assistant" && view.characterId !== null && !view.hasGeneratedVariant;
}
