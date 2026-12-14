// The one home for the buddy's backup files (D362). A buddy travels as independent parts, each importable on its own
// and in any order, because an uploaded folder splits into batches: one `agent` part (its settings, which live in the
// main database) and one `session` part per session (everything the buddy database holds for it). No part carries the
// buddy's grants: the user approves those on this box, as at hatch, never through a file (D362).
//
// Every part names the account that made it, by its id and its login identity (`ownerUserId`, `ownerIdentity`), and
// the buddy principal it was made under (`agentUserId`). A restore reads the first two to refuse another account's
// file. It reads the third only to tell whether the part names the familiar the account holds, and re-keys every row
// onto the principal the restoring account holds, so no wire id decides who owns a restored row. A snapshot's author
// is `agent` or `owner`, never an id, for the same reason.
// Version 1 parts carry no login identity and are read forever; they match the restoring account by id only.
//
// From version 3 every part also carries the companion, because any part may be the one whose restore hatches the
// buddy, and the agent part carries the owner-wide rows (drafts, the chat area's record and the facts the buddy keeps,
// each with its consent state) while a session part carries its limit and its memory calls. A part from before version 3 reads as holding none of them, so its restore hatches the default companion.
// From version 4 the agent part also carries the familiar's kept reaction lines; an older part reads as holding none.
//
// A session part is closed: it holds every snapshot its head and installed pointer reach, the file maps and blobs of
// those snapshots, and the builds, build logs and loop entries of the session. Snapshots no session reaches are
// history nothing can read and are not carried.
//
// SECURITY: a part is untrusted input. A part is read at its restore time, and every stamp it carries must be no later
// than that plus the clock-skew tolerance, so a file cannot date a reaction line into the future, where the
// newest-first trim would keep it ahead of every real one. Every array has a named cap, and the export clips to the
// same constants, so a crafted file cannot make one restore write rows without bound and a real backup always fits.

import type {
  BuddyBuildOutcome,
  BuddyEvent,
  BuddyLimit,
  BuddyMemoryKind,
  BuddyMood,
  BuddyPet,
  BuddyProposalKind,
  BuddyReactionSource,
  BuddySnapshotKind,
  BuddyStats,
  BuddyTemperament,
} from "@orb/contracts/buddy";
import {
  BUDDY_BUILD_OUTCOMES,
  BUDDY_EVENTS,
  BUDDY_MEMORY_KINDS,
  BUDDY_MEMORY_TEXT_MAX,
  BUDDY_MOODS,
  BUDDY_PERSONALITY_MAX,
  BUDDY_PROPOSAL_KINDS,
  BUDDY_REACTION_LINE_MAX,
  BUDDY_REACTION_SOURCES,
  BUDDY_SNAPSHOT_KINDS,
  BUDDY_STAT_MAX,
  BUDDY_STATS,
  BUDDY_TEMPERAMENTS,
  BUDDY_WORKSPACE_CAPS,
  buddyHatchFormSchema,
  buddyPetSchema,
} from "@orb/contracts/buddy";
import { userIdSchema } from "@orb/contracts/identity";
import type { PortableParse } from "@orb/contracts/portability";
import { BUDDY_SCHEMA_KIND } from "@orb/contracts/portability";
import type { LoginIdentity } from "@orb/contracts/session";
import { loginIdentitySchema } from "@orb/contracts/session";
import type { AssetId, BuddyBranchId, BuddyBuildLogId, BuddyDraftId, BuddyMemoryId, BuddySnapshotId, PluginId, UserId, WorkloadId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { z } from "zod";
import type { JsonSerde } from "#primitives/serde/lib";
import { defineJsonObjectSerde } from "#primitives/serde/lib";

const BUDDY_SCHEMA_VERSION = 5;
// The first version whose parts carry `ownerIdentity`; it is required from here on and absent before.
const OWNER_IDENTITY_SINCE = 2;
// The first version whose parts carry the companion, the agent part's drafts, chat record and facts, and a session's
// limit and memory calls; each is required from here on and absent before.
const COMPANION_SINCE = 3;
// The first version whose agent part carries the kept reaction lines; required from here on and absent before.
const REACTIONS_SINCE = 4;
// The first version whose agent part carries the sheets the user's hatch runs packed; required from here on and absent before.
const DRAWN_SHEETS_SINCE = 5;

/** Who wrote a snapshot: the buddy's agent principal or its user. */
export const BUDDY_SNAPSHOT_AUTHORS = ["agent", "owner"] as const;
export type BuddySnapshotAuthor = (typeof BUDDY_SNAPSHOT_AUTHORS)[number];

/** The most facts an agent part may carry. */
export const BUDDY_BACKUP_MEMORIES_MAX = 2000;
/** The most entries the chat record of an agent part, or the loop record of a session part, may carry. */
export const BUDDY_BACKUP_ENTRIES_MAX = 50_000;
/** The most snapshots a session part may carry: the owner's workspace limit, because a session's graph closure cannot be
 *  clipped without dropping a parent or a head, so a cap below it would refuse a legitimate backup. */
export const BUDDY_BACKUP_SNAPSHOTS_MAX = BUDDY_WORKSPACE_CAPS.snapshots;
/** The most blobs a session part may carry: the owner's file-entry limit, since every blob a snapshot names is one of
 *  those entries. Like the snapshots, the closure cannot be clipped. */
export const BUDDY_BACKUP_BLOBS_MAX = BUDDY_WORKSPACE_CAPS["file-entries"];
/** The most drafts an agent part may carry. */
export const BUDDY_BACKUP_DRAFTS_MAX = 2000;
/** The most builds a session part may carry. */
export const BUDDY_BACKUP_BUILDS_MAX = 10_000;
/** The most build logs a session part may carry. */
export const BUDDY_BACKUP_LOGS_MAX = 20_000;
/** The most memory calls a session part may carry. */
export const BUDDY_BACKUP_MEMORY_CALLS_MAX = 20_000;
/** The most drawn sheets an agent part may carry. */
export const BUDDY_BACKUP_DRAWN_SHEETS_MAX = 2000;
/** The minutes of clock skew a part's stamps may run ahead of the restoring box by. */
const CLOCK_SKEW_MINUTES = 5;
/** How far a part's stamps may run ahead of the restoring box's clock: a box whose clock runs minutes fast still
 *  restores, and a file may not date a row into the future by more than this. */
export const BUDDY_BACKUP_CLOCK_SKEW_MS = CLOCK_SKEW_MINUTES * MS_PER_MINUTE;

/** The companion row a part carries. `pet` is `null` for a made-your-own sheet whose asset was gone at export. */
export interface PortableBuddyCompanion {
  readonly name: string | null;
  readonly personality?: string | null | undefined;
  readonly temperament: BuddyTemperament;
  readonly pet: BuddyPet | null;
  readonly stats: BuddyStats;
  readonly bondXp: number;
  readonly mood: BuddyMood;
  readonly moodAt: number | null;
  readonly lastSeenAt: number | null;
  readonly memoryOn: boolean;
  readonly hatchedAt: number;
}

/** The header every part carries. `ownerIdentity` is `null` only on a part an older build wrote, and `companion` on a
 *  part an older build wrote or one whose buddy had no companion row. */
interface PortableBuddyHeader {
  readonly ownerUserId: UserId;
  readonly ownerIdentity: LoginIdentity | null;
  readonly agentUserId: UserId;
  readonly companion: PortableBuddyCompanion | null;
}

interface PortableLoopEntry {
  readonly seq: number;
  readonly body: JsonValue;
  readonly createdAt: number;
}

/** A fact the buddy keeps. `keptAt` is `null` while the fact waits for its user to keep it. */
export interface PortableBuddyMemory {
  readonly id: BuddyMemoryId;
  readonly kind: BuddyMemoryKind;
  readonly text: string;
  readonly useCount: number;
  readonly lastUsedAt: number;
  readonly keptAt: number | null;
  readonly createdAt: number;
}

/** A line the familiar said, newest first in its part. */
export interface PortableBuddyReaction {
  readonly eventKey: string;
  readonly event: BuddyEvent;
  readonly line: string;
  readonly source: BuddyReactionSource;
  readonly at: number;
}

export interface PortableBuddyAgent extends PortableBuddyHeader {
  readonly part: "agent";
  readonly contextTokens: { readonly value: number; readonly updatedAt: number } | null;
  readonly drafts: readonly { readonly id: BuddyDraftId; readonly kind: BuddyProposalKind; readonly value: JsonValue; readonly createdAt: number }[];
  readonly chatEntries: readonly PortableLoopEntry[];
  readonly memories: readonly PortableBuddyMemory[];
  readonly reactions: readonly PortableBuddyReaction[];
  readonly drawnSheets: readonly { readonly assetId: AssetId; readonly createdAt: number }[];
}

export interface PortableBuddySession extends PortableBuddyHeader {
  readonly part: "session";
  readonly branch: {
    readonly id: BuddyBranchId;
    readonly name: string;
    readonly headSnapshotId: BuddySnapshotId;
    readonly installedSnapshotId: BuddySnapshotId | null;
    readonly createdAt: number;
    readonly updatedAt: number;
  };
  readonly snapshots: readonly {
    readonly id: BuddySnapshotId;
    readonly parentId: BuddySnapshotId | null;
    readonly mergeParentId: BuddySnapshotId | null;
    readonly message: string;
    readonly kind: BuddySnapshotKind;
    readonly author: BuddySnapshotAuthor;
    readonly sourcePluginId: PluginId | null;
    readonly sourceVersion: string | null;
    readonly createdAt: number;
    readonly files: Readonly<Record<string, string>>;
  }[];
  readonly blobs: readonly { readonly hash: string; readonly createdAt: number; readonly bytes: Uint8Array }[];
  readonly builds: readonly {
    readonly workloadId: WorkloadId;
    readonly startSeq: number;
    readonly ordinal: number;
    readonly preamble: string;
    readonly outcome: BuddyBuildOutcome | null;
    readonly endedAt: number | null;
    readonly createdAt: number;
  }[];
  readonly logs: readonly {
    readonly id: BuddyBuildLogId;
    readonly command: string;
    readonly stdout: Uint8Array;
    readonly stderr: Uint8Array;
    readonly exitCode: number;
    readonly createdAt: number;
  }[];
  readonly entries: readonly PortableLoopEntry[];
  readonly limit: { readonly value: BuddyLimit; readonly updatedAt: number } | null;
  readonly memoryCalls: readonly { readonly throughSeq: number; readonly tokens: number; readonly costUsd: number; readonly createdAt: number }[];
}

export type PortableBuddyPart = PortableBuddyAgent | PortableBuddySession;

// A session part as its file spells it: blob and log bytes ride as base64 text.
type WireBlob = Omit<PortableBuddySession["blobs"][number], "bytes"> & { readonly bytes: string };
type WireLog = Omit<PortableBuddySession["logs"][number], "stdout" | "stderr"> & { readonly stdout: string; readonly stderr: string };
type WireBody =
  | PortableBuddyAgent
  | (Omit<PortableBuddySession, "blobs" | "logs"> & { readonly blobs: readonly WireBlob[]; readonly logs: readonly WireLog[] });

// Bytes ride as base64 text; `fromWire` decodes them, so the schema checks the text and the value holds bytes.
const base64Bytes = z.base64();

/** How many reactions the buddy keeps; the oldest beyond this go. */
export const BUDDY_REACTION_HISTORY_MAX = 30;

export const buddyLimitSchema = z
  .strictObject({ tokens: z.int().positive().nullable(), usd: z.number().positive().nullable() })
  .refine((limit) => limit.tokens !== null || limit.usd !== null, { error: "set a token limit, a money limit or both" }) satisfies z.ZodType<BuddyLimit>;

// A part's schema for a restore at `restoredAt`: every stamp the part carries is bounded by it, with the clock-skew
// tolerance a backup from a box whose clock runs fast needs.
function bodySchemaAt(restoredAt: number): z.ZodType<WireBody> {
  const stamp = z
    .int()
    .nonnegative()
    .max(restoredAt + BUDDY_BACKUP_CLOCK_SKEW_MS);

  const snapshotSchema = z.strictObject({
    id: typeIdSchema(ID_PREFIX.buddySnapshot),
    parentId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
    mergeParentId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
    message: z.string(),
    // A backup made before snapshots carried their kind reads every one as a build's.
    kind: z.enum(BUDDY_SNAPSHOT_KINDS).default("build"),
    author: z.enum(BUDDY_SNAPSHOT_AUTHORS),
    sourcePluginId: typeIdSchema(ID_PREFIX.plugin).nullable(),
    sourceVersion: z.string().nullable(),
    createdAt: stamp,
    /** Path to the hex SHA-256 of the file's bytes. */
    files: z.record(z.string(), z.string()),
  });

  const blobSchema = z.strictObject({ hash: z.string(), createdAt: stamp, bytes: base64Bytes });

  const branchSchema = z.strictObject({
    id: typeIdSchema(ID_PREFIX.buddyBranch),
    name: z.string(),
    headSnapshotId: typeIdSchema(ID_PREFIX.buddySnapshot),
    installedSnapshotId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
    createdAt: stamp,
    updatedAt: stamp,
  });

  const buildSchema = z.strictObject({
    workloadId: typeIdSchema(ID_PREFIX.workload),
    startSeq: z.int().nonnegative(),
    ordinal: z.int().nonnegative(),
    preamble: z.string(),
    outcome: z.enum(BUDDY_BUILD_OUTCOMES).nullable(),
    endedAt: stamp.nullable(),
    createdAt: stamp,
  });

  const logSchema = z.strictObject({
    id: typeIdSchema(ID_PREFIX.buddyBuildLog),
    command: z.string(),
    stdout: base64Bytes,
    stderr: base64Bytes,
    exitCode: z.int(),
    createdAt: stamp,
  });

  const entrySchema = z.strictObject({ seq: z.int().positive(), body: jsonValueSchema, createdAt: stamp });
  const entriesSchema = z.array(entrySchema).max(BUDDY_BACKUP_ENTRIES_MAX);

  // The companion row as its user knew it, each field to the bounds the hatch form and the `buddies` checks hold. The pet
  // is `null` for a made-your-own sheet whose asset was gone at export.
  const companionSchema = z.strictObject({
    name: buddyHatchFormSchema.shape.name.unwrap().nullable(),
    // Absent on a part an older build wrote. The restore cleans it again before it lands.
    personality: z.string().max(BUDDY_PERSONALITY_MAX).nullable().optional(),
    temperament: z.enum(BUDDY_TEMPERAMENTS),
    pet: buddyPetSchema.nullable(),
    stats: z.record(z.enum(BUDDY_STATS), z.int().min(0).max(BUDDY_STAT_MAX)),
    bondXp: z.int().nonnegative(),
    mood: z.enum(BUDDY_MOODS),
    moodAt: stamp.nullable(),
    lastSeenAt: stamp.nullable(),
    memoryOn: z.boolean(),
    hatchedAt: stamp,
  });

  // A chat-area draft: its value is checked again by its kind's own parse at restore, as the draft door checks it.
  const draftSchema = z.strictObject({
    id: typeIdSchema(ID_PREFIX.buddyDraft),
    kind: z.enum(BUDDY_PROPOSAL_KINDS),
    value: jsonValueSchema,
    createdAt: stamp,
  });

  // The limit the user set on the session, through the limit door's own schema.
  const limitSchema = z.strictObject({ value: buddyLimitSchema, updatedAt: stamp });

  // A fact the buddy keeps about its user, to the bounds the extraction holds. `keptAt` is the user's consent: `null` while
  // the fact waits for them. The restore redacts the text again, because the file is outside input.
  const memorySchema = z.strictObject({
    id: typeIdSchema(ID_PREFIX.buddyMemory),
    kind: z.enum(BUDDY_MEMORY_KINDS),
    text: z.string().trim().min(1).max(BUDDY_MEMORY_TEXT_MAX),
    useCount: z.int().nonnegative(),
    lastUsedAt: stamp,
    keptAt: stamp.nullable(),
    createdAt: stamp,
  });

  // One fact extraction a session ran: how far it read and what it spent, which the session's limit counts.
  const memoryCallSchema = z.strictObject({
    throughSeq: z.int().nonnegative(),
    tokens: z.int().nonnegative(),
    costUsd: z.number().nonnegative(),
    createdAt: stamp,
  });

  // One line the familiar said, keyed by the host event it answered.
  const reactionSchema = z.strictObject({
    eventKey: z.string().min(1),
    event: z.enum(BUDDY_EVENTS),
    line: z.string().min(1).max(BUDDY_REACTION_LINE_MAX),
    source: z.enum(BUDDY_REACTION_SOURCES),
    at: stamp,
  });

  // A sheet a hatch run packed: the asset it is and when it was packed. The restore keeps it only on an asset the
  // restoring account owns.
  const drawnSheetSchema = z.strictObject({ assetId: typeIdSchema(ID_PREFIX.asset), createdAt: stamp });

  const envelopeShape = { schemaKind: z.literal(BUDDY_SCHEMA_KIND), schemaVersion: z.int().positive() };
  const headerShape = {
    ownerUserId: userIdSchema,
    ownerIdentity: loginIdentitySchema.optional(),
    agentUserId: userIdSchema,
    /** `null` for a buddy whose companion row was missing at export. */
    companion: companionSchema.nullable().optional(),
  };

  const agentPartSchema = z.strictObject({
    ...envelopeShape,
    ...headerShape,
    part: z.literal("agent"),
    /** The context size the user set, or null for the default. */
    contextTokens: z.strictObject({ value: z.int().positive(), updatedAt: stamp }).nullable(),
    drafts: z.array(draftSchema).max(BUDDY_BACKUP_DRAFTS_MAX).optional(),
    /** The chat area's record, in `seq` order. */
    chatEntries: entriesSchema.optional(),
    memories: z.array(memorySchema).max(BUDDY_BACKUP_MEMORIES_MAX).optional(),
    /** Newest first. */
    reactions: z.array(reactionSchema).max(BUDDY_REACTION_HISTORY_MAX).optional(),
    /** The sheets the user's hatch runs packed, by asset. */
    drawnSheets: z.array(drawnSheetSchema).max(BUDDY_BACKUP_DRAWN_SHEETS_MAX).optional(),
  });

  const sessionPartSchema = z.strictObject({
    ...envelopeShape,
    ...headerShape,
    part: z.literal("session"),
    branch: branchSchema,
    /** Parents before children. */
    snapshots: z.array(snapshotSchema).max(BUDDY_BACKUP_SNAPSHOTS_MAX),
    blobs: z.array(blobSchema).max(BUDDY_BACKUP_BLOBS_MAX),
    builds: z.array(buildSchema).max(BUDDY_BACKUP_BUILDS_MAX),
    logs: z.array(logSchema).max(BUDDY_BACKUP_LOGS_MAX),
    entries: entriesSchema,
    limit: limitSchema.nullable().optional(),
    memoryCalls: z.array(memoryCallSchema).max(BUDDY_BACKUP_MEMORY_CALLS_MAX).optional(),
  });

  return z
    .discriminatedUnion("part", [agentPartSchema, sessionPartSchema])
    .superRefine((part, ctx) => {
      const since = (version: number, key: string, value: unknown): void => {
        if (part.schemaVersion >= version !== (value !== undefined)) {
          ctx.addIssue({ code: "custom", path: [key], message: `${key} is required from version ${String(version)} and absent before it` });
        }
      };
      since(OWNER_IDENTITY_SINCE, "ownerIdentity", part.ownerIdentity);
      const companionEra =
        part.part === "agent"
          ? { companion: part.companion, drafts: part.drafts, chatEntries: part.chatEntries, memories: part.memories }
          : { companion: part.companion, limit: part.limit, memoryCalls: part.memoryCalls };
      for (const [key, value] of Object.entries(companionEra)) {
        since(COMPANION_SINCE, key, value);
      }
      if (part.part === "agent") {
        since(REACTIONS_SINCE, "reactions", part.reactions);
        since(DRAWN_SHEETS_SINCE, "drawnSheets", part.drawnSheets);
      }
    })
    .transform(({ schemaKind: _kind, schemaVersion: _version, ownerIdentity, companion, ...part }): WireBody => {
      const header = { ownerIdentity: ownerIdentity ?? null, companion: companion ?? null };
      return part.part === "agent"
        ? {
            ...part,
            ...header,
            drafts: part.drafts ?? [],
            chatEntries: part.chatEntries ?? [],
            memories: part.memories ?? [],
            reactions: part.reactions ?? [],
            drawnSheets: part.drawnSheets ?? [],
          }
        : { ...part, ...header, limit: part.limit ?? null, memoryCalls: part.memoryCalls ?? [] };
    });
}

const encode = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const decode = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "base64"));

// A built part is always the current version, so it always carries the maker's login identity.
type BuiltBuddyPart = PortableBuddyPart & { readonly ownerIdentity: LoginIdentity };

/**
 * A part as a backup carries it: every array clipped to the cap its restore reads under, the newest rows kept. The
 * export hands its reads through here, so a box that holds more than a file may carry still writes a part its own
 * restore accepts. Snapshots and blobs are the session's graph closure: no clip can shorten it without breaking a
 * parent or file it names, so their caps are the workspace's own limits, which production never lets a session pass.
 */
export function fitBuddyPart(part: BuiltBuddyPart): BuiltBuddyPart;
export function fitBuddyPart(part: PortableBuddyAgent): PortableBuddyAgent;
export function fitBuddyPart(part: PortableBuddySession): PortableBuddySession;
export function fitBuddyPart(part: PortableBuddyPart): PortableBuddyPart;
export function fitBuddyPart(part: PortableBuddyPart): PortableBuddyPart {
  if (part.part === "agent") {
    return {
      ...part,
      drafts: part.drafts.slice(-BUDDY_BACKUP_DRAFTS_MAX),
      chatEntries: part.chatEntries.slice(-BUDDY_BACKUP_ENTRIES_MAX),
      memories: part.memories.slice(0, BUDDY_BACKUP_MEMORIES_MAX),
      reactions: part.reactions.slice(0, BUDDY_REACTION_HISTORY_MAX),
      // The file spells a drawing by the asset it is and when it was made; the stored place is this box's own.
      drawnSheets: part.drawnSheets.slice(0, BUDDY_BACKUP_DRAWN_SHEETS_MAX).map(({ assetId, createdAt }) => ({ assetId, createdAt })),
    };
  }
  const entries = part.entries.slice(-BUDDY_BACKUP_ENTRIES_MAX);
  const kept = new Set(entries.map((entry) => entry.seq));
  return {
    ...part,
    builds: part.builds.slice(-BUDDY_BACKUP_BUILDS_MAX),
    logs: part.logs.slice(-BUDDY_BACKUP_LOGS_MAX),
    // A memory call names the entry its extraction read: one whose entry the clip dropped goes with it, so a part this
    // writes still passes its own restore.
    entries,
    memoryCalls: part.memoryCalls.filter((call) => kept.has(call.throughSeq)).slice(-BUDDY_BACKUP_MEMORY_CALLS_MAX),
  };
}

function toWire(part: PortableBuddyPart): WireBody {
  if (part.part === "agent") {
    return part;
  }
  return {
    ...part,
    blobs: part.blobs.map((blob) => ({ ...blob, bytes: encode(blob.bytes) })),
    logs: part.logs.map((log) => ({ ...log, stdout: encode(log.stdout), stderr: encode(log.stderr) })),
  };
}

function fromWire(body: WireBody): PortableBuddyPart {
  if (body.part === "agent") {
    return body;
  }
  return {
    ...body,
    blobs: body.blobs.map((blob) => ({ ...blob, bytes: decode(blob.bytes) })),
    logs: body.logs.map((log) => ({ ...log, stdout: decode(log.stdout), stderr: decode(log.stderr) })),
  };
}

// The serde a restore at `restoredAt` reads with. Building a part reads no schema, so any bound serves `build`.
function serdeAt(restoredAt: number): JsonSerde<PortableBuddyPart> {
  return defineJsonObjectSerde<PortableBuddyPart, WireBody>({
    schemaKind: BUDDY_SCHEMA_KIND,
    schemaVersion: BUDDY_SCHEMA_VERSION,
    bodySchema: bodySchemaAt(restoredAt),
    toWire,
    fromWire,
  });
}

const builder = serdeAt(Number.MAX_SAFE_INTEGER);

export const buildBuddyPart: (part: BuiltBuddyPart) => Uint8Array = builder.build;

/** Read a part for a restore at `restoredAt` (epoch milliseconds): a stamp past it refuses the part as malformed. */
export function parseBuddyPart(bytes: Uint8Array, restoredAt: number): PortableParse<PortableBuddyPart> {
  return serdeAt(restoredAt).parse(bytes);
}
