import type {
  AssembleContext,
  AssembledPrompt,
  AssemblySectionRow,
  AssemblySource,
  CompactResult as ChatCompactResult,
  ChatReasoningPart,
  ChatRegexNotAppliedOverflowWarning,
  ChatRegexNotAppliedWarning,
  ChatSource,
  CueRole,
  GroupConfig,
  MessageRateLimit,
  ProviderExecutedItem,
  ReactAsCharacterResult,
  RegexServerPass,
  RequestIds,
  RoomClaim,
  SpeakerRef,
  TextSignature,
  TokenLogprob,
  TokenProvenance,
  TurnInitiator,
  TurnIntent,
  TurnKind,
  TurnOutcome,
  UserMacroDraws,
  VariantProviderMetadata,
  ForkResult as WireForkResult,
  RedeemInviteResult as WireRedeemInviteResult,
  StartChatResult as WireStartChatResult,
} from "@orb/contracts/chat";
import type { ChatMembership } from "@orb/contracts/identity";
import type {
  AttachmentQuality,
  CostDetails,
  GenerationUsageLeg,
  NormalizedFinishReason,
  ProviderGenerationId,
  ProviderId,
  ResponseCache,
  TokenDetails,
} from "@orb/contracts/inference";
import type { IntentEffortLevel, PromptSectionId, ReasoningTagPair, UserIntent } from "@orb/contracts/preset";
import type { RegexScriptRow } from "@orb/contracts/regex";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { WordCut } from "@orb/contracts/word-lists";
import type {
  ChatHistoryMessage,
  ChatRunnerEvent,
  ChatTool,
  ChatToolOffer,
  ChatTurnAsk,
  ChatTurnInput,
  GeneratedImage,
  GenerationObservationCallback,
  HistoryMediaKind,
  Resolved,
  ResolvedWarning,
  ToolCallInput,
} from "@orb/inference";
import type { AssetId, CharacterId, ChatId, ChatTurnId, ConsentingHostId, MessageId, ModelId, PersonaId, UserConnectionId, UserId } from "@orb/kit/ids";
import type { MacroRegistry, RowCharacterName, RowPersonaName } from "@orb/kit/macro";
import type { MessageRole } from "@orb/kit/message-role";
import type { RegexScriptInput } from "@orb/kit/regex";
import type { MemoryConfig, MemoryRecallInputs } from "./memory.ts";
import type { ReactAsCharacterParams } from "./params.ts";
import type { ChatDetailData } from "./views.ts";

// Every verb's non-trivial *Result shape + the engine types that live in contract/ (exported feature types
// live here, never inline on the engine). Most reads return a views.ts read-model; most canon-edits return
// a MessageView; bulk mutators return void — only the other shapes are declared here.

/** The output axis: per-speaker (one message per speaker) vs narrator (one call voices all the seated characters). */
export type GroupOutput = GroupConfig["output"];
/** The card-scope axis: merged (all member cards in one block) vs scoped (own card + egocentric history).
 *  Lives only on the per-speaker arm — narrator is always merged. */
type CardScope = Extract<GroupConfig, { output: "per-speaker" }>["cardScope"];

/** The per-speaker shape axis a group round resolves and threads onto {@link TurnPrep}. Absent means the
 *  single-speaker core's pinned default, so solo stays byte-identical. */
export interface TurnSpeakerShape {
  readonly output: GroupOutput;
  readonly cardScope: CardScope;
  /** The egocentric scoped target; null for merged/narrator/solo. */
  readonly scopedTargetId: CharacterId | null;
  /** The assistant-speaker label SHAPE name-stamps: the speaking character's name (per-speaker) or the
   *  joined-seated-characters name (narrator). */
  readonly speakerName: string;
  /** The active speaker's identity — the per-speaker card selection keys on this. */
  readonly speakerRef: SpeakerRef;
}

/** Maps the domain's turn-kind axis to the public bus {@link TurnIntent}. `auto`/`force` surface as their
 *  nearest public lifecycle intent. One home — the engine's `turnStarted`/`turnCompleted`/`turnAborted`
 *  emits AND the verb's pre-arbitration `turnAccepted` emit both key on it (never a re-spelled map). */
export const KIND_TO_INTENT: Record<TurnKind, TurnIntent> = {
  send: "send",
  swipe: "swipe",
  continue: "continue",
  generate: "generate",
  impersonate: "impersonate",
  auto: "generate",
  force: "generate",
};

/**
 * The persist mode for a turn's generated output. Absent on a {@link TurnPrep} means new-slot assistant (a
 * fresh assistant slot at maxSeq+1). The belts → turnStarted → pipeline → emit spine is shared across all
 * modes; only the persist step + canon-context truncation differ:
 *   • new-slot — a fresh slot+variant at the canon tail (role assistant or user for impersonate). Context =
 *     the full canon.
 *   • append-variant — swipe/regenerate: append a variant to an existing assistant slot + select it. Context
 *     = the canon up to (excluding) the slot; `readsTarget` keeps the slot in it (a guided rewrite, which
 *     revises the reply the model must see).
 *   • continue — extend the target slot's selected variant in place, snapshotting undo state. Context = the
 *     canon up to and including the slot.
 */
export type TurnPersist =
  | {
      readonly mode: "new-slot";
      readonly role: MessageRole;
      /** The human author for a role:"user" slot (impersonate); null otherwise. */
      readonly authorUserId?: UserId | null | undefined;
      /** The persona voicing a role:"user" slot (impersonate); null otherwise. */
      readonly personaId?: PersonaId | null | undefined;
    }
  | { readonly mode: "append-variant"; readonly targetMessageId: MessageId; readonly readsTarget: boolean }
  | { readonly mode: "continue"; readonly targetMessageId: MessageId };

/** An authorized attachment's classified kind and ready URL or deferred URL preparation. D51's CONVERT
 *  admits the kind before invoking preparation, so unsupported motion never reaches its decoder and a refused
 *  recording's bytes are never read. A deferred preparation answers `null` when the stored bytes are gone. */
/** Why a history attachment left a turn: the kind it is, which the route does not carry, or `oversize`, an
 *  attachment that alone costs more than the room the history fit has. */
export type DroppedAttachment = HistoryMediaKind | "oversize";

export interface ResolvedMediaRef {
  readonly url: string | (() => Promise<string | null>);
  readonly media: HistoryMediaKind;
  /** The media type the URL's bytes will carry, known before they are read: what the route's converter is asked about. */
  readonly mime: string;
}

/**
 * The chat-domain turn request the engine builds and hands to the injected `runChatTurn` role. SDK/
 * provider-free: carries no sessionStore/resume/runner/family. The runner translates this into its sealed
 * request at the boundary.
 */
/** The execute path a turn's request carries beside its ask's tool definitions. */
export type TurnRequestOffer = Omit<ChatToolOffer, "definitions">;

/** Which of the ask's tool lists a turn's request carries: the lists themselves are the ask's. */
export interface TurnRequestTools {
  readonly offer?: TurnRequestOffer | undefined;
  /** The ask's terminal declarations mount (D112). */
  readonly terminal?: true | undefined;
}

export interface TurnRequest {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** Told the route each provider call is sent on, before it dials: a call a stop cuts short is priced on it. */
  readonly onRouteChosen?: ChatTurnInput["onRouteChosen"];
  readonly attachmentQuality?: AttachmentQuality | undefined;
  readonly connection: Resolved<"chat">;
  /** The chat this turn belongs to — the stateful backend keys its resume cache by it. */
  readonly chatId: ChatId;
  /** The static (cache-stable) system prefix + the per-turn dynamic suffix. */
  readonly prompt: AssembledPrompt;
  /** The SHAPE-shaped history (egocentric-scoped, spliced, squashed, name-stamped). */
  readonly history: readonly ChatHistoryMessage[];
  /** The params the turn states and records on its reply. */
  readonly intent: UserIntent;
  /** The turn's question to its route door: the connection it asked on, the params it sends (`intent` with its word
   *  lists expanded once) and the tools it offers. The request sends these params and these tools, the values its route
   *  was asked with, so a request cannot carry a tool its route never weighed. */
  readonly ask: ChatTurnAsk["ask"];
  readonly kind: TurnKind;
  /** The rolling-pair cache breakpoint offset from the tail; null means no safe boundary this round. */
  readonly cacheBreakpointFromEnd: number | null;
  /** The preset's inline-reasoning tag pair, present only when `reasoningParse.autoParse` is ON. The
   *  openai-compat transport uses it to split `<think>` at STREAM time; the engine's own post-hoc split
   *  (`applyReceiveTransforms`) stays for every shape and wire the middleware cannot express, and no-ops
   *  when the wire already produced a reasoning channel. */
  readonly reasoningTags?: ReasoningTagPair | undefined;
  /** The preset's authored chain of thought (`reasoningSeed`), forwarded to `ChatRequest.prefillReasoning`
   *  where a wire with a continue row stamps it onto the prefill. The domain forwards it whenever the preset
   *  states it; the transports own every drop with their own notice (no silent vanish). */
  readonly prefillReasoning?: string | undefined;
  /** The room's character and user names, with their words, for a server's word list to leave alone. */
  readonly slopAllowNames?: readonly string[] | undefined;
  /** Which of the ask's tool lists ride, BACKEND-NEUTRAL (D177): the ONE `execute` callback the pipeline binds to
   *  `executeToolCalls` beside the ask's definitions, and whether the ask's TERMINAL (D112 R1) declarations mount. How
   *  they reach the wire — an MCP server the SDK loops over, or a `tools[]` array the pipeline's own recurse loop
   *  answers — is `@orb/inference`'s `toChatRequest` decision, never this domain's. Absent on a tool-less turn, so the
   *  request stays byte-identical to pre-tools. */
  readonly tools?: TurnRequestTools | undefined;
  /** The structured-output request for this turn (D79) — set by the request-builder gate only when the model
   *  supports it; the runChatTurn translator maps it onto the wire arm's `responseFormat`. */
  readonly responseFormat?: ResponseFormat | undefined;
  /** The runner's events as they happen, before the turn settles: what the room shows while a request compacts, retries
   *  or waits on a rate limit. The settled turn carries the same events again, as `runner_event` chunks. */
  readonly onRunnerEvent?: ((event: ChatRunnerEvent) => void) | undefined;
  readonly signal: AbortSignal;
}

/** ONE rendered contribution to a turn's context, attributed to its BUDGET SOURCE — the per-section product
 *  of the BUILD walk (`assemblePromptWithSlices`), grouped into the wire `AssemblyBudgetPreview` by
 *  `assembly/budget`. Domain-internal by design: the WIRE carries the GROUPED six-row shape, never this
 *  per-section stream (a preset with 20 sections would otherwise ship 20 rows the panel can't draw).
 *  `label` is the contributor's own name — a `PromptSection.name`, or the injection-origin label. */
export interface AssemblySlice {
  readonly source: AssemblySource;
  readonly label: string;
  /** The rendered text, exactly as it lands in the prompt half / injection (already macro-resolved). */
  readonly text: string;
  /** The `PromptSection.id` that produced this slice — the join key of the WIRE's per-section partition
   *  (`AssemblyBudgetPreview.sections`, D121-G). ABSENT for a delivered INJECTION: a `chat_injections` row is
   *  not a rack row, so it accounts under its source and belongs to no section (the absence is the fact, never
   *  a placeholder id). */
  readonly sectionId?: PromptSectionId;
}

/** The `history` row of the budget breakdown (`assembly/budget`): the shaped+fitted wire history's COST and
 *  shape, never its content (see `AssemblyBudgetSlice.text`). `keptCount`/`droppedCount` are the FIT's own
 *  verdict, so the row reads exactly as the transcript's context-boundary divider does. */
export interface HistoryBudgetInput {
  readonly usedTokens: number;
  readonly keptCount: number;
  readonly droppedCount: number;
  /** The kept turns, ONE ROW EACH — the history pivot's MATERIALIZED rows on the preset editor's bound Prompt
   *  readout (D121-G: ST's `chatHistory-1 / assistant / 944 tokens` panel, with honest data). Content-free by
   *  construction (label + cost), which is the same posture that keeps `AssemblyBudgetSlice.text` empty for
   *  history: the transcript already renders those bytes, the preview only prices them. */
  readonly rows: readonly AssemblySectionRow[];
}

/** The per-chat macro name producer maps `renderHistoryMacros` needs to resolve a canon-history row's own
 *  macro stamps. Built by the engine after `loadCanonHistory` (the history's distinct ids aren't known in
 *  turn prep). */
export interface HistoryMacroNames {
  readonly characterNamesById: ReadonlyMap<CharacterId, RowCharacterName>;
  readonly personaNamesById: ReadonlyMap<PersonaId, RowPersonaName>;
}

/** The cue SHAPE delivered ahead of a reply and the role it went out in: the stamp a prefix-bound carry replays
 *  (`message_variants.cue` + `cue_role`, D262). */
export interface DeliveredCue {
  readonly text: string;
  readonly role: CueRole;
}

/** The cue replay a prefix-bound model with the `conversation` carry needs: each stored reply's delivered cue,
 *  keyed by slot, and whether this turn may send a cue that follows a user row as a turn-scoped system row (OR-10
 *  S2) rather than a user row (S2c). */
export interface CueReplay {
  readonly cues: ReadonlyMap<MessageId, DeliveredCue>;
  readonly turnScoped: boolean;
}

/** A streamed chunk from a role turn: text/reasoning deltas, the out-of-band honest-degrade `warning` and
 *  `runner_event` chunks, then one terminal final chunk carrying the generation economics.
 *
 *  The `warning` arm is the CHAT role's infra→domain warning hop (D41 no-silent-degrade). The runners raise
 *  resolve/wire drops as infra `WARNING_CODE` on `ChatResult.events`; the compose bridge
 *  (`createRunChatTurnBridge`) carries them here VERBATIM, in the infra vocabulary. Chat owns its own bus
 *  vocabulary and translates at the engine (`toChatWarning`) — the mirror of the IMAGE role's hop, where
 *  compose hands over a narrowed infra code and `verbs/generate-image.ts` re-maps it to a `ChatWarningCode`.
 *  Every infra code has a chat surface — the ten resolve/wire degradations ride the `settings_adjusted` carrier — and the translation stays exhaustive by
 *  `assertNever`, so a NEW infra code fails `tsc` until someone rules on it.
 *
 *  The warning rides WHOLE (`& ResolvedWarning`), not as a bare code: the structured half
 *  (`knob`/`appliedBudget`/`appliedEffort`) is the only thing that can tell a user WHICH setting the
 *  provider refused and what it used instead, and re-deriving it in the domain would be inventing a fact
 *  the resolver already knows. `message` rides too — operator prose for the wire-outcome ring, never a
 *  user surface. */
export type TurnStreamChunk =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "reasoning"; readonly text: string }
  | ({ readonly kind: "warning" } & ResolvedWarning)
  // Every other runner event, carried raw. `WARNING_CODE` is the resolve/wire DROP vocabulary, and these are not
  // drops of our settings: a refusal, a billed-model change, a denied tool, and the runner's diagnostics. The engine
  // decides which ones the room hears (`emitCapabilityDropWarnings`) and records all of them on the wire outcome.
  | { readonly kind: "runner_event"; readonly event: ChatRunnerEvent }
  | { readonly kind: "final"; readonly economics: TurnEconomics };

/** The post-generation economics a role turn reports, folded onto the variant. All optional: a runner that
 *  doesn't report a field leaves it absent, never a fabricated zero. */
export interface TurnEconomics {
  readonly content: string;
  readonly reasoning?: string | null;
  readonly model?: ModelId | null;
  readonly servedModel?: string | null;
  readonly tokenDetails?: TokenDetails | null;
  readonly responseCache?: ResponseCache | undefined;
  readonly usageLegs?: readonly GenerationUsageLeg[];
  /** ATTRIBUTION (§5.3b): the provider REGISTRY id and the connection row that generated this swipe — both
   *  denormalised onto the variant so a read outlives an edited or deleted connection. */
  readonly provider?: ProviderId | null;
  readonly connectionId?: UserConnectionId | null;
  readonly tokensIn?: number | null;
  readonly tokensOut?: number | null;
  /** Where the two counts above came from. Absent reads as `measured` when either count is present; a stopped
   *  reply's cut call is `estimated`, because no provider reported its usage. */
  readonly tokenProvenance?: TokenProvenance;
  readonly cacheReadTokens?: number | null;
  readonly cacheWriteTokens?: number | null;
  /** The reasoning share of `tokensOut` where the wire reports one; absent/null otherwise. */
  readonly reasoningTokens?: number | null;
  /** Where `reasoningTokens` came from: the agent-sdk's count is the runtime's estimate. */
  readonly reasoningTokenProvenance?: TokenProvenance;
  readonly costUsd?: number | null;
  /** `measured | estimated | unrecorded` — the SAME tuple as token provenance (§5.3c); a subscription's SDK
   *  cost is `estimated`, so a rollup never sums it with a metered provider's invoice. */
  readonly costProvenance?: TokenProvenance | null;
  /** The breakdown behind `costUsd` (the phase split, the BYOK gateway/upstream pair) — persisted as the
   *  `cost_details` sidecar, parsed by `costDetailsSchema` at any read seam. */
  readonly costDetails?: CostDetails | null;
  /** The model's own reasoning blocks WITH their per-wire provenance (`ChatResult.reasoningParts`) —
   *  persisted as `message_variants.reasoning_parts` so the next leg of a tool loop can replay verified
   *  reasoning; absent/null on a turn that reasoned nothing replayable. The read side (the assembly's
   *  re-materialization onto the assistant row) is `carryReasoning`'s (§8.8). */
  readonly reasoningParts?: readonly ChatReasoningPart[] | null;
  /** The tools the provider ran itself this turn (`ChatResult.providerItems`), persisted as
   *  `message_variants.provider_items` and sent back verbatim by a route that takes them. */
  readonly providerItems?: readonly ProviderExecutedItem[] | null;
  /** The reply's token logprobs (`ChatResult.logprobs`), persisted host-plane as `message_variants.logprobs`; absent
   *  on a turn that asked for none or reached a route that sent none. */
  readonly logprobs?: readonly TokenLogprob[] | null;
  readonly contextWindow?: number | null;
  readonly maxOutputTokens?: number | null;
  /** How many MODEL CALLS the backend made for this ONE chat turn (the provider contract's `numTurns` —
   *  the agent-sdk's agentic loop reports more than one whenever tools/structured/terminal channels ride; a plain
   *  single-shot completion reports 1). Renamed at this seam ON PURPOSE: "turn" already means a CHAT turn
   *  in every domain vocabulary, and the two counts are different things.
   *
   *  Its job is to make `tokensOut` READABLE: `tokensOut` is the SUM across those calls while
   *  `maxOutputTokens` is the PER-CALL ceiling, so without the denominator a multi-call turn looks like a
   *  backend ignoring the output cap. Consumed by the
   *  wire-outcome debug ring; absent/null on a runner that reports none. */
  readonly modelCalls?: number | null;
  readonly reasoningEffort?: IntentEffortLevel | null;
  readonly ttftMs?: number | null;
  /** The NORMALIZED reason (`NORMALIZED_FINISH_REASONS`) — every wire folds onto it; the two below are the raw
   *  upstream words kept as OPAQUE provenance (never compared, switched on or joined — §5.3c class 4). */
  readonly finishReason?: NormalizedFinishReason | null;
  readonly stopReason?: string | null;
  readonly terminalReason?: string | null;
  /** The upstream OpenRouter generation handle (`gen-…`) this turn billed under — the cost key,
   *  folded onto the variant. Absent/null on a backend that doesn't surface one (agent-sdk / responses). */
  readonly generationId?: ProviderGenerationId | null;
  /** The request ids the provider's response headers named (`ChatResult.requestIds`), stored in
   *  `message_variants.request_ids`. Absent/null where the response named none. */
  readonly requestIds?: RequestIds | null;
  /** The vendor's per-generation `system_fingerprint` (`ChatResult.systemFingerprint`) — the backend's model-mix
   *  identity for this generation, persisted as a top-level `message_variants.metadata` key. Absent/null where the
   *  wire reported none. Opaque provenance (§5.3c class 4): recorded, never compared. */
  readonly systemFingerprint?: string | null;
  /** The provider's rate-limit state for this generation, set only when it warned or refused
   *  (`ChatResult.rateLimit`); persisted as the `rate_limit` variant-metadata key. Absent/null for a plain allowance. */
  readonly rateLimit?: MessageRateLimit | null;
  /** The provider redacted this generation's reasoning (`ChatResult.reasoningRedacted`); persisted as the
   *  `reasoning_redacted` variant-metadata key and read back as `MessageView.reasoningRedacted`. */
  readonly reasoningRedacted?: boolean;
  /** The wire-opaque facts the normalized fields above cannot carry, ALREADY narrowed by the runtime to the
   *  closed per-wire union (§5.3c class 3): the ephemeral cache-creation TTL split, the subscription's
   *  warm-spare receipt, OpenRouter's upstream vendor and its pre-fee charge. Persisted under
   *  `message_variants.metadata.providerMetadata`; absent when the wire reported nothing. This is
   *  STATS-PLANE provenance and is deliberately NOT projected onto `MessageView` — a history read must not
   *  ship it to every client; a reader that wants it takes its own query. */
  readonly providerMetadata?: VariantProviderMetadata | null;
  /** The reducer-assembled model-emitted calls (`ChatResult.toolCalls`); the loop pivots on finishReason === "tool" and
   *  reads these. `null` when no tools rode this depth, so the terminal channel reads as missing, never as empty. */
  readonly toolCalls: readonly ToolCallInput[] | null;
  /** §6.7 INLINE REPLY PICTURES — what a chat model whose `output.modalities ∋ image` emitted BESIDE its
   *  prose this depth, in arrival order, each carrying the reply-text offset it arrived at. Still the raw
   *  provider payload (a data-URI/base64 blob or a provider URL): the bytes are not ours until the engine
   *  materializes them through the SSRF-safe belt and stores them in the host's CAS, which is also the only
   *  moment an `asset:` id exists to spell into the body. Absent on every text-only turn. */
  readonly replyImages?: readonly GeneratedImage[] | undefined;
  readonly textSignatures?: readonly TextSignature[] | undefined;
  /** The web sources the turn cited (`ChatResult.sources`), spans measured in THIS turn's reply text, in
   *  arrival order and never deduplicated — persisted as `message_variants.metadata.sources`. Absent on a turn
   *  that cited nothing. */
  readonly sources?: readonly ChatSource[] | undefined;
  /** Each phrase the native phrase ban cut (`ChatResult.wordCuts`), every leg's in leg order — persisted host-plane
   *  as `message_variants.metadata.wordCuts`. Absent on a turn the ban never cut. */
  readonly wordCuts?: readonly WordCut[] | undefined;
}

/** §6.7 — the emitted twin of a `TurnEconomics.replyImages` entry: one picture the engine has already
 *  materialized and stored, ready to become an `![alt](asset:<id>)` span. The `atChars` offset rides
 *  through from the provider's raw reply and is CLAMPED at the splice (`substrate/inline-reply-images`),
 *  because the receive tier rewrites those bytes in between. It lives here rather than beside the splice
 *  because a domain-internal shape's home is `contract/`. */
export type OrderedReplyImage = GeneratedImage & { readonly eventOrdinal: number };

/** A completed neutral reply's original tool/image order plus its closing event. */
export interface ReplyPartReceipt {
  readonly images: readonly OrderedReplyImage[];
  readonly callEvents: readonly number[];
  readonly endEvent: number;
}

export interface PlacedInlineImage {
  readonly eventOrdinal?: number;
  readonly thoughtSignature?: string | undefined;
  readonly assetId: AssetId;
  readonly atChars: number;
}

/** Canonical image splice and the original prose boundaries projected through it. */
export interface InlineReplyImageProjection {
  readonly content: string;
  readonly offsets: readonly number[];
}

/** A host-only regex warning's payload: one script a pass did not apply, or the count left unnamed past the cap. */
export type RegexNotice = ChatRegexNotAppliedWarning | ChatRegexNotAppliedOverflowWarning;

/**
 * A turn's (or one edit's) record of the host scripts its passes did not apply (D53). Each script and cause is
 * recorded once for the episode's life, however many rows, entries or speakers report it; the pass is where it was
 * first seen. Only the first `REGEX_NOT_APPLIED_NAMED_MAX` are named; past that the episode keeps a count and builds
 * nothing per notice. A turn's round shares one episode across its speakers. A preview build carries none, so it
 * records nothing.
 */
export interface RegexNoticeEpisode {
  /** Record one `onScriptFailure`. `scripts` is the list the pass was given: the script is named by finding its
   *  stored row in that list by identity, never by its pattern. */
  readonly note: (pass: RegexServerPass, err: unknown, script: RegexScriptInput, scripts: readonly RegexScriptRow[]) => void;
  /** The named notices recorded since the last take, in the order they were first seen, then one overflow notice
   *  when any went unnamed since the last take. */
  readonly take: () => readonly RegexNotice[];
}

/**
 * The immutable per-turn context (RESOLVE+GATHER produce it; BUILD+SHAPE take it + a speaker and return a
 * prompt, never mutating it). A per-speaker round re-derives SHAPE off this immutable prep — no shared-ctx
 * mutation.
 */
export interface TurnPrep {
  readonly attachmentQuality?: AttachmentQuality | undefined;
  /** The claim the turn's verb took on the room this turn runs in (D166). Its room keys the lock, the canon persist and
   *  every bus event; the canon commit and the rpg flush write under it, so no turn writes a room it did not claim. */
  readonly claim: RoomClaim;
  readonly assembleContext: AssembleContext;
  readonly connection: Resolved<"chat">;
  /** The initiator who owns attribution and abort. The caller (`Principal.userId`) need not be the initiator. */
  readonly triggeredBy: UserId;
  /** The frozen room host whose connection funds every inference call belonging to this turn. */
  readonly funderUserId: ConsentingHostId;
  /** The same frozen host as the assembly and tool principal. */
  readonly runAsUserId: ConsentingHostId;
  /** The turn's origin (the cascade guard's non-human-initiator seam). Absent ⇒
   *  a human turn (`'human'`/depth 0 — the DB column defaults), so every human/character/agent verb stays
   *  byte-identical. An automation `requestTurn` threads `'automation'` + `parentDepth + 1`; the engine
   *  stamps both onto the reply slot (new-slot only — a swipe/continue re-voices nothing), and `getTurnOrigin`
   *  reads them back. NOT a bus-event field (the D19/D50 allowlist). */
  readonly initiator?: TurnInitiator | undefined;
  readonly automationDepth?: number | undefined;
  readonly kind: TurnKind;
  /** The host's `UserSettings.chat.customStoppingStrings`, merged into the generation request's
   *  stop set at the pipeline REQUEST seam (never mutating the preset's params). Absent/empty ⇒ the request stop is
   *  exactly the preset's `stop` — byte-identical to a host who never set custom stops. */
  readonly extraStopSequences?: readonly string[] | undefined;
  /** The resolved host memory config — the same resolution recall reads. Threaded so a host who disabled
   *  memory doesn't pay the summarizer/embed every turn. Absent falls back to the build's baked defaults;
   *  mode:"off" skips the whole build. */
  readonly memoryConfig?: MemoryConfig | null | undefined;
  /** The ROUND-LEVEL recall inputs (gathered once) the engine re-runs `recallMemory` with PER SCOPED SPEAKER —
   *  each real speaker's OWN bucket + its join/leave `witnessing` horizons (D6). Absent / null ⇒ no per-speaker
   *  recall (merged/narrator/solo, memory off, or an empty roster) ⇒ the round-level `assembleContext.memory` stands
   *  byte-identically. Shared across the round's speakers (the recent-window + name-map are speaker-invariant). */
  readonly memoryRecall?: MemoryRecallInputs | null | undefined;
  /** The round's record of host regex scripts its passes did not apply, shared across its speakers like
   *  `memoryRecall`: USER_INPUT and WORLD_INFO recorded at the gather, the reply and history legs at each speaker's
   *  pipeline. The engine drains it into host-only warnings. Absent ⇒ nothing to tell. */
  readonly regexNotices?: RegexNoticeEpisode | undefined;
  /** The per-turn user-macro RENDER registry (WAVE MU delivery) — handler CLOSURES capturing this turn's
   *  resolved input bindings, so it is SERVER-ONLY and rides HERE, NEVER on the serializable
   *  `assembleContext` (a client-imported contract shape). Absent ⇒ the preset authored no user macros ⇒
   *  every render seam falls back to the process `globalMacroRegistry` (byte-identical). Shared by reference
   *  across a group round's speakers (one resolution per round). */
  readonly macroRegistry?: MacroRegistry | undefined;
  /** The turn's effective user-macro draw record (frozen ∪ fresh) — resolved ONCE at registry build and
   *  immutable for the round; persisted onto EVERY committed variant (so a swipe of any speaker's row
   *  replays it). Absent ⇒ the turn drew nothing. */
  readonly userMacroDraws?: UserMacroDraws | undefined;
  /** The roster character this single turn voices; null for a non-character turn. */
  readonly speakerCharacterId: CharacterId | null;
  /** A synthetic trailing user turn (regen prompt/continue nudge); null for a plain send. */
  readonly appendUserTurn?: string | null | undefined;
  /** `true` ⇒ {@link TurnPrep.appendUserTurn} exists ONLY because the wire cannot continue the model's own
   *  trailing row — it is the FALLBACK spelling of "keep going", not an instruction the user asked for. The
   *  pipeline DROPS it on a wire that honors assistant prefill, delivering the partial assistant row for the
   *  model to continue instead (which is what a continue means; a trailing `[Continue…]` user row asks for a
   *  NEW message). Set by the `continue` verb alone: an impersonate nudge steers a USER-voiced draft and a
   *  response nudge asks for a REPLY to the last row — neither is a continuation, and both must survive on
   *  every wire. Absent/false ⇒ the tail rides exactly as it always has. */
  readonly appendUserTurnIsContinuationFallback?: boolean | undefined;
  /** The group nudge, set only on a multi-speaker round; null for the single-speaker core. */
  readonly groupNudge?: string | null | undefined;
  /** The union of gather-contributed tool names. Absent/empty means no tools ride, and the loop degenerates
   *  to one runChatTurn call. */
  readonly attachedToolNames?: readonly string[] | undefined;
  /** The TERMINAL wire tools a game turn's gather contributed (R1 — the folded state extraction): mounted on
   *  the wire with `tool_choice:"auto"`, never resolved/executed/recursed on, their co-emitted calls handed
   *  back to the contributor. Threaded ONLY by the PERSISTING lifecycle (`executeTurn`) — a non-persisting
   *  draft (`generateText`, the impersonate composer fill) has no committed slot to fold onto, so it must
   *  never spend the model's attention on state tools. Absent ⇒ byte-identical to today. */
  readonly terminalTools?: readonly ChatTool[] | undefined;
  /** The M2 card wire knob a game turn's gather contributed (parity-plus §3.5) — threaded to
   *  `runTurnPipeline.cardKeepLastX`. ABSENT ≠ ZERO: absent ⇒ NO window (a chat with no rpg game contributes
   *  nothing, so every stored card rides the wire whole); `0` ⇒ keep none, every history card collapses to its
   *  stub (an rpg game's own default); `n` ⇒ the newest n ride whole. */
  readonly cardKeepLastX?: number | undefined;
  /** D58 slot-adjacency verdict: is this turn (re)generating the assistant slot that DIRECTLY
   *  responds to the latest user message? The engine marks the turn dice-eligible (`ctx.rpg.markDicePreRollEligible`)
   *  after minting `turnId` when true, so the player's queued d20 feeds the FIRST skill check of a send /
   *  deferred-drain / swipe-of-that-slot but never a later GM/auto/arbiter round. Absent ⇒ false (ineligible). */
  readonly respondsToLatestUserTurn?: boolean | undefined;
  /** The caller's loaded membership for chat-scoped tool ceilings; absent until a chat-scoped registrant exists. */
  readonly toolMembership?: ChatMembership | undefined;
  /** The chat-level recurse cap; absent means the engine applies the seed default. */
  readonly toolRecurseLimit?: number | undefined;
  /** The per-speaker two-axis SHAPE, set by the group round driver; absent falls back to the single-speaker
   *  core's pinned default. */
  readonly shape?: TurnSpeakerShape | undefined;
  /** The persist mode (see {@link TurnPersist}); absent means new-slot assistant. */
  readonly persist?: TurnPersist | undefined;
  /** Lock-free execution — generate runs concurrent with a locked send. Absent/false means the locked path. */
  readonly lockFree?: boolean | undefined;
  /** The CALLER already emitted `turnAccepted` for this turn under this id — the client's turn slot is OPEN, and
   *  every lifecycle event of the turn carries the id. Only the engine
   *  knows whether `turnStarted` fired, so it owns closing that slot on a PRE-START refusal (lock contention /
   *  consent / budget / a missing persist target): those paths emit `turnAborted` instead of throwing silently,
   *  or the acceptance strands as a stuck Stop button. ABSENT ⇒ nobody opened a slot ⇒ pre-start refusals stay bus-SILENT exactly as before. */
  readonly acceptedTurnId?: ChatTurnId | undefined;
  /** The caller's abort signal, threaded engine → pipeline → runChatTurn (and → the pre-turn compaction, which
   *  is awaited before dispatch). THIS SIGNAL IS WHAT PROVES A CANCELLATION: a post-start throw with
   *  the signal SETTLED is `turnAborted(reason:"user"|"stale"|"shutdown")` and returns the aborted outcome; with the
   *  signal un-settled it is a fault — `turnAborted(reason:"error")` and a rethrow — however the error is
   *  NAMED. Absent ⇒ nothing can cancel this turn, so every post-start throw is a fault. */
  readonly signal: AbortSignal;
}

/**
 * The injected per-turn driver the composition root builds once and hands the verbs. `runTurn` executes the
 * lifecycle shell and resolves with the {@link TurnOutcome}; streaming deltas fan out over the chat bus, not
 * the return value.
 *
 * `generateText` is the NON-PERSISTING sibling: it runs the same assemble→shape→generate half (with the same
 * consent + budget belts a real turn pays) and STREAMS the generated text — acquiring NO lock, writing NO
 * canon slot, emitting NO bus event. It backs the composer-fill flows (guided impersonate drafts the user's
 * next line INTO the composer for review; nothing is committed until the user sends). `onText`, when supplied,
 * receives each TEXT delta AS IT ARRIVES off the generation stream (reasoning deltas excluded) so a caller can
 * stream the generation progressively into the composer; absent ⇒ deltas dropped, only the pipeline runs.
 */
export interface TurnEngine {
  readonly runTurn: (prep: TurnPrep) => Promise<TurnOutcome>;
  readonly generateText: (prep: TurnPrep, onText?: (text: string) => void) => Promise<void>;
}

/** The scope of a deferred-turn drain (Part III §5). `all` = the boot reclaim (every chat's queued turns);
 *  `hostUserId` = the host-return drain (only the turns funded by the returning host's box). Neither carries
 *  a `principal` — a drain is system-triggered, and the durable `pending_turns` row IS the authorization
 *  (it was minted by a `send` that already cleared `requireParticipant`). */
export type DrainDeferredTurnsScope = { readonly all: true } | { readonly hostUserId: UserId };

/** `drainDeferredTurns` — how many queued turns RAN (arbitrated + drove a round) vs. were DROPPED (a
 *  re-validation refusal: consent/budget/gone-chat). Both outcomes consume the durable row. */
export interface DrainReport {
  readonly ran: number;
  readonly dropped: number;
}

/** `compact` — the portable compaction marker produced: the summary text + the seq it covers through, and
 *  whether this call actually rewrote the marker (`false` for an idempotent no-op / an all-hidden span / an
 *  empty generation the caller must surface). A rewrite always covers a real seq; a no-op reports the stamp it
 *  left, `null` when the chat was never compacted, and carries no summary: the room's stored marker is the one
 *  home of a summary this call did not write. */
export type CompactResult = ChatCompactResult;

/** The standalone `reactAsCharacter` op (`verbs/reactions.ts::createReactAsCharacter`) — NOT a
 *  `ChatService` member (its one consumer is the composition root's `react` tool definition; see
 *  `contract/params.ts::ReactAsCharacterParams`). */
export type ReactAsCharacterOp = (params: ReactAsCharacterParams) => Promise<ReactAsCharacterResult>;

export interface StartChatData extends Omit<WireStartChatResult, "chat"> {
  readonly chat: ChatDetailData;
}
export interface ForkData extends Omit<WireForkResult, "chat"> {
  readonly chat: ChatDetailData;
}
export interface RedeemInviteData extends Omit<WireRedeemInviteResult, "chat"> {
  readonly chat: ChatDetailData;
}
