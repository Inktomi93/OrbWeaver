// Property-test inputs for the buddy's portable parts, its loop record and its snapshot graphs, reached through
// `@orb/testkit/node/arbitraries`. A suite imports the arbitrary; it never hand-rolls a generator.
//
// WHAT PRODUCTION WRITES, NOT WHAT JSON ALLOWS. A part carries the current version's every field, an array far below
// its restore cap, and a stamp at or before {@link FROZEN_AT_MS} (the restore time a suite parses at), so `parse` is
// never handed a file no box writes. A loop record is a sequence of steps: an assistant entry and, for each call it
// made, the result that answered it, because the loop writes them in one batch — a result never answers an older
// step out of order, and a compaction is written only after the entries it summarizes. A snapshot graph lists every
// parent before its child; {@link arbitrarySnapshotGraphs} is the separate space for a crafted file's parent links
// (cycles included), and {@link cyclicSessionParts} the whole part that carries one.
//
// Texts are trim-stable wherever a reader trims (`companion.personality`, `memory.text`): a normalization is a
// different property from the round trip this door exists for. Every entry text carries a `[e<seq>]` tag spliced in
// after sequence numbers are assigned ({@link entryTag}), so a suite can prove an entry reached a copy in record order
// without depending on the generated words.
//
// The part space stays in the middle of every cap: `fitBuddyPart` is a no-op over it, which is the one thing that
// makes "the export's own output" the value a round trip reads back.
import type { BuddyLimit, BuddyPet } from "@orb/contracts/buddy";
import {
  BUDDY_BUILD_OUTCOMES,
  BUDDY_EVENTS,
  BUDDY_MEMORY_KINDS,
  BUDDY_MEMORY_TEXT_MAX,
  BUDDY_MOODS,
  BUDDY_NAME_MAX,
  BUDDY_PERSONALITY_MAX,
  BUDDY_PET_DEFAULT,
  BUDDY_PROPOSAL_KINDS,
  BUDDY_REACTION_LINE_MAX,
  BUDDY_REACTION_SOURCES,
  BUDDY_SNAPSHOT_KINDS,
  BUDDY_STAT_MAX,
  BUDDY_TEMPERAMENTS,
} from "@orb/contracts/buddy";
import type { ChatReasoningPart } from "@orb/contracts/chat";
import { mintToolCallId, TOKEN_PROVENANCES } from "@orb/contracts/chat";
import { handleSchema } from "@orb/contracts/identity";
import type { GenerationCapability, GenerationRead } from "@orb/contracts/inference";
import { GENERATION_FLOOR } from "@orb/contracts/inference";
import type { CarryReasoning } from "@orb/contracts/preset";
import { CARRY_REASONING_MODES } from "@orb/contracts/preset";
import type { LoginIdentity } from "@orb/contracts/session";
import type { AssetId, BuddySnapshotId, PluginId, UserId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { estimateTokens } from "@orb/kit/tokens";
import { sha256Hex } from "@orb/server/primitives/content-hash";
import { createSeededIds, FROZEN_AT_MS, makeGenerationRead } from "@orb/testkit/iso";
import fc from "fast-check";
import type { BuddyLoopEntry, BuddyStepUsage } from "../../../../packages/server/src/domain/buddy/contract/loop.ts";
import type { BuddySnapshotNode } from "../../../../packages/server/src/domain/buddy/contract/workspace.ts";
import type {
  PortableBuddyAgent,
  PortableBuddyCompanion,
  PortableBuddyPart,
  PortableBuddySession,
} from "../../../../packages/server/src/primitives/serde/buddy/index.ts";

const TEXT_CHARS = Array.from("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.:/+\n");
const WORD_CHARS = Array.from("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-");
const ASCII_CHARS = Array.from("aB0 \n");

const ids = createSeededIds();
const idSource = createIdSource(ids.next);
const identity: LoginIdentity = { provider: "local", handle: handleSchema.parse("wren") };
const OWNER_ID: UserId = idSource.userId();
const AGENT_ID: UserId = idSource.userId();
const SNAPSHOT_IDS: readonly BuddySnapshotId[] = Array.from({ length: 8 }, () => idSource.typeId(ID_PREFIX.buddySnapshot));
const PLUGIN_IDS: readonly PluginId[] = Array.from({ length: 2 }, () => idSource.typeId(ID_PREFIX.plugin));
const ASSET_IDS: readonly AssetId[] = Array.from({ length: 3 }, () => idSource.typeId(ID_PREFIX.asset));

// Pools every entity id is drawn FROM, never a counter written inside a `.map`: the counter's position depended on
// everything sampled before it, so replaying one seed after another property (or after a shrink) minted different
// ids. A pool is fixed at import; the drawn slot travels in the generator, so one seed reproduces one value.
type DraftId = PortableBuddyAgent["drafts"][number]["id"];
type MemoryId = PortableBuddyAgent["memories"][number]["id"];
type BranchId = PortableBuddySession["branch"]["id"];
type BuildWorkloadId = PortableBuddySession["builds"][number]["workloadId"];
type BuildLogId = PortableBuddySession["logs"][number]["id"];
const DRAFT_IDS: readonly DraftId[] = Array.from({ length: 2 }, () => idSource.typeId(ID_PREFIX.buddyDraft));
const MEMORY_IDS: readonly MemoryId[] = Array.from({ length: 2 }, () => idSource.typeId(ID_PREFIX.buddyMemory));
const BRANCH_IDS: readonly BranchId[] = Array.from({ length: 2 }, () => idSource.typeId(ID_PREFIX.buddyBranch));
const WORKLOAD_IDS: readonly BuildWorkloadId[] = [idSource.typeId(ID_PREFIX.workload)];
const BUILD_LOG_IDS: readonly BuildLogId[] = [idSource.typeId(ID_PREFIX.buddyBuildLog)];

/** A pool entry, or the first when the index runs past the pool: every pool here is non-empty. */
function pick<T>(pool: readonly T[], index: number): T {
  const value = pool[index % pool.length];
  if (value === undefined) {
    throw new Error("a generated id pool is empty");
  }
  return value;
}

/** Text as a reader keeps it: short and free to be empty. */
function anyText(maxLength: number): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...TEXT_CHARS), { maxLength }).map((parts) => parts.join(""));
}

/** A word no reader trims: at least one character, and no whitespace at either end. */
function word(maxLength: number): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...WORD_CHARS), { minLength: 1, maxLength }).map((parts) => parts.join(""));
}

/** A string of exactly UTF-16 `length` units: the boundary probe for the clip and the refusal. */
function asciiOfLength(length: number): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...ASCII_CHARS), { minLength: length, maxLength: length }).map((parts) => parts.join(""));
}

const stamp = fc.integer({ min: 0, max: FROZEN_AT_MS });

const usage: fc.Arbitrary<BuddyStepUsage> = fc.record({
  tokensIn: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
  tokensOut: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
  costUsd: fc.option(fc.integer({ min: 0, max: 500 }), { nil: null }),
  costProvenance: fc.constantFrom(...TOKEN_PROVENANCES),
});

// ---- the loop record ------------------------------------------------------------------------------------------------

/** One beat of a record before sequence numbers are assigned. */
type Beat =
  | { readonly kind: "user"; readonly text: string }
  | {
      readonly kind: "step";
      readonly text: string;
      readonly reasoning: readonly ChatReasoningPart[];
      readonly calls: readonly ToolCallSeed[];
      readonly results: readonly ToolResultSeed[];
      readonly usage: BuddyStepUsage;
      readonly restatement: boolean;
    };

interface ToolCallSeed {
  readonly name: string;
  readonly arguments: string;
}

interface ToolResultSeed {
  readonly text: string;
  readonly isError: boolean;
}

const TOOL_NAMES = ["bash", "read", "edit", "write", "logs"] as const;

const reasoning: fc.Arbitrary<readonly ChatReasoningPart[]> = fc
  .array(word(20), { maxLength: 2 })
  .map((texts) => texts.map((text) => ({ type: "reasoning" as const, text })));

const call: fc.Arbitrary<ToolCallSeed> = fc.record({ name: fc.constantFrom(...TOOL_NAMES), arguments: anyText(24) });

const beat: fc.Arbitrary<Beat> = fc.oneof(
  { arbitrary: anyText(20).map((text) => ({ kind: "user" as const, text })), weight: 1 },
  {
    arbitrary: fc
      .tuple(
        anyText(20),
        reasoning,
        fc.array(call, { maxLength: 2 }),
        fc.array(fc.record({ text: anyText(24), isError: fc.boolean() }), { maxLength: 2 }),
        usage,
        fc.boolean(),
      )
      .map(([text, parts, calls, results, usageRow, restatement]) => ({
        kind: "step" as const,
        text,
        reasoning: parts,
        calls,
        // A step's every call has its result in the same batch; the extra results the generator may have drawn are
        // dropped, never left as an unanswered call.
        results: calls.map((_seed, index) => results[index] ?? { text: "", isError: false }),
        usage: usageRow,
        restatement,
      })),
    weight: 3,
  },
);

/** One segment of a session's record: the beats it holds, then the compaction (or a spend-only entry: a refused
 *  compaction, a reaction line) written after them. */
const segment = fc.record({
  beats: fc.array(beat, { minLength: 1, maxLength: 3 }),
  end: fc.constantFrom<"compaction" | "refused" | "reaction" | null>(null, "compaction", "refused", "reaction"),
  summary: anyText(20),
  openState: anyText(20),
  manual: fc.boolean(),
  compactionUsage: usage,
});

type Segment = typeof segment extends fc.Arbitrary<infer Value> ? Value : never;

/** The `[e<seq>]` marker a record text carries after sequence numbers are assigned: a suite reads it to prove an
 *  entry reached a copy in record order. */
export function entryTag(seq: number): string {
  return `[e${String(seq)}]`;
}

function tagged(entry: BuddyLoopEntry): BuddyLoopEntry {
  const mark = (text: string): string => `${text} ${entryTag(entry.seq)}`;
  switch (entry.kind) {
    case "user":
      return { ...entry, text: mark(entry.text) };
    case "assistant":
      return {
        ...entry,
        text: mark(entry.text),
        reasoning: entry.reasoning.map((part) => ({ ...part, text: mark(part.text) })),
        calls: entry.calls.map((row) => ({ ...row, arguments: mark(row.arguments) })),
      };
    case "tool":
      return { ...entry, arguments: mark(entry.arguments), result: mark(entry.result) };
    case "compaction":
      return { ...entry, summary: mark(entry.summary), openState: mark(entry.openState) };
    case "compaction-refused":
    case "reaction":
      return entry;
  }
}

function recordOf(segments: readonly Segment[]): BuddyLoopEntry[] {
  const entries: BuddyLoopEntry[] = [];
  let seq = 0;
  for (const piece of segments) {
    for (const row of piece.beats) {
      if (row.kind === "user") {
        seq += 1;
        entries.push({ kind: "user", seq, text: row.text });
        continue;
      }
      seq += 1;
      const stepSeq = seq;
      const calls = row.calls.map((seed, index) => ({ ...seed, toolCallId: mintToolCallId(`call-${String(stepSeq)}-${String(index)}`) }));
      entries.push({ kind: "assistant", seq: stepSeq, text: row.text, reasoning: row.reasoning, calls, usage: row.usage, restatement: row.restatement });
      for (const [index, answered] of calls.entries()) {
        const result = row.results[index] ?? { text: "", isError: false };
        seq += 1;
        entries.push({
          kind: "tool",
          seq,
          toolCallId: answered.toolCallId,
          name: answered.name,
          arguments: answered.arguments,
          result: result.text,
          isError: result.isError,
          seen: [],
          asked: [],
          ran: [],
          checks: [],
        });
      }
    }
    const closing = closingEntry(piece, seq + 1);
    if (closing !== undefined) {
      seq += 1;
      entries.push(closing);
    }
  }
  return entries.map(tagged);
}

// The entry a segment ends on at `seq`, or none.
function closingEntry(piece: Segment, seq: number): BuddyLoopEntry | undefined {
  switch (piece.end) {
    case "compaction":
      return {
        kind: "compaction",
        seq,
        summary: piece.summary,
        openState: piece.openState,
        // The entries the summary covers: everything written before it.
        throughSeq: seq - 1,
        manual: piece.manual,
        usage: piece.compactionUsage,
      };
    case "refused":
      return { kind: "compaction-refused", seq, manual: piece.manual, usage: piece.compactionUsage };
    case "reaction":
      return { kind: "reaction", seq, usage: piece.compactionUsage };
    case null:
      return undefined;
  }
}

/** A record, the context size a step runs on, and the reasoning rung it sends: the three inputs of `sendCopy`. */
interface BuddyStepCopyInput {
  readonly entries: readonly BuddyLoopEntry[];
  readonly size: number;
  readonly carry: CarryReasoning;
}

/** The copy inputs, with `size` at both ends of the trim decision: 0 trims every old block and a size no record reaches
 *  trims none, so the copy's entry order is exercised on either side. */
export const buddyStepCopies: fc.Arbitrary<BuddyStepCopyInput> = fc
  .tuple(fc.array(segment, { minLength: 1, maxLength: 3 }), fc.constantFrom(0, 64, 10_000_000), fc.constantFrom(...CARRY_REASONING_MODES))
  .map(([segments, size, carry]) => ({ entries: recordOf(segments), size, carry }));

// ---- portable parts -------------------------------------------------------------------------------------------------

/** A part as the export builds it: the current version, so the maker's login identity is never absent. */
export type BuiltBuddyPart = (PortableBuddyAgent | PortableBuddySession) & { readonly ownerIdentity: LoginIdentity };
type BuiltBuddyAgentPart = PortableBuddyAgent & { readonly ownerIdentity: LoginIdentity };
type BuiltBuddySessionPart = PortableBuddySession & { readonly ownerIdentity: LoginIdentity };

/** The current-version shape of a parsed part. A part the generator built at the current version names its maker, so
 *  a restore of one always has the identity the next export needs; this states that once instead of casting it. */
export function builtPartOf(part: PortableBuddyPart): BuiltBuddyPart {
  const { ownerIdentity } = part;
  if (ownerIdentity === null) {
    throw new Error("a part built at the current version always carries its owner's login identity");
  }
  return { ...part, ownerIdentity };
}

type PortableEntryRow = PortableBuddyAgent["chatEntries"][number];

/** The companion row a part carries. A hatch form writes `name` and `personality`; the rest is what it grows into. */
const companion: fc.Arbitrary<PortableBuddyCompanion> = fc.record({
  name: fc.option(word(BUDDY_NAME_MAX), { nil: null }),
  personality: fc.option(word(BUDDY_PERSONALITY_MAX), { nil: null }),
  temperament: fc.constantFrom(...BUDDY_TEMPERAMENTS),
  pet: fc.constantFrom<BuddyPet | null>(null, BUDDY_PET_DEFAULT),
  stats: fc.record({
    lore: fc.integer({ min: 0, max: BUDDY_STAT_MAX }),
    wit: fc.integer({ min: 0, max: BUDDY_STAT_MAX }),
    warmth: fc.integer({ min: 0, max: BUDDY_STAT_MAX }),
    mischief: fc.integer({ min: 0, max: BUDDY_STAT_MAX }),
    focus: fc.integer({ min: 0, max: BUDDY_STAT_MAX }),
  }),
  bondXp: fc.integer({ min: 0, max: 10_000 }),
  mood: fc.constantFrom(...BUDDY_MOODS),
  moodAt: fc.option(stamp, { nil: null }),
  lastSeenAt: fc.option(stamp, { nil: null }),
  memoryOn: fc.boolean(),
  hatchedAt: stamp,
});

/** A loop entry as a portable part stores it: the entry without its per-session sequence number, a JSON body. */
function bodyOf(entry: BuddyLoopEntry): JsonValue {
  const { seq: _seq, ...body } = entry;
  return jsonValueSchema.parse(body);
}

/** The rows one portable part carries for a record of `maxSegments` segments: `seq` from the record, and the one stamp
 *  the loop's batch append writes every row of it with. */
function portableRowsOf(maxSegments: number): fc.Arbitrary<readonly PortableEntryRow[]> {
  return fc
    .tuple(fc.array(segment, { maxLength: maxSegments }), stamp)
    .map(([segments, at]) => recordOf(segments).map((entry) => ({ seq: entry.seq, body: bodyOf(entry), createdAt: at })));
}

/** A small JSON value for a draft's body: enough to fill the row's shape without a recursive generator this property
 *  never needs. */
const jsonValue: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.string({ maxLength: 8 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.string({ maxLength: 4 }), { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 4 }), fc.string({ maxLength: 4 }), { maxKeys: 2 }),
);

/** A draft's own fields; the id comes from the array slot, so two drafts in one part never share one. */
const draftSeed = fc.tuple(fc.constantFrom(...BUDDY_PROPOSAL_KINDS), jsonValue, stamp);

const drafts: fc.Arbitrary<readonly PortableBuddyAgent["drafts"][number][]> = fc
  .array(draftSeed, { maxLength: DRAFT_IDS.length })
  .map((rows) => rows.map(([kind, value, createdAt], index) => ({ id: pick(DRAFT_IDS, index), kind, value, createdAt })));

// A fact's text is trimmed by its reader and unique per (kind, text) at the store: both are stated here, not fixed up
// by the suite. The per-row index suffix keeps every generated fact distinct whatever the random word is.
const memories: fc.Arbitrary<readonly PortableBuddyAgent["memories"][number][]> = fc
  .array(
    fc.tuple(
      fc.constantFrom(...BUDDY_MEMORY_KINDS),
      word(BUDDY_MEMORY_TEXT_MAX - 8),
      stamp,
      stamp,
      fc.option(stamp, { nil: null }),
      fc.integer({ min: 0, max: 50 }),
    ),
    {
      maxLength: 2,
    },
  )
  .map((rows) =>
    rows.map(([kind, base, createdAt, lastUsedAt, keptAt, useCount], index) => ({
      id: pick(MEMORY_IDS, index),
      kind,
      text: `${base} f${String(index)}`,
      useCount,
      lastUsedAt,
      keptAt,
      createdAt,
    })),
  );

const reaction: fc.Arbitrary<PortableBuddyAgent["reactions"][number]> = fc
  .tuple(word(16), fc.constantFrom(...BUDDY_EVENTS), word(BUDDY_REACTION_LINE_MAX), fc.constantFrom(...BUDDY_REACTION_SOURCES), stamp)
  .map(([eventKey, event, line, source, at]) => ({ eventKey, event, line, source, at }));

const drawnSheet: fc.Arbitrary<PortableBuddyAgent["drawnSheets"][number]> = fc
  .tuple(fc.constantFrom(...ASSET_IDS), stamp)
  .map(([assetId, createdAt]) => ({ assetId, createdAt }));

/** One agent part as the export writes it: every current-version field, each array below its cap. */
const buddyAgentParts: fc.Arbitrary<BuiltBuddyAgentPart> = fc
  .tuple(
    fc.option(companion, { nil: null }),
    fc.option(fc.record({ value: fc.integer({ min: 1, max: 1_000_000 }), updatedAt: stamp }), { nil: null }),
    drafts,
    portableRowsOf(2),
    memories,
    fc.array(reaction, { maxLength: 2 }),
    fc.array(drawnSheet, { maxLength: 1 }),
  )
  .map(
    ([companionRow, contextTokens, draftRows, chatEntries, memoryRows, reactions, drawnSheets]): BuiltBuddyAgentPart => ({
      part: "agent",
      ownerUserId: OWNER_ID,
      agentUserId: AGENT_ID,
      ownerIdentity: identity,
      companion: companionRow,
      contextTokens,
      drafts: draftRows,
      chatEntries,
      memories: memoryRows,
      reactions,
      drawnSheets,
    }),
  );

// The paths a session's /work holds: relative, no `..`, no control character, so the workspace rule a restore checks
// keeps every generated tree. Snapshots name only blobs the part carries.
const WORK_PATHS: string[] = ["notes/one.txt", "notes/two.txt", "src/main.ts", "logs/run.txt", "README.md"];

const blobSeed = fc.record({ tail: fc.uint8Array({ maxLength: 8 }), at: stamp });

const buildSeed = fc.record({
  outcome: fc.option(fc.constantFrom(...BUDDY_BUILD_OUTCOMES), { nil: null }),
  startSeq: fc.integer({ min: 0, max: 100 }),
  preamble: anyText(10),
  at: stamp,
});

const logSeed = fc.record({
  command: anyText(12),
  stdout: fc.uint8Array({ maxLength: 5 }),
  stderr: fc.uint8Array({ maxLength: 5 }),
  exitCode: fc.integer({ min: -1, max: 2 }),
  at: stamp,
});

// A limit needs a token side, a money side or both; the both-null draw takes the token side so the row is one the
// restore's own schema accepts.
const limitSeed = fc
  .tuple(fc.option(fc.integer({ min: 1, max: 1_000_000 }), { nil: null }), fc.option(fc.integer({ min: 1, max: 500 }), { nil: null }), stamp)
  .map(([tokens, usd, updatedAt]): { readonly value: BuddyLimit; readonly updatedAt: number } => ({
    value: { tokens: tokens ?? (usd === null ? 1000 : null), usd },
    updatedAt,
  }));

const memoryCallSeed = fc.record({ tokens: fc.integer({ min: 0, max: 100_000 }), costUsd: fc.integer({ min: 0, max: 100 }), at: stamp });

const snapshotSeed = fc.record({
  parent: fc.nat({ max: 7 }),
  merge: fc.option(fc.nat({ max: 7 }), { nil: null }),
  source: fc.option(word(8), { nil: null }),
  kind: fc.constantFrom(...BUDDY_SNAPSHOT_KINDS),
  message: anyText(20),
  files: fc.subarray(WORK_PATHS, { maxLength: 2 }),
  at: stamp,
});

/** One session part as the export writes it: a whole parents-first graph, the blobs it names, and a record under every
 *  cap. */
const buddySessionParts: fc.Arbitrary<BuiltBuddySessionPart> = fc
  .tuple(
    fc.option(companion, { nil: null }),
    word(12),
    fc.nat({ max: BRANCH_IDS.length - 1 }),
    fc.array(blobSeed, { minLength: 2, maxLength: 2 }),
    fc.array(buildSeed, { maxLength: 1 }),
    fc.array(logSeed, { maxLength: 1 }),
    portableRowsOf(2),
    fc.option(limitSeed, { nil: null }),
    fc.array(memoryCallSeed, { maxLength: 1 }),
    fc.array(snapshotSeed, { minLength: 1, maxLength: 3 }),
  )
  .map(([companionRow, branchName, branchSlot, blobSeeds, builds, logs, entries, limit, memoryCalls, snapshotSeeds]): BuiltBuddySessionPart => {
    const blobs = blobSeeds.map((seed, index) => {
      const bytes = new Uint8Array([index, ...seed.tail]);
      return { hash: sha256Hex(bytes), createdAt: seed.at, bytes };
    });
    const hashes = blobs.map((blob) => blob.hash);
    const snapshots = snapshotSeeds.map((seed, index) => {
      const firstParent = index === 0 ? null : pick(SNAPSHOT_IDS, seed.parent % index);
      const mergeCandidate = index === 0 || seed.merge === null ? null : pick(SNAPSHOT_IDS, seed.merge % index);
      const files = Object.fromEntries(
        seed.files.flatMap((path, fileIndex) => {
          const hash = hashes[(index + fileIndex) % hashes.length];
          return hash === undefined ? [] : [[path, hash] as const];
        }),
      );
      return {
        id: pick(SNAPSHOT_IDS, index),
        parentId: firstParent,
        mergeParentId: mergeCandidate === firstParent ? null : mergeCandidate,
        message: seed.message,
        kind: seed.source === null ? seed.kind : ("import" as const),
        author: index % 2 === 0 ? ("owner" as const) : ("agent" as const),
        sourcePluginId: seed.source === null ? null : pick(PLUGIN_IDS, index),
        sourceVersion: seed.source,
        createdAt: seed.at,
        files,
      };
    });
    const head = snapshots.at(-1);
    const entrySeqs = entries.map((entry) => entry.seq);
    return {
      part: "session",
      ownerUserId: OWNER_ID,
      agentUserId: AGENT_ID,
      ownerIdentity: identity,
      companion: companionRow,
      branch: {
        id: pick(BRANCH_IDS, branchSlot),
        name: branchName,
        headSnapshotId: head === undefined ? pick(SNAPSHOT_IDS, 0) : head.id,
        installedSnapshotId: head === undefined ? null : head.id,
        createdAt: head?.createdAt ?? 0,
        updatedAt: head?.createdAt ?? 0,
      },
      snapshots,
      blobs,
      builds: builds.map((seed, index) => ({
        workloadId: pick(WORKLOAD_IDS, index),
        startSeq: seed.startSeq,
        ordinal: index,
        preamble: seed.preamble,
        outcome: seed.outcome,
        endedAt: seed.outcome === null ? null : seed.at,
        createdAt: seed.at,
      })),
      logs: logs.map((seed, index) => ({
        id: pick(BUILD_LOG_IDS, index),
        command: seed.command,
        stdout: seed.stdout,
        stderr: seed.stderr,
        exitCode: seed.exitCode,
        createdAt: seed.at,
      })),
      entries,
      limit,
      // A memory call names an entry the part holds, once: with no entries there is no call to make, and one call is
      // the most this cap-sized part carries.
      memoryCalls:
        entries.length === 0
          ? []
          : memoryCalls.map((seed) => ({ throughSeq: entrySeqs[0] ?? 0, tokens: seed.tokens, costUsd: seed.costUsd, createdAt: seed.at })),
    };
  });

/** Either half of a backup, for a property that must hold of both. */
export const buddyParts: fc.Arbitrary<BuiltBuddyPart> = fc.oneof(buddyAgentParts, buddySessionParts);

// ---- the tool-result bounds -----------------------------------------------------------------------------------------

/** One result as a call hands it back, the verbatim flag that decides the store path, and the prompt room left. */
interface ToolResultInput {
  readonly result: string;
  readonly verbatim: boolean;
  /** `undefined` for the ordinary (non-verbatim) path, which reads no room. */
  readonly room: number;
}

/** A result at, below and above the clip cap, plus the room that decides a verbatim read in the same pass: exact
 *  boundary strings make the off-by-one reachable, and the room trails the estimate by one in both directions. */
export const toolResultInputs: fc.Arbitrary<ToolResultInput> = fc
  .oneof(
    fc.constantFrom(0, 1, 8191, 8192, 8193, 16_384).chain((length) => asciiOfLength(length)),
    fc.integer({ min: 0, max: 200 }).chain((length) => asciiOfLength(length)),
    fc.array(fc.constantFrom("🙂", "é", "\n", "a"), { maxLength: 40 }).map((parts) => parts.join("")),
  )
  .chain((result) =>
    fc.tuple(fc.boolean(), fc.integer({ min: -2, max: 2 }), fc.constantFrom(0, 1, 200, 100_000)).map(([verbatim, delta, far]) => ({
      result,
      verbatim,
      room: Math.max(0, verbatim ? estimateTokens(result) + delta : far),
    })),
  );

/** One model as the loop reads it, and the context size the user asked for (or the default). */
interface GenerationRequest {
  readonly read: GenerationRead;
  readonly requested: number | null;
}

/** A model's window at both ends of the clamp, and an ask at, below and above it: a route whose window the request
 *  sets (a trained maximum on a route that sends the window) and one whose window is its own are both drawn. */
export const generationRequests: fc.Arbitrary<GenerationRequest> = fc
  .tuple(
    fc.integer({ min: 1, max: 400_000 }),
    fc.option(fc.integer({ min: 1, max: 400_000 }), { nil: null }),
    fc.boolean(),
    fc.constantFrom<"default" | "window" | "above" | "below" | "fixed">("default", "window", "above", "below", "fixed"),
    fc.integer({ min: 1, max: 400_000 }),
  )
  .map(([window, settableMax, estimated, mode, fixed]) => {
    // Each mode's ask, so the property draws an ask at, below and above the window instead of only the clamp's edge.
    const requestedByMode = { default: null, window, above: window + 1, below: Math.max(1, window - 1), fixed };
    const generation: GenerationCapability = {
      ...GENERATION_FLOOR,
      context: { ...GENERATION_FLOOR.context, window, ...(settableMax === null ? {} : { trained: settableMax, sendsWindow: true }) },
    };
    const windowLeaf = { keys: ["context", "window"] };
    return {
      read: makeGenerationRead(generation, estimated ? { estimated: [windowLeaf] } : {}),
      requested: requestedByMode[mode],
    };
  });

// ---- snapshot graphs ------------------------------------------------------------------------------------------------

/** A snapshot graph and the roots or head a caller walks from. */
interface SnapshotGraphInput {
  readonly graph: readonly BuddySnapshotNode[];
  readonly roots: readonly BuddySnapshotId[];
  readonly headId: BuddySnapshotId;
}

/** A graph as the store writes it: a parent is always an earlier node, so the walk is a DAG, and a node's source rides
 *  only an import. */
export const snapshotDags: fc.Arbitrary<SnapshotGraphInput> = fc
  .array(
    fc.record({
      parent: fc.nat({ max: 7 }),
      merge: fc.option(fc.nat({ max: 7 }), { nil: null }),
      source: fc.option(word(6), { nil: null }),
    }),
    { minLength: 1, maxLength: 4 },
  )
  .map((links) => {
    const graph = links.map((link, index) => {
      const firstParent = index === 0 ? null : pick(SNAPSHOT_IDS, link.parent % index);
      const mergeCandidate = index === 0 || link.merge === null ? null : pick(SNAPSHOT_IDS, link.merge % index);
      return {
        id: pick(SNAPSHOT_IDS, index),
        parentId: firstParent,
        mergeParentId: mergeCandidate === firstParent ? null : mergeCandidate,
        sourcePluginId: link.source === null ? null : pick(PLUGIN_IDS, index),
        sourceVersion: link.source,
      };
    });
    const head = graph.at(-1);
    const headId = head === undefined ? pick(SNAPSHOT_IDS, 0) : head.id;
    return { graph, roots: [headId], headId };
  });

/** A graph with any parent links at all: cycles, a repeated id and a dangling parent included. Only termination and
 *  one-row-per-node are promised here; a closure order is a DAG notion. */
export const arbitrarySnapshotGraphs: fc.Arbitrary<SnapshotGraphInput> = fc
  .array(
    fc.record({
      id: fc.constantFrom(...SNAPSHOT_IDS),
      parent: fc.option(fc.constantFrom(...SNAPSHOT_IDS), { nil: null }),
      merge: fc.option(fc.constantFrom(...SNAPSHOT_IDS), { nil: null }),
    }),
    { minLength: 1, maxLength: 5 },
  )
  .map((rows) => {
    const graph = rows.map((row) => ({
      id: row.id,
      parentId: row.parent,
      mergeParentId: row.merge === row.parent ? null : row.merge,
      sourcePluginId: null,
      sourceVersion: null,
    }));
    const head = graph.at(-1);
    const headId = head === undefined ? pick(SNAPSHOT_IDS, 0) : head.id;
    return { graph, roots: [headId], headId };
  });

/** The first parent of a fork row: an import follows the import before it, and any other row follows any earlier row.
 *  Keeping the two decisions apart keeps the generator's map callback readable. */
function forkParentOf(index: number, isImport: boolean, previousImport: BuddySnapshotId | null): BuddySnapshotId | null {
  if (index === 0) {
    return null;
  }
  if (isImport) {
    return previousImport;
  }
  return pick(SNAPSHOT_IDS, index - 1);
}

/** A merge parent drawn from the rows before this one, or none. */
function mergeParentOf(index: number, merge: number | null): BuddySnapshotId | null {
  if (index === 0 || merge === null) {
    return null;
  }
  return pick(SNAPSHOT_IDS, merge % index);
}

/** A session's graph as a fork reads it: the first row is an import, and every import names the import it followed as
 *  its first parent, so the imports form one chain with a newest member no later import follows. */
export const forkHistories: fc.Arbitrary<SnapshotGraphInput> = fc
  .array(fc.record({ isImport: fc.boolean(), version: word(6), merge: fc.option(fc.nat({ max: 7 }), { nil: null }) }), {
    minLength: 1,
    maxLength: 4,
  })
  .map((rows) => {
    let previousImport: BuddySnapshotId | null = null;
    const graph = rows.map((row, index) => {
      const isImport = index === 0 || row.isImport;
      const id = pick(SNAPSHOT_IDS, index);
      const firstParent = forkParentOf(index, isImport, previousImport);
      const mergeCandidate = mergeParentOf(index, row.merge);
      if (isImport) {
        previousImport = id;
      }
      return {
        id,
        parentId: firstParent,
        mergeParentId: mergeCandidate === firstParent ? null : mergeCandidate,
        sourcePluginId: isImport ? pick(PLUGIN_IDS, index) : null,
        sourceVersion: isImport ? row.version : null,
      };
    });
    const head = graph.at(-1);
    const headId = head === undefined ? pick(SNAPSHOT_IDS, 0) : head.id;
    return { graph, roots: [headId], headId };
  });

/** A crafted session part whose two snapshots name each other as first parent: the file the restore must refuse and a
 *  closure must still terminate on. */
export const cyclicSessionParts: fc.Arbitrary<BuiltBuddySessionPart> = fc
  .tuple(stamp, word(12), fc.nat({ max: BRANCH_IDS.length - 1 }))
  .map(([at, name, branchSlot]) => {
    const first = pick(SNAPSHOT_IDS, 0);
    const second = pick(SNAPSHOT_IDS, 1);
    const snapshot = (id: BuddySnapshotId, parentId: BuddySnapshotId): PortableBuddySession["snapshots"][number] => ({
      id,
      parentId,
      mergeParentId: null,
      message: "",
      kind: "build",
      author: "owner",
      sourcePluginId: null,
      sourceVersion: null,
      createdAt: at,
      files: {},
    });
    return {
      part: "session",
      ownerUserId: OWNER_ID,
      agentUserId: AGENT_ID,
      ownerIdentity: identity,
      companion: null,
      branch: {
        id: pick(BRANCH_IDS, branchSlot),
        name,
        headSnapshotId: first,
        installedSnapshotId: null,
        createdAt: at,
        updatedAt: at,
      },
      snapshots: [snapshot(first, second), snapshot(second, first)],
      blobs: [],
      builds: [],
      logs: [],
      entries: [],
      limit: null,
      memoryCalls: [],
    };
  });
