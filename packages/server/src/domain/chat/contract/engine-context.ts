// The engine's actual capabilities: frozen turn inputs and execution, never request authorization.

import type {
  DurableChatBusEvent,
  PromptTransformEnv,
  PromptTransformPoint,
  PromptTransformResult,
  ProviderWaitBusEvent,
  ToolCallRecord,
} from "@orb/contracts/chat";
import type { ChatMembership } from "@orb/contracts/identity";
import type { AttachmentQuality } from "@orb/contracts/inference";
import type { ReplyPictureSink } from "@orb/contracts/tool-use";
import type { StatementToken } from "@orb/db/wiring";
import type { ChatToolDefinition, GeneratedImage, InferenceRuntime, Resolved, ToolCallInput, WordedIntentOp } from "@orb/inference";
import type { ContentImageRef } from "@orb/kit/content";
import type { AssetId, CharacterId, ChatId, ChatTurnId, ConsentingHostId, MessageAssetId, MessageId, MessageVariantId, UserId } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { ExecuteRegexScriptsArgs } from "@orb/kit/regex";
import type { TimerScheduler } from "@orb/kit/time";
import type { Logger, TraceRing, WireOutcome } from "#foundation/observability";
import type { ChatAccountingContext } from "./accounting-context.ts";
import type { BuildTurnMemoryArgs, MemoryRecallResult, RecallMemoryArgs, WitnessInterval } from "./memory.ts";
import type { ChatOwnerReads } from "./owner-reads.ts";
import type { CompactResult, ResolvedMediaRef, TurnRequest, TurnStreamChunk } from "./results.ts";
import type { RpgTurnOps } from "./rpg-turn.ts";

/** One leg pass of the watchdog: it applies scripts the way the kit executor does, each text in one watchdog entry,
 *  every entry drawing on the pass's one time budget (D53). */
export interface RegexPassOp {
  readonly execute: (args: ExecuteRegexScriptsArgs) => string;
}

/** Open one leg pass. Open a pass per leg run, never per turn. `rows` is the history leg's row count, which the
 *  budget grows with; a single-text leg passes none. */
export type OpenRegexPassOp = (rows?: number) => RegexPassOp;

/** The turn-bound image resolver: room and quality are already closed over. */
export type ResolveTurnImageUrlOp = (ref: ContentImageRef) => Promise<ResolvedMediaRef | null>;

/** Per canon slot, the asset ids the model emitted inside that slot's own generation. Lazy: a history with no `asset:` span never awaits it. */
export type LoadInlineReplyAssetIdsOp = () => Promise<ReadonlyMap<MessageId, ReadonlySet<AssetId>>>;

/** Reserves `count` consecutive receipt event ordinals and returns the first. */
export type ReserveReceiptEventsOp = (count: number) => number;

/** The deployment's prompt-cache depth floor, read per turn so an admin change governs the next request with no
 *  restart. */
export type PromptCacheMinDepthOp = () => number;

/** The inter-turn delay the auto-mode chain waits on. */
export type DelayOp = (ms: number) => Promise<void>;

/** Durable-first chat-bus append; every collaborator that emits canon events takes this one shape.
 *  `continuedBody` is the stored text a continue's `turnStarted` resumes. It warms the member stamper and is never
 *  written or fanned: a continue's own stream can open inside a hidden tag that body left unclosed. */
export type EmitDurableChatEventOp = (event: DurableChatBusEvent, continuedBody?: string) => Promise<void>;

/** The live-only fan of a turn's first-token wait phase. Synchronous, never throws into the turn path. */
export type EmitProviderWaitOp = (event: ProviderWaitBusEvent) => void;

// Detail changes the room row; extra recipients include members just removed from its roster.
interface EmitChatChangedOptions {
  readonly detail?: boolean;
  readonly extraUserIds?: readonly UserId[];
}
/** Best-effort chat-list fan to every present member, never a turn failure. */
export type EmitChatChanged = (chatId: ChatId, options?: EmitChatChangedOptions) => Promise<void>;
/** Publish one `chatsChanged` to one user's bus channel; `chatId` present means the event names the chat. */
export type PublishChatChangedOp = (userId: UserId, chatId: ChatId | undefined) => void;
/** Runs the already-resolved turn route without accepting request authorization. */
export type RunChatTurnOp = (req: TurnRequest) => AsyncIterable<TurnStreamChunk>;

/** Execution carries the frozen host and initiator, not a request Principal. */
export interface ChatToolExecFrame {
  readonly runAsUserId: ConsentingHostId;
  readonly triggeredBy: UserId;
  /** The turn's channel for its image tool's pictures; the reply attaches what it collected after its prose. `null`
   *  for a generation that writes no reply. */
  readonly attachReplyPictures: ReplyPictureSink | null;
  readonly chatId: ChatId;
  readonly membership: ChatMembership | null;
  readonly turnId: ChatTurnId;
  /** The turn's own cascade depth, the depth a tool it calls is invoked at. */
  readonly automationDepth: number;
  readonly signal: AbortSignal;
}

/** Bound to one turn; individual tool failures remain ordered errors-as-data. */
export type BoundToolExecution = (calls: readonly ToolCallInput[]) => Promise<readonly ToolCallRecord[]>;

/** Set identity remains private to its owning registry. */
export interface ChatToolSet {
  readonly toToolDefinitions: () => readonly ChatToolDefinition[];
  readonly prepareExecution: (frame: ChatToolExecFrame) => Promise<BoundToolExecution>;
}

export interface ChatToolOps {
  /** Resolve on the frozen host's shelf: identical names can belong to different installers. */
  readonly resolveTools: (driverUserId: UserId, names: readonly string[]) => ChatToolSet;
}

/** A failed transform skips; a deliberate refusal remains distinct in the typed result. */
export type ApplyPromptTransformsOp = (point: PromptTransformPoint, env: PromptTransformEnv, draft: string) => Promise<PromptTransformResult>;

// Null omits a gone or policy-blocked attachment instead of sending an unauthorized reference.
export type ResolveImageUrlOp = (params: {
  readonly chatId: ChatId;
  readonly ref: ContentImageRef;
  readonly quality?: AttachmentQuality | undefined;
  readonly signal: AbortSignal;
}) => Promise<ResolvedMediaRef | null>;

// Store in the frozen host's CAS so every room member can read it; compose owns SSRF and byte validation.
// Null drops only the refused picture, never the model's prose or a dangling canon asset reference.
type StoreInlineReplyImageOp = (
  ownerId: UserId,
  image: GeneratedImage,
  signal: AbortSignal,
  automationDepth: number,
) => Promise<{ readonly assetId: AssetId } | null>;

/** D337 — automation's upserts for one turn's global writes, unexecuted, for the reply's commit batch; the writes the
 *  caps refuse are only counted, for the warning. Last write per key wins. */
export type GlobalVariableWriteStatementsOp = (
  ownerId: UserId,
  writes: readonly { readonly key: string; readonly value: string }[],
) => Promise<{
  readonly statements: readonly StatementToken[];
  readonly droppedCount: number;
}>;

export interface EngineContext
  extends Pick<ChatAccountingContext, "db" | "now" | "applyStatsDelta" | "settleRetainedChatRebase" | "resolveRetainedChatAccountingScope"> {
  readonly logger: Logger;
  /** The character, persona and asset rows chat reads, built by their owner domains. */
  readonly ownerReads: ChatOwnerReads;
  /** The root's trace ring the engine's detached post-turn roots seal into. */
  readonly traces: TraceRing;
  readonly timers: TimerScheduler;
  readonly backgroundSignal: AbortSignal;
  readonly trackBackground: (settled: Promise<void>, chatId: ChatId) => void;
  /** The wire-capture outcome recorder; compose wires it only when wire capture is on. */
  readonly recordTurnOutcome?: (outcome: WireOutcome) => void;
  readonly newMessageId: () => MessageId;
  readonly newMessageVariantId: () => MessageVariantId;
  readonly newMessageAssetId: () => MessageAssetId;
  readonly newChatTurnId: () => ChatTurnId;
  readonly emitChatChanged: EmitChatChanged;
  readonly openRegexPass: OpenRegexPassOp;
  /** The service PRNG the turn-stage macro context draws `{{random}}`/`{{roll}}`/`{{pick}}` from. */
  readonly prng: RandomSource;
  readonly passageCounter: InferenceRuntime["catalogs"]["passageCounter"];
  readonly runChatTurn: RunChatTurnOp;
  /** A turn's word lists expanded once: the value its turn route is asked with and its request sends. */
  readonly wordedIntent: WordedIntentOp;
  readonly tools: ChatToolOps | null;
  readonly resolveImageUrl: ResolveImageUrlOp;
  readonly storeInlineReplyImage: StoreInlineReplyImageOp;
  readonly promptTransforms: ApplyPromptTransformsOp | null;
  readonly rpg: RpgTurnOps | null;
  readonly globalVariableWriteStatements: GlobalVariableWriteStatementsOp;
}

// Collect forbidden keys before intersecting so a narrow union member cannot hide a wider one.
type EngineContextAuthorityKeys<Context extends EngineContext> = Context extends EngineContext ? Exclude<keyof Context, keyof EngineContext> : never;
type EngineRpgAuthorityKeys<Ops extends RpgTurnOps | null> = Ops extends RpgTurnOps ? Exclude<keyof Ops, keyof RpgTurnOps> : never;

/** Reject extra authority on every inferred producer alternative, including its nested RPG port. */
export type EngineContextInput<Context extends EngineContext> = Context &
  Record<EngineContextAuthorityKeys<Context>, never> & {
    readonly rpg: (NonNullable<Context["rpg"]> & Record<EngineRpgAuthorityKeys<Context["rpg"]>, never>) | null;
  };

/** Composition binds memory and compaction outside the engine; no callback accepts a chat context. */
export interface EngineDeps {
  readonly emit: EmitDurableChatEventOp;
  readonly emitProviderWait: EmitProviderWaitOp;
  readonly holder: string;
  readonly lockTtlMs: number;
  readonly generateMemory: (args: BuildTurnMemoryArgs) => Promise<void>;
  readonly loadWitnessHorizons: (chatId: ChatId, characterId: CharacterId) => Promise<WitnessInterval[]>;
  readonly recallMemory: (args: RecallMemoryArgs) => Promise<MemoryRecallResult>;
  readonly runCompaction: (args: {
    readonly chatId: ChatId;
    readonly connection: Resolved<"chat">;
    readonly ownerId: UserId;
    readonly coveragePoint?: number | undefined;
    readonly instructions?: string | undefined;
    readonly signal: AbortSignal;
  }) => Promise<CompactResult>;
}
