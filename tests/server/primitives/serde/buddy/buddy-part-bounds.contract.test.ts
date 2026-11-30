// A buddy backup part is read at its restore time (D362): a stamp past that time refuses the part, so a file cannot date
// a reaction line or a fact ahead of every real one, and a stamp at that time reads. The facts, the chat and loop
// records, the snapshots and the blobs stop at their named caps: a part at a cap reads, and one past it is refused.
// Red: a stamp schema with no upper bound, or an array with no cap, reads the part past it.
// @subject packages/server/src/primitives/serde/buddy/index.ts

import { BUDDY_BUILD_OUTCOMES, BUDDY_EVENTS, BUDDY_MEMORY_KINDS, BUDDY_MOODS, BUDDY_REACTION_SOURCES, BUDDY_TEMPERAMENT_DEFAULT } from "@orb/contracts/buddy";
import { handleSchema } from "@orb/contracts/identity";
import type { PortableParseFailure } from "@orb/contracts/portability";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import type { PortableBuddyCompanion } from "#server/primitives/serde/buddy/index.ts";
import {
  BUDDY_BACKUP_BLOBS_MAX,
  BUDDY_BACKUP_ENTRIES_MAX,
  BUDDY_BACKUP_MEMORIES_MAX,
  BUDDY_BACKUP_SNAPSHOTS_MAX,
  buildBuddyPart,
  parseBuddyPart,
} from "#server/primitives/serde/buddy/index.ts";

const MALFORMED: PortableParseFailure = "malformed";
const RESTORED_AT = FROZEN_AT_MS;
const LATER = RESTORED_AT + 1;

const ids = createIdSource(createSeededIds().next);
const header = {
  ownerUserId: ids.userId(),
  agentUserId: ids.userId(),
  ownerIdentity: { provider: "local", handle: handleSchema.parse("wren") },
} as const;
const headId = ids.typeId(ID_PREFIX.buddySnapshot);

const wireSchema = z.record(z.string(), z.json());
type Wire = z.infer<typeof wireSchema>;

/** A part as its file spells it, so a case can rewrite any key the way a forger would. */
function wireOf(bytes: Uint8Array): Wire {
  return wireSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

const bytesOf = (wire: Wire): Uint8Array => new TextEncoder().encode(JSON.stringify(wire));

const companion = {
  name: null,
  temperament: BUDDY_TEMPERAMENT_DEFAULT,
  pet: null,
  stats: { lore: 0, wit: 0, warmth: 0, mischief: 0, focus: 0 },
  bondXp: 0,
  mood: BUDDY_MOODS[0],
  moodAt: null,
  lastSeenAt: null,
  memoryOn: false,
  hatchedAt: RESTORED_AT,
} as const satisfies PortableBuddyCompanion;

const agentPart = wireOf(
  buildBuddyPart({
    part: "agent",
    ...header,
    companion,
    contextTokens: { value: 4096, updatedAt: RESTORED_AT },
    drafts: [],
    chatEntries: [],
    memories: [],
    reactions: [],
    drawnSheets: [],
  }),
);

const sessionPart = wireOf(
  buildBuddyPart({
    part: "session",
    ...header,
    companion: null,
    branch: {
      id: ids.typeId(ID_PREFIX.buddyBranch),
      name: "kept",
      headSnapshotId: headId,
      installedSnapshotId: null,
      createdAt: RESTORED_AT,
      updatedAt: RESTORED_AT,
    },
    snapshots: [],
    blobs: [],
    builds: [],
    logs: [],
    entries: [],
    limit: null,
    memoryCalls: [],
  }),
);

const memory = (at: number, keptAt: number | null): Wire => ({
  id: ids.typeId(ID_PREFIX.buddyMemory),
  kind: BUDDY_MEMORY_KINDS[0],
  text: "Prefers dark themes.",
  useCount: 0,
  lastUsedAt: at,
  keptAt,
  createdAt: at,
});
const reaction = (at: number): Wire => ({ eventKey: "event-1", event: BUDDY_EVENTS[0], line: "Nice.", source: BUDDY_REACTION_SOURCES[0], at });
const entry = (at: number): Wire => ({ seq: 1, body: { kind: "user", text: "Hi." }, createdAt: at });
const snapshot = (at: number): Wire => ({
  id: headId,
  parentId: null,
  mergeParentId: null,
  message: "start",
  kind: "start",
  author: "owner",
  sourcePluginId: null,
  sourceVersion: null,
  createdAt: at,
  files: {},
});
const blob = (at: number): Wire => ({ hash: "0".repeat(64), createdAt: at, bytes: "" });
const build = (endedAt: number): Wire => ({
  workloadId: ids.typeId(ID_PREFIX.workload),
  startSeq: 0,
  ordinal: 0,
  preamble: "",
  outcome: BUDDY_BUILD_OUTCOMES[0],
  endedAt,
  createdAt: RESTORED_AT,
});

// Each stamp a forger could move, as the part that carries it at `at`.
const STAMP_CASES: readonly (readonly [string, (at: number) => Wire])[] = [
  ["a reaction line", (at): Wire => ({ ...agentPart, reactions: [reaction(at)] })],
  ["a fact's creation", (at): Wire => ({ ...agentPart, memories: [memory(at, null)] })],
  ["a fact's consent", (at): Wire => ({ ...agentPart, memories: [memory(RESTORED_AT, at)] })],
  ["a chat entry", (at): Wire => ({ ...agentPart, chatEntries: [entry(at)] })],
  ["the companion's hatch", (at): Wire => ({ ...agentPart, companion: { ...companion, hatchedAt: at } })],
  ["the context size", (at): Wire => ({ ...agentPart, contextTokens: { value: 4096, updatedAt: at } })],
  ["a snapshot", (at): Wire => ({ ...sessionPart, snapshots: [snapshot(at)] })],
  ["a blob", (at): Wire => ({ ...sessionPart, snapshots: [snapshot(RESTORED_AT)], blobs: [blob(at)] })],
  ["a build's end", (at): Wire => ({ ...sessionPart, snapshots: [snapshot(RESTORED_AT)], builds: [build(at)] })],
  ["a loop entry", (at): Wire => ({ ...sessionPart, snapshots: [snapshot(RESTORED_AT)], entries: [entry(at)] })],
];

test.for(STAMP_CASES)("a part whose %s is stamped at the restore time reads, and one stamped past it is refused", ([, at]) => {
  expect(parseBuddyPart(bytesOf(at(RESTORED_AT)), RESTORED_AT)).toMatchObject({ ok: true });
  expect(parseBuddyPart(bytesOf(at(LATER)), RESTORED_AT)).toStrictEqual({ ok: false, reason: MALFORMED });
});

// Each capped record, as the part that carries `count` of it.
const CAP_CASES: readonly (readonly [string, number, (count: number) => Wire])[] = [
  ["facts", BUDDY_BACKUP_MEMORIES_MAX, (count): Wire => ({ ...agentPart, memories: Array.from({ length: count }, () => memory(RESTORED_AT, null)) })],
  ["chat entries", BUDDY_BACKUP_ENTRIES_MAX, (count): Wire => ({ ...agentPart, chatEntries: Array.from({ length: count }, () => entry(RESTORED_AT)) })],
  [
    "loop entries",
    BUDDY_BACKUP_ENTRIES_MAX,
    (count): Wire => ({ ...sessionPart, snapshots: [snapshot(RESTORED_AT)], entries: Array.from({ length: count }, () => entry(RESTORED_AT)) }),
  ],
  ["snapshots", BUDDY_BACKUP_SNAPSHOTS_MAX, (count): Wire => ({ ...sessionPart, snapshots: Array.from({ length: count }, () => snapshot(RESTORED_AT)) })],
  [
    "blobs",
    BUDDY_BACKUP_BLOBS_MAX,
    (count): Wire => ({ ...sessionPart, snapshots: [snapshot(RESTORED_AT)], blobs: Array.from({ length: count }, () => blob(RESTORED_AT)) }),
  ],
];

test.for(CAP_CASES)("a part carrying %s up to their cap reads, and one past it is refused", ([, cap, carrying]) => {
  expect(parseBuddyPart(bytesOf(carrying(cap)), RESTORED_AT)).toMatchObject({ ok: true });
  expect(parseBuddyPart(bytesOf(carrying(cap + 1)), RESTORED_AT)).toStrictEqual({ ok: false, reason: MALFORMED });
});
