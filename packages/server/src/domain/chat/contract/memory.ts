import type { ChatBusEvent, MemoryBackfillResult, MemoryRecallSlice } from "@orb/contracts/chat";
import type { MemoryEmbedSpace } from "@orb/contracts/embeddings";
import type { MemoryRetrievalMode } from "@orb/contracts/search";
import type { CharacterId, ChatDigestId, ChatId, ConsentingHostId, EmbedGenerationId, PersonaId, UserId } from "@orb/kit/ids";
import type { MessageKind } from "@orb/kit/message-author";
import type { MessageRole } from "@orb/kit/message-role";
import type { RecorderFilter } from "#foundation/observability";

// domain/chat/contract/memory — the type HOME for the `memory/` subsystem, which imports its types from here. These
// are subsystem-internal (they never cross a package boundary — the cross-domain wire shapes are
// `MemoryQueryOptions`/`BlockKey` in `@orb/contracts/search`, and the corpus-sweep RESULTS at the bottom of this file,
// which DERIVE `@orb/contracts/chat`).
//
// IMPORT DIRECTION — THIS FILE IS A LEAF, AND THAT IS THE RULE, NOT AN ACCIDENT. `context.ts` (the chat
// domain's contract hub) imports FROM here; this file imports NOTHING from a sibling in `contract/`. The one
// time a type was declared in `context.ts` and pulled back here (`MemoryEmbedSpace`) it closed three
// `no-circular` rings at once — `context.ts` → {`memory.ts`, `results.ts` → `memory.ts`, `foreign.ts` →
// `memory.ts`} → `context.ts`. `import type` does NOT exempt an edge from dependency-cruiser. So: a
// subsystem-internal SHAPES stay HERE and `context.ts` imports them downward. The cross-domain
// `MemoryEmbedSpace` receipt now homes in `@orb/contracts/embeddings`; chat and reindex consumers derive
// that same receipt without importing either domain barrel. Chat-specific injected ops stay in `context.ts`.
//
// NO `ownerId` anywhere (D20 — the substrate derives owner via the chat FK, never a stamp); the scope key is
// `scopedCharacterId`, ALWAYS a real `CharacterId` (inv 8 — solo's seated character / the synthetic group-as-character
// `__group__${chatId}` for solo/merged/narrator / a per-witnessing seated character under scoped; NO `''` sentinel,
// NO NULL — §4). The canonical retrieval-mode axis DERIVES `MemoryRetrievalMode` (no inline union re-spell).

/** The raw (partial) memory tuning — the admin-set `AppSettings.memoryDefaults` shape, every field optional.
 *  `resolveCfg` (constants.ts) fills the gaps from `DEFAULTS`. Re-spelled here (not imported from
 *  `@orb/contracts/settings`) so the subsystem owns exactly the knobs it consumes — the canonical mode axis
 *  still DERIVES `MemoryRetrievalMode` from `@orb/contracts/search` (no inline union re-spell). */
export interface MemoryConfig {
  readonly blockSize?: number | undefined;
  readonly verbatimWindow?: number | undefined;
  readonly queryWindow?: number | undefined;
  readonly mode?: MemoryRetrievalMode | undefined;
  readonly fanOut?: number | undefined;
  readonly maxTier?: number | undefined;
  readonly retrieveK?: number | undefined;
  readonly rerankTo?: number | undefined;
  readonly minScore?: number | undefined;
  readonly keywordMatch?: boolean | undefined;
}

/** The fully-resolved config every build/recall step reads (no optionals — `resolveCfg` guarantees a value
 *  for each knob from `DEFAULTS`). */
export interface ResolvedMemoryConfig {
  readonly blockSize: number;
  readonly verbatimWindow: number;
  readonly queryWindow: number;
  readonly mode: MemoryRetrievalMode;
  readonly fanOut: number;
  readonly maxTier: number;
  readonly retrieveK: number;
  readonly rerankTo: number;
  readonly minScore: number;
  readonly keywordMatch: boolean;
}

/** The egocentric memory bucket (§4): which "pile" a build writes / a recall reads. `scopedCharacterId` is
 *  ALWAYS a real `CharacterId` (inv 8): the synthetic group-as-character for the shared bucket (solo/merged/
 *  narrator — everyone sees everything), or a seated character's id for a scoped-group per-character bucket
 *  (egocentric-only recall). `isGroup` rides onto the digest row (`chat_digests.isGroup`, the analytics split).
 *  Derived by the engine at compose from `cardScope` + the active speaker — NOT a branch here (D16:
 *  solo keys the same way as merged-of-one, just with the seated character vs the synthetic group char). */
export interface MemoryScope {
  readonly chatId: ChatId;
  readonly scopedCharacterId: CharacterId;
  readonly isGroup: boolean;
}

/** One canon message memory reads (slot ⋈ selected variant — D26). The stable speaker identity
 *  (`characterId`/`authorUserId`) AND the authoring `personaId` (D-100 stamp) both fold into the content
 *  hash — rename-robust but re-attribution-AWARE across BOTH axes: a `{{char}}` re-voice (characterId) and a
 *  `{{user}}` persona reattribution (personaId) each bust the block hash so the digest self-heals (was
 *  persona-blind before — a persona re-stamp was a silent no-op on memory). `personaId` also drives the
 *  transcript BODY's `{{user}}`/`{{persona}}` resolution (via `resolveRowMacros`) so the summarizer/embedding
 *  sees the real persona name, never the literal macro. `content` is the verbatim (raw-macro) body. */
export interface MsgRow {
  readonly seq: number;
  readonly role: MessageRole;
  /** The row's DECLARED purpose (D129) — the transcript LABEL dispatches on it (`speakerLabel`), so a narrator
   *  recap is labelled as the narrator even after its synthetic authoring card is deleted and its `characterId`
   *  SET-NULLs. Deliberately NOT folded into {@link blockHash}: kind is immutable per row (no writer re-stamps
   *  one), so folding it would only change every stored hash for nothing. */
  readonly kind: MessageKind;
  readonly characterId: CharacterId | null;
  readonly authorUserId: UserId | null;
  readonly personaId: PersonaId | null;
  readonly content: string;
}

/** The ROUND-LEVEL recall inputs the engine re-runs `recallMemory` with PER SCOPED SPEAKER (the per-speaker
 *  witnessed recall). Gathered ONCE at round assemble (the recent window + character name map + the shared
 *  group-as-character bucket are all speaker-invariant); the engine varies only `scopedCharacterId` + the
 *  speaker's join/leave `witnessing` horizons, so a scoped speaker recalls its OWN egocentric, horizon-filtered
 *  memory while merged/narrator/solo rounds keep the round-level shared recall byte-identically. `null` when
 *  there is no character to key on (memory off / an empty roster) — the engine then leaves `memory` untouched. */
export interface MemoryRecallInputs {
  /** The consenting host the round-level recall searched under, so the per-speaker re-run spends the same account. */
  readonly hostUserId: ConsentingHostId;
  /** The shared (group-as-character) bucket — the round-level merged recall keyed on it. */
  readonly groupCharacterId: CharacterId;
  /** The recent window (oldest→newest) the mixB/mixC egocentric query is built from. */
  readonly recent: readonly MsgRow[];
  /** The character name map the egocentric query prefixes speakers with. */
  readonly names: ReadonlyMap<CharacterId, string>;
  /** The resolved memory config the round-level recall used (so the per-speaker re-run matches its tuning). */
  readonly config: MemoryConfig | null;
  /** Turn-scoped rerank-degrade state shared by the round recall and every per-speaker recall. It owns the
   * one-warning boundary: many failed reranks in one turn collapse to one notice, while the next turn gets a
   * fresh episode and may report a continuing outage again. */
  readonly warningEpisode: TurnRetrievalWarningEpisode;
  /** The live-window cutoff seq (the PREVIOUS turn's canon fit boundary) — the per-speaker re-run applies the
   *  SAME live-window trim the round-level recall did, so a scoped speaker never re-injects a still-verbatim
   *  scene either. Absent ⇒ no prior boundary stamp ⇒ no trim. */
  readonly liveWindowCutoffSeq?: number | undefined;
}

/** The narrow stateful seam between a turn's RETRIEVAL and the engine-owned chat bus. The gather reports the
 *  outage; the engine takes it after `turnStarted`, exactly once per class for this turn.
 *
 *  NAMED FOR THE TURN, NOT FOR MEMORY. It was `TurnRetrievalWarningEpisode` while recall was its only
 *  producer; the databank slot's gather now reports into the SAME episode, because one turn losing both its
 *  retrieval slots to one unqueryable vector space owes the user ONE notice, not two. It is declared here (a
 *  memory file) only because `MemoryRecallInputs` above carries it and `contract/context.ts` imports THIS
 *  file — the arrow runs one way.
 *
 *  INDEPENDENT CLASSES, deliberately not collapsed into one flag: a rerank outage means the turn DID
 *  retrieve and lost only the cross-encoder order (`memory_rerank_unavailable` for recall,
 *  `databank_rerank_unavailable` for the documents slot), while an unqueryable space
 *  means nothing was retrieved at all (`retrieval_index_unavailable`). Different sentences; one turn can hit
 *  both, and each latches independently. */
export interface TurnRetrievalWarningEpisode {
  readonly reportRerankUnavailable: () => void;
  readonly takeRerankUnavailable: () => boolean;
  /** The databank slot's reranker failed after its vector retrieval succeeded; its own class, because the user's
   *  fix and the sentence differ from memory recall's. */
  readonly reportDatabankRerankUnavailable: () => void;
  readonly takeDatabankRerankUnavailable: TurnRetrievalWarningEpisode["takeRerankUnavailable"];
  /** The owner's vector space refused the query — mid-move, or no embed connection bound. */
  readonly reportIndexUnavailable: () => void;
  readonly takeIndexUnavailable: TurnRetrievalWarningEpisode["takeRerankUnavailable"];
}

/** A complete, aged-out block of canon (the `blockSize`-message digest/segment unit). `blockIdx` is the
 *  fixed-width index within the chat; the rows are the block's messages oldest→newest. */
export interface BlockSpan<R extends Pick<MsgRow, "seq"> = MsgRow> {
  readonly blockIdx: number;
  readonly seqStart: number;
  readonly seqEnd: number;
  readonly rows: readonly R[];
}

/** The three token quantities the summarizer token-guard fits a block against (`generate/substrate/token-guard`
 *  `fitBlockToBudget`). Bundled because they are ONE budget read together — the transcript room is
 *  `contextTokens - systemPromptTokens - outputReserveTokens`, and three bare positional numbers at a call
 *  site are silently swappable. `outputReserveTokens` is the SAME `max_tokens` the summarize request sends
 *  (the one-home rule: the caller resolves the output cap of the funder's summarize options). */
export interface SummarizerBudget {
  readonly contextTokens: number;
  readonly systemPromptTokens: number;
  readonly outputReserveTokens: number;
}

/** A `chat_digests` row as memory reads it — the NON-vector facets (the `embedding`/`hubScore`/`model`/`dim`
 *  columns are search's/discovery's, never read here). `contentHash` is the staleness key; `text` is the
 *  stored distilled body (§2b) that fills `{{memory}}`; `topicAnchor` + `keywords` are the retrieval facets
 *  (used for the consolidation delta prompt). `scopedCharacterId` is a real `CharacterId` (inv 8). `generationId` is
 *  the embed space the row was built in: its block index counts blocks on that space's grid, so the span a block
 *  covers is read from the segments of the same generation. */
export interface DigestRow {
  readonly id: ChatDigestId;
  readonly generationId: EmbedGenerationId;
  readonly scopedCharacterId: CharacterId;
  readonly tier: number;
  readonly blockIdx: number;
  readonly text: string;
  readonly contentHash: string;
}

/** The outcome of a build pass (digests or segments) — written = newly stored (or re-stored on a hash diff). */
export interface MemoryPassCounts {
  readonly written: number;
}

/** The mutable tier-0 pass tally (the observability counts a build trace reports through `logBuild`). */
export interface Tier0Counts {
  written: number;
  skipped: number;
  skippedTokenGuard: number;
  skippedEmpty: number;
}

/** The SEGMENT pass's fold — {@link MemoryPassCounts} plus the blocks that could not be CHUNKED into the embed
 *  model's window at all (a block past the pathological ceiling, `MAX_SEGMENT_CHUNKS_PER_BLOCK`). Those are
 *  skipped WHOLE and counted here, never truncated into a vector that claims a seq-span it never read (owner
 *  ruling); an ordinary oversized block is CHUNKED and loses nothing. The count rides the sweep
 *  result + the workload progress copy so a skipped block is a recorded fact, never a silent gap in memory. */
export interface SegmentPassCounts extends MemoryPassCounts {
  readonly skippedOverWindow: number;
}

/** ONE in-budget piece of a verbatim block — a `chat_segments` row. `chunkIdx` is its position within
 *  the block (0 for the overwhelming majority: one chunk covers the whole block); `(seqStart, seqEnd)` is the
 *  HONEST span of messages the `text` contains — chunks cut at message boundaries, and a single message
 *  bigger than the window yields pieces that all carry that one message's seq. */
export interface SegmentChunk {
  readonly chunkIdx: number;
  readonly seqStart: number;
  readonly seqEnd: number;
  readonly text: string;
}

/** One presence interval of a character in a chat (the join/leave WITNESSING horizon — D55). `joinSeq` = the `messages.seq` at which the character became present; `leftSeq` = the seq at which
 *  it left (exclusive — present for `seq ∈ [joinSeq, leftSeq)`), or `null` when still present. A kick→re-add
 *  yields MULTIPLE intervals (the kicked span stays invisible). Sourced from `chat_participants` by the engine
 *  (or `loadWitnessHorizons`); the build/recall LOGIC takes them as data (determinism — no ambient read). */
export interface WitnessInterval {
  readonly joinSeq: number;
  readonly leftSeq: number | null;
}

/** What `recallMemory` produces: the rendered `{{memory}}` block AND the explanation of how it got there.
 *  ONE return, not a value plus an optional out-param sink — the trace is the reason this shape exists, and a shape
 *  a caller can forget to collect is exactly the hole that let recall run unobserved. `text` is `""` for every
 *  zero-work path (off / empty pool / nothing survived); the slice then carries the REASON. */
export interface MemoryRecallResult {
  readonly text: string;
  readonly trace: MemoryRecallSlice;
}

/** The recall observability RECORD as the bounded ring buffers it — one recall call, stamped with its
 *  monotonic sequence + wall-clock time by the recorder (the emitter supplies neither: determinism, the
 *  `RpgTraceRecord` precedent). */
export interface MemoryRecallRecord {
  readonly seq: number;
  readonly at: number;
  readonly chatId: ChatId;
  readonly scopedCharacterId: CharacterId;
  readonly trace: MemoryRecallSlice;
}

/** The injected recall-trace sink (`ChatContext.recordRecall`) — synchronous, side-effect-only, and it must
 *  never throw into the turn path. Absent ⇒ nothing records (a hand-built ctx / a unit test), and recall is
 *  byte-identical either way. */
export type MemoryRecallSink = (record: Omit<MemoryRecallRecord, "seq" | "at">) => void;

/** The `memoryRecall` bus member itself — the domain CONSTRUCTS this literal (the `turnStarted`
 *  precedent: `domain/chat/engine` builds its own bus events), so the emit sits in
 *  domain scope, not in compose wiring. */
type MemoryRecallBusEvent = Extract<ChatBusEvent, { type: "memoryRecall" }>;

/** The injected recall-PHASE emitter (`ChatContext.emitRecallPhase`) — the live feed the header
 *  brain-icon reflects. Fired at the SINGLE recall convergence (`recall/recall.ts`): `"recalling"` (count
 *  null) the instant recall begins for a turn with memory ON, `"recalled"` (the surfaced count) once it
 *  closes. `recall/recall.ts` builds the `{ type: "memoryRecall", … }` event; compose wires this straight to
 *  the LIVE-ONLY `emitChatEventLive` fan. Synchronous, side-effect-only, never throws into the turn path;
 *  absent (a hand-built ctx / a unit test) ⇒ recall is byte-identical. Memory OFF fires NEITHER phase — an
 *  absent event is the idle icon, never a lying "recalled 0". */
export type MemoryRecallPhaseEmitter = (event: MemoryRecallBusEvent) => void;

/** The compose singleton (`memory/recall/recorder.ts` builds ONE): the injected {@link MemoryRecallSink} plus
 *  the host-only ring read `/api/_debug/memory/recalls` tails. */
export interface MemoryRecallRecorder {
  readonly sink: MemoryRecallSink;
  /** The matching records in chronological order, capped to the most-recent `limit` (default: ring depth). */
  readonly recent: (filter?: RecorderFilter) => readonly MemoryRecallRecord[];
}

/** The per-call build observability fragment (D55 `memoryTrace.build`). Folded into
 *  {@link MemoryLogEntry}'s `memory.build` arm — not consumed as a standalone type, so not exported. */
interface MemoryBuildTrace {
  readonly blocksBuilt: number;
  readonly blocksSkipped: number;
  readonly summarizeCalls: number;
  readonly embedCalls: number;
  /** Blocks NOT digested because the summarizer token-guard could not fit even one message (§3a — skip-and-
   *  flag, never silent truncation). */
  readonly blocksSkippedTokenGuard: number;
  /** Blocks/consolidations whose summarizer returned EMPTY output — NOT stored (an empty digest keyed by the
   *  block's content-hash would skip forever with blank text, silently dropping the span from `{{memory}}`).
   *  Skip-and-flag so the NEXT build retries the block (D55(8) — degrade VISIBLY, never silent). */
  readonly blocksSkippedEmpty: number;
  readonly ms: number;
}

/** A structured memory observability event (D55 — "did memory work this turn, and why" is a
 *  first-class, greppable fact). Discriminated on `event`; `note` carries the zero-work / degrade reason
 *  ("no digests" / "no aged-out block" / "summarizer context below floor"). */
export type MemoryLogEntry =
  | {
      readonly event: "memory.recall";
      readonly chatId: ChatId;
      readonly scopedCharacterId: CharacterId;
      /** The SAME slice the assembly trace + the debug ring carry — one recall shape, three readers;
       *  the log fragment is deliberately not a narrower second spelling of it. */
      readonly trace: MemoryRecallSlice;
      readonly note?: string | undefined;
    }
  | {
      readonly event: "memory.build";
      readonly chatId: ChatId;
      readonly scopedCharacterId: CharacterId;
      readonly trace: MemoryBuildTrace;
      readonly note?: string | undefined;
    };

/** The injected structured logger the memory build/recall emit through (the `ChatContext.log` seam — the
 *  composition root binds it to `#foundation/observability`; tests capture the entries). Synchronous +
 *  side-effect-only (never throws into the turn path). */
export type MemoryLog = (entry: MemoryLogEntry) => void;

/** The parsed summarizer output (generate/substrate/parse). `facts` is the significance-filtered body (embedded
 *  for retrieval, NOT persisted as a column — only `topicAnchor` + `keywords` land on `chat_digests`). */
export interface ParsedDigest {
  readonly topicAnchor: string;
  readonly facts: string;
  readonly keywords: string[];
}

// ── The corpus-sweep counts (`memory/backfill/backfill.ts`) use `BackfillPassResult` and `MemoryBackfillResult` from
//    `@orb/contracts/chat` directly: the sweep's fold IS the workload's terminal RESULT — `workload-contributions.ts`
//    returns the value the sweep produced straight through as the contract type, and it lands verbatim in the
//    durable workload result JSON. One home for that shape (contracts, which cannot import a domain). ──

/** The memory-backfill sweep result (segment pass: scanned = chats; digest pass: scanned = scope buckets) plus the
 *  completion evidence the workload terminal consumes; only checked owner-spaces are listed. `failed` counts chats
 *  whose build threw an UNEXPECTED error and were isolated-and-skipped: the sweep survives one bad chat, logs it at
 *  `error` level and counts it here so the workload result surfaces it. A healthy sweep is `failed: 0`. */
export type MemoryBackfillSweepCounts = MemoryBackfillResult & {
  readonly completedSpaces: readonly MemoryEmbedSpace[];
};

/** Resolve a host's effective memory tuning for the corpus sweep — the SAME merge the live turn path
 *  applies (`entry/compose/chat.ts resolveMemoryConfig`: `AppSettings.memoryDefaults` ⊕ host
 *  `UserSettings.memory.enabled === false → mode:"off"`), extracted to ONE home so the sweep and the turn
 *  can't drift. Injected into {@link backfillMemory} (NOT `ChatContext` — there is no settings-read op there,
 *  engine.ts header): the sweep resolves it off each chat's HOST and SKIPS a `mode:"off"` host's chats
 *  entirely (D293 opt-out honored on the corpus sweep, not just the live turn). */
export type ResolveBackfillMemoryConfig = (hostUserId: UserId) => Promise<MemoryConfig>;

/** `scope.scopedCharacterId` is the speaker's own bucket; `groupCharacterId` is the shared bucket (equal for
 *  solo/merged, so the union dedupes to one read). `recent` (oldest→newest) is the mixB/mixC query window. */
export interface RecallMemoryArgs {
  readonly scope: MemoryScope;
  /** The turn's consenting host: its encoder embeds the recall query and its space holds the digests. */
  readonly hostUserId: ConsentingHostId;
  readonly signal: AbortSignal;
  readonly groupCharacterId: CharacterId;
  readonly witnessing?: readonly WitnessInterval[] | undefined;
  readonly liveWindowCutoffSeq?: number | undefined;
  readonly config?: MemoryConfig | null | undefined;
  readonly recent?: readonly MsgRow[] | undefined;
  readonly names?: ReadonlyMap<CharacterId, string> | undefined;
  readonly warningEpisode?: TurnRetrievalWarningEpisode | undefined;
}

/** Composition-bound memory input preserves the turn's separate funding and execution identities. */
export interface BuildTurnMemoryArgs {
  readonly chatId: ChatId;
  readonly funderUserId: ConsentingHostId;
  readonly runAsUserId: ConsentingHostId;
  readonly config: MemoryConfig | null | undefined;
  readonly signal: AbortSignal;
}
