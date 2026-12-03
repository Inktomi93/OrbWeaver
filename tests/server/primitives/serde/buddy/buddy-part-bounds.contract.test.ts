// A buddy backup part is read at its restore time (D362): a stamp past that time by more than the clock-skew
// tolerance refuses the part, so a file cannot date a reaction line or a fact ahead of every real one, while a box
// whose clock runs minutes fast still restores. Every array stops at its named cap: a part at a cap reads, and one
// past it is refused. The export's `fitBuddyPart` clips to the same caps, keeping the newest rows, so the part it
// writes is one its own restore accepts.
// Red: a stamp schema with no upper bound, an array with no cap, or a clip that keeps the oldest rows.
// @subject packages/server/src/primitives/serde/buddy/index.ts

import {
  BUDDY_BUILD_OUTCOMES,
  BUDDY_EVENTS,
  BUDDY_MEMORY_KINDS,
  BUDDY_MOODS,
  BUDDY_PROPOSAL_KINDS,
  BUDDY_REACTION_HISTORY_MAX,
  BUDDY_REACTION_SOURCES,
  BUDDY_TEMPERAMENT_DEFAULT,
  BUDDY_WORKSPACE_CAPS,
} from "@orb/contracts/buddy";
import { handleSchema } from "@orb/contracts/identity";
import type { PortableParseFailure } from "@orb/contracts/portability";
import { BUDDY_SCHEMA_KIND } from "@orb/contracts/portability";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import type { PortableBuddyAgent, PortableBuddyCompanion, PortableBuddySession } from "#server/primitives/serde/buddy/index.ts";
import {
  BUDDY_BACKUP_BLOBS_MAX,
  BUDDY_BACKUP_BUILDS_MAX,
  BUDDY_BACKUP_CLOCK_SKEW_MS,
  BUDDY_BACKUP_DRAFTS_MAX,
  BUDDY_BACKUP_DRAWN_SHEETS_MAX,
  BUDDY_BACKUP_ENTRIES_MAX,
  BUDDY_BACKUP_LOGS_MAX,
  BUDDY_BACKUP_MEMORIES_MAX,
  BUDDY_BACKUP_MEMORY_CALLS_MAX,
  BUDDY_BACKUP_SNAPSHOTS_MAX,
  buildBuddyPart,
  fitBuddyPart,
  parseBuddyPart,
} from "#server/primitives/serde/buddy/index.ts";

const MALFORMED: PortableParseFailure = "malformed";
const RESTORED_AT = FROZEN_AT_MS;
const AT_SKEW = RESTORED_AT + BUDDY_BACKUP_CLOCK_SKEW_MS;
const LATER = AT_SKEW + 1;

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

test.for(STAMP_CASES)("a part whose %s is stamped within the clock-skew tolerance reads, and one past it is refused", ([, at]) => {
  expect(parseBuddyPart(bytesOf(at(RESTORED_AT)), RESTORED_AT)).toMatchObject({ ok: true });
  expect(parseBuddyPart(bytesOf(at(AT_SKEW)), RESTORED_AT)).toMatchObject({ ok: true });
  expect(parseBuddyPart(bytesOf(at(LATER)), RESTORED_AT)).toStrictEqual({ ok: false, reason: MALFORMED });
});

const draft = (at: number): Wire => ({ id: ids.typeId(ID_PREFIX.buddyDraft), kind: BUDDY_PROPOSAL_KINDS[0], value: {}, createdAt: at });
const drawnSheet = (at: number): Wire => ({ assetId: ids.typeId(ID_PREFIX.asset), createdAt: at });
const buildLog = (at: number): Wire => ({
  id: ids.typeId(ID_PREFIX.buddyBuildLog),
  command: "echo hi",
  stdout: "",
  stderr: "",
  exitCode: 0,
  createdAt: at,
});
const memoryCall = (at: number): Wire => ({ throughSeq: 1, tokens: 1, costUsd: 0, createdAt: at });

// Each capped record, as the part that carries `count` of it.
const CAP_CASES: readonly (readonly [string, number, (count: number) => Wire])[] = [
  ["drafts", BUDDY_BACKUP_DRAFTS_MAX, (count): Wire => ({ ...agentPart, drafts: Array.from({ length: count }, () => draft(RESTORED_AT)) })],
  ["facts", BUDDY_BACKUP_MEMORIES_MAX, (count): Wire => ({ ...agentPart, memories: Array.from({ length: count }, () => memory(RESTORED_AT, null)) })],
  ["chat entries", BUDDY_BACKUP_ENTRIES_MAX, (count): Wire => ({ ...agentPart, chatEntries: Array.from({ length: count }, () => entry(RESTORED_AT)) })],
  [
    "drawn sheets",
    BUDDY_BACKUP_DRAWN_SHEETS_MAX,
    (count): Wire => ({ ...agentPart, drawnSheets: Array.from({ length: count }, () => drawnSheet(RESTORED_AT)) }),
  ],
  ["snapshots", BUDDY_BACKUP_SNAPSHOTS_MAX, (count): Wire => ({ ...sessionPart, snapshots: Array.from({ length: count }, () => snapshot(RESTORED_AT)) })],
  ["builds", BUDDY_BACKUP_BUILDS_MAX, (count): Wire => ({ ...sessionPart, builds: Array.from({ length: count }, () => build(RESTORED_AT)) })],
  ["build logs", BUDDY_BACKUP_LOGS_MAX, (count): Wire => ({ ...sessionPart, logs: Array.from({ length: count }, () => buildLog(RESTORED_AT)) })],
  [
    "loop entries",
    BUDDY_BACKUP_ENTRIES_MAX,
    (count): Wire => ({ ...sessionPart, snapshots: [snapshot(RESTORED_AT)], entries: Array.from({ length: count }, () => entry(RESTORED_AT)) }),
  ],
  [
    "memory calls",
    BUDDY_BACKUP_MEMORY_CALLS_MAX,
    (count): Wire => ({
      ...sessionPart,
      snapshots: [snapshot(RESTORED_AT)],
      entries: [entry(RESTORED_AT)],
      memoryCalls: Array.from({ length: count }, () => memoryCall(RESTORED_AT)),
    }),
  ],
];

test.for(CAP_CASES)("a part carrying %s up to their cap reads, and one past it is refused", ([, cap, carrying]) => {
  expect(parseBuddyPart(bytesOf(carrying(cap)), RESTORED_AT)).toMatchObject({ ok: true });
  expect(parseBuddyPart(bytesOf(carrying(cap + 1)), RESTORED_AT)).toStrictEqual({ ok: false, reason: MALFORMED });
});

test("a fact's text is trimmed, and one with no visible character is refused", () => {
  const padded = { ...memory(RESTORED_AT, null), text: "  dark themes  " };
  const read = parseBuddyPart(bytesOf({ ...agentPart, memories: [padded] }), RESTORED_AT);
  expect(read.ok && read.value.part === "agent" ? read.value.memories[0]?.text : null).toBe("dark themes");
  expect(parseBuddyPart(bytesOf({ ...agentPart, memories: [{ ...memory(RESTORED_AT, null), text: "   " }] }), RESTORED_AT)).toStrictEqual({
    ok: false,
    reason: MALFORMED,
  });
});

// The era rule: a field required from version N is refused on a part from before N, so an old file cannot smuggle a
// newer era's rows past the version it names. The minimal v2 parts carry exactly one field too new for them.
const V2_AGENT: Wire = {
  schemaKind: BUDDY_SCHEMA_KIND,
  schemaVersion: 2,
  part: "agent",
  ...header,
  contextTokens: null,
  drafts: [],
};
const V2_SESSION: Wire = {
  schemaKind: BUDDY_SCHEMA_KIND,
  schemaVersion: 2,
  part: "session",
  ...header,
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
};

test("a part from before an era is refused when it carries that era's field", () => {
  expect(parseBuddyPart(bytesOf(V2_AGENT), RESTORED_AT)).toStrictEqual({ ok: false, reason: MALFORMED });
  expect(parseBuddyPart(bytesOf(V2_SESSION), RESTORED_AT)).toStrictEqual({ ok: false, reason: MALFORMED });
});

// A session's snapshot graph and the blobs it names cannot be clipped without dropping a parent, a head or a file, so
// their caps are the owner's workspace limits: production refuses to grow a workspace past either, so a legitimate box
// always writes a part its own restore accepts. Those two shapes are production-sized, so the pin is the alignment.
test("the snapshot and blob caps are the workspace limits a session's graph can never pass", () => {
  expect(BUDDY_BACKUP_SNAPSHOTS_MAX).toBe(BUDDY_WORKSPACE_CAPS.snapshots);
  expect(BUDDY_BACKUP_BLOBS_MAX).toBe(BUDDY_WORKSPACE_CAPS["file-entries"]);
});

const AGENT_PART: PortableBuddyAgent = {
  part: "agent",
  ...header,
  companion: null,
  contextTokens: null,
  drafts: [],
  chatEntries: [],
  memories: [],
  reactions: [],
  drawnSheets: [],
};
// The session's head, which its part must carry for `sessionPartRefusal` to call the graph whole.
const SESSION_HEAD: PortableBuddySession["snapshots"][number] = {
  id: headId,
  parentId: null,
  mergeParentId: null,
  message: "start",
  kind: "start",
  author: "owner",
  sourcePluginId: null,
  sourceVersion: null,
  createdAt: RESTORED_AT,
  files: {},
};
const SESSION_PART: PortableBuddySession = {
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
  snapshots: [SESSION_HEAD],
  blobs: [],
  builds: [],
  logs: [],
  entries: [],
  limit: null,
  memoryCalls: [],
};
// The ids count from 0, so the test can name the rows the clip keeps.
const numberedDraft = (index: number): PortableBuddyAgent["drafts"][number] => ({
  id: ids.typeId(ID_PREFIX.buddyDraft),
  kind: BUDDY_PROPOSAL_KINDS[0],
  value: { index },
  createdAt: RESTORED_AT,
});
// The export reads drawings newest first, so index 0 is the newest and its stamp the latest.
const numberedDrawing = (index: number): PortableBuddyAgent["drawnSheets"][number] => ({
  assetId: ids.typeId(ID_PREFIX.asset),
  createdAt: RESTORED_AT - index,
});
const numberedBuild = (index: number): PortableBuddySession["builds"][number] => ({
  workloadId: ids.typeId(ID_PREFIX.workload),
  startSeq: 0,
  ordinal: index,
  preamble: "",
  outcome: BUDDY_BUILD_OUTCOMES[0],
  endedAt: RESTORED_AT,
  createdAt: RESTORED_AT,
});
const numberedEntry = (index: number): PortableBuddySession["entries"][number] => ({
  seq: index + 1,
  body: { kind: "user", text: "Hi." },
  createdAt: RESTORED_AT,
});
const numberedCall = (index: number): PortableBuddySession["memoryCalls"][number] => ({ throughSeq: index + 1, tokens: 1, costUsd: 0, createdAt: RESTORED_AT });
const numberedMemory = (index: number): PortableBuddyAgent["memories"][number] => ({
  id: ids.typeId(ID_PREFIX.buddyMemory),
  kind: BUDDY_MEMORY_KINDS[0],
  text: `m${String(index)}`,
  useCount: 0,
  lastUsedAt: RESTORED_AT,
  keptAt: null,
  createdAt: RESTORED_AT,
});
const numberedReaction = (index: number): PortableBuddyAgent["reactions"][number] => ({
  eventKey: `event-${String(index)}`,
  event: BUDDY_EVENTS[0],
  line: `l${String(index)}`,
  source: BUDDY_REACTION_SOURCES[0],
  at: RESTORED_AT,
});
const numberedLog = (index: number): PortableBuddySession["logs"][number] => ({
  id: ids.typeId(ID_PREFIX.buddyBuildLog),
  command: `cmd${String(index)}`,
  stdout: new Uint8Array(),
  stderr: new Uint8Array(),
  exitCode: 0,
  createdAt: RESTORED_AT,
});

test("the export's clip keeps the newest rows and drops a memory call whose entry it clipped", () => {
  const fitted = fitBuddyPart({
    ...SESSION_PART,
    builds: Array.from({ length: BUDDY_BACKUP_BUILDS_MAX + 1 }, (_row, index) => numberedBuild(index)),
    entries: Array.from({ length: BUDDY_BACKUP_ENTRIES_MAX + 1 }, (_row, index) => numberedEntry(index)),
    // The oldest call names the first entry, which the entry clip drops; the newer calls name entries it keeps.
    memoryCalls: [numberedCall(0), numberedCall(1), numberedCall(BUDDY_BACKUP_ENTRIES_MAX)],
  });
  expect(fitted.builds).toHaveLength(BUDDY_BACKUP_BUILDS_MAX);
  expect(fitted.entries).toHaveLength(BUDDY_BACKUP_ENTRIES_MAX);
  // The newest rows stay: the first one clipped away is the first one made.
  expect(fitted.builds[0]?.ordinal).toBe(1);
  expect(fitted.entries[0]?.seq).toBe(2);
  // A call whose entry the clip dropped goes with it, so the part it writes passes its own restore.
  expect(fitted.memoryCalls.map((call) => call.throughSeq)).toStrictEqual([2, BUDDY_BACKUP_ENTRIES_MAX + 1]);

  const agent = fitBuddyPart({
    ...AGENT_PART,
    drafts: Array.from({ length: BUDDY_BACKUP_DRAFTS_MAX + 1 }, (_row, index) => numberedDraft(index)),
    drawnSheets: Array.from({ length: BUDDY_BACKUP_DRAWN_SHEETS_MAX + 1 }, (_row, index) => numberedDrawing(index)),
  });
  expect(agent.drafts).toHaveLength(BUDDY_BACKUP_DRAFTS_MAX);
  // The drafts are oldest first: the one clipped away is the first made.
  expect(agent.drafts[0]?.value).toMatchObject({ index: 1 });
  // The drawings are newest first: the newest stays and the oldest clipped away is the one past the cap.
  expect(agent.drawnSheets).toHaveLength(BUDDY_BACKUP_DRAWN_SHEETS_MAX);
  expect(agent.drawnSheets[0]?.createdAt).toBe(RESTORED_AT);
  expect(agent.drawnSheets.at(-1)?.createdAt).toBe(RESTORED_AT - (BUDDY_BACKUP_DRAWN_SHEETS_MAX - 1));
});

// The rest of the export's clips: the chat area's record, the facts, the reaction lines, the logs and the memory calls
// all stop at their named caps, so a box that holds more than a file may carry still writes a part its restore accepts.
test("the export's clip caps the chat record, the facts, the reaction lines, the logs and the memory calls", () => {
  const agent = fitBuddyPart({
    ...AGENT_PART,
    chatEntries: Array.from({ length: BUDDY_BACKUP_ENTRIES_MAX + 1 }, (_row, index) => numberedEntry(index)),
    memories: Array.from({ length: BUDDY_BACKUP_MEMORIES_MAX + 1 }, (_row, index) => numberedMemory(index)),
    reactions: Array.from({ length: BUDDY_REACTION_HISTORY_MAX + 1 }, (_row, index) => numberedReaction(index)),
  });
  expect(agent.chatEntries).toHaveLength(BUDDY_BACKUP_ENTRIES_MAX);
  // The record is oldest first: the newest rows stay.
  expect(agent.chatEntries[0]?.seq).toBe(2);
  expect(agent.memories).toHaveLength(BUDDY_BACKUP_MEMORIES_MAX);
  expect(agent.memories[0]?.text).toBe("m0");
  expect(agent.reactions).toHaveLength(BUDDY_REACTION_HISTORY_MAX);
  // The lines are newest first: the newest stay.
  expect(agent.reactions[0]?.line).toBe("l0");

  const session = fitBuddyPart({
    ...SESSION_PART,
    logs: Array.from({ length: BUDDY_BACKUP_LOGS_MAX + 1 }, (_row, index) => numberedLog(index)),
    entries: Array.from({ length: BUDDY_BACKUP_MEMORY_CALLS_MAX + 1 }, (_row, index) => numberedEntry(index)),
    memoryCalls: Array.from({ length: BUDDY_BACKUP_MEMORY_CALLS_MAX + 1 }, (_row, index) => numberedCall(index)),
  });
  expect(session.logs).toHaveLength(BUDDY_BACKUP_LOGS_MAX);
  // The logs are oldest first: the newest rows stay.
  expect(session.logs[0]?.command).toBe("cmd1");
  expect(session.memoryCalls).toHaveLength(BUDDY_BACKUP_MEMORY_CALLS_MAX);
  expect(session.memoryCalls[0]?.throughSeq).toBe(2);
});
