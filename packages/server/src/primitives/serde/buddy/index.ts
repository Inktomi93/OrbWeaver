// The one home for the buddy's backup files (D362). A buddy travels as independent parts, each importable on its own
// and in any order, because an uploaded folder splits into batches: one `agent` part (its grants and settings, which
// live in the main database) and one `session` part per session (everything the buddy database holds for it).
//
// Every part names the account that made it, by its id and its login identity (`ownerUserId`, `ownerIdentity`), and
// the buddy principal it was made under (`agentUserId`). A restore reads the first two to refuse another account's
// file and ignores the third except to re-key rows onto the principal the restoring account holds, so no wire id
// decides who owns a restored row. A snapshot's author is `agent` or `owner`, never an id, for the same reason.
// Version 1 parts carry no login identity and are read forever; they match the restoring account by id only.
//
// A session part is closed: it holds every snapshot its head and installed pointer reach, the file maps and blobs of
// those snapshots, and the builds, build logs and loop entries of the session. Snapshots no session reaches are
// history nothing can read and are not carried.

import type { BuddyBuildOutcome } from "@orb/contracts/buddy";
import { BUDDY_BUILD_OUTCOMES } from "@orb/contracts/buddy";
import { AGENT_ACTIONS, userIdSchema } from "@orb/contracts/identity";
import { BUDDY_SCHEMA_KIND } from "@orb/contracts/portability";
import type { LoginIdentity } from "@orb/contracts/session";
import { loginIdentitySchema } from "@orb/contracts/session";
import type { BuddyBranchId, BuddyBuildLogId, BuddySnapshotId, PluginId, UserId, WorkloadId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { z } from "zod";
import { defineJsonObjectSerde } from "#primitives/serde/lib";

const BUDDY_SCHEMA_VERSION = 2;
// The first version whose parts carry `ownerIdentity`; it is required from here on and absent before.
const OWNER_IDENTITY_SINCE = 2;

/** Who wrote a snapshot: the buddy's agent principal or its user. */
export const BUDDY_SNAPSHOT_AUTHORS = ["agent", "owner"] as const;
export type BuddySnapshotAuthor = (typeof BUDDY_SNAPSHOT_AUTHORS)[number];

const stamp = z.int().nonnegative();
// Bytes ride as base64 text; `fromWire` decodes them, so the schema checks the text and the value holds bytes.
const base64Bytes = z.base64();

const snapshotSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.buddySnapshot),
  parentId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
  mergeParentId: typeIdSchema(ID_PREFIX.buddySnapshot).nullable(),
  message: z.string(),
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

const grantSchema = z.strictObject({ action: z.enum(AGENT_ACTIONS), grantedAt: stamp });

const envelopeShape = { schemaKind: z.literal(BUDDY_SCHEMA_KIND), schemaVersion: z.int().positive() };
const headerShape = { ownerUserId: userIdSchema, ownerIdentity: loginIdentitySchema.optional(), agentUserId: userIdSchema };

const agentPartSchema = z.strictObject({
  ...envelopeShape,
  ...headerShape,
  part: z.literal("agent"),
  grants: z.array(grantSchema),
  /** The context size the user set, or null for the default. */
  contextTokens: z.strictObject({ value: z.int().positive(), updatedAt: stamp }).nullable(),
});

const sessionPartSchema = z.strictObject({
  ...envelopeShape,
  ...headerShape,
  part: z.literal("session"),
  branch: branchSchema,
  /** Parents before children. */
  snapshots: z.array(snapshotSchema),
  blobs: z.array(blobSchema),
  builds: z.array(buildSchema),
  logs: z.array(logSchema),
  entries: z.array(entrySchema),
});

/** The header every part carries. `ownerIdentity` is `null` only on a part an older build wrote. */
interface PortableBuddyHeader {
  readonly ownerUserId: UserId;
  readonly ownerIdentity: LoginIdentity | null;
  readonly agentUserId: UserId;
}

export interface PortableBuddyAgent extends PortableBuddyHeader {
  readonly part: "agent";
  readonly grants: readonly { readonly action: (typeof AGENT_ACTIONS)[number]; readonly grantedAt: number }[];
  readonly contextTokens: { readonly value: number; readonly updatedAt: number } | null;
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
  readonly entries: readonly { readonly seq: number; readonly body: JsonValue; readonly createdAt: number }[];
}

export type PortableBuddyPart = PortableBuddyAgent | PortableBuddySession;

const bodySchema = z
  .discriminatedUnion("part", [agentPartSchema, sessionPartSchema])
  .superRefine((part, ctx) => {
    if (part.schemaVersion >= OWNER_IDENTITY_SINCE !== (part.ownerIdentity !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["ownerIdentity"],
        message: `ownerIdentity is required from version ${String(OWNER_IDENTITY_SINCE)} and absent before it`,
      });
    }
  })
  .transform(({ schemaKind: _kind, schemaVersion: _version, ownerIdentity, ...part }) => ({ ...part, ownerIdentity: ownerIdentity ?? null }));
type WireBody = z.output<typeof bodySchema>;

const encode = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const decode = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "base64"));

// A built part is always the current version, so it always carries the maker's login identity.
type BuiltBuddyPart = PortableBuddyPart & { readonly ownerIdentity: LoginIdentity };

function toWire(part: PortableBuddyPart): WireBody {
  if (part.part === "agent") {
    return { ...part, grants: [...part.grants] };
  }
  return {
    ...part,
    snapshots: part.snapshots.map((snapshot) => ({ ...snapshot, files: { ...snapshot.files } })),
    builds: [...part.builds],
    entries: [...part.entries],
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

const serde = defineJsonObjectSerde<PortableBuddyPart, WireBody>({
  schemaKind: BUDDY_SCHEMA_KIND,
  schemaVersion: BUDDY_SCHEMA_VERSION,
  bodySchema,
  toWire,
  fromWire,
});

export const buildBuddyPart: (part: BuiltBuddyPart) => Uint8Array = serde.build;
export const parseBuddyPart = serde.parse;
