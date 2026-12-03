// A buddy backup's session part is refused by name (D362): the pure refusal names the row a crafted or broken part
// repeats or misses — a snapshot id, a blob hash, a build's workload — so the restore's outcome tells the user which
// row the file cannot land. The graph, blob and file rules are pinned by `snapshot-graphs.suite.test.ts` and
// `backup.int.test.ts`; this file pins the refusal text those rules return.
// @subject packages/server/src/domain/buddy/substrate/portability.ts

import { createHash } from "node:crypto";
import { handleSchema } from "@orb/contracts/identity";
import type { BuddySnapshotId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { sessionPartRefusal } from "#server/domain/buddy/substrate/portability.ts";
import type { PortableBuddySession } from "#server/primitives/serde/buddy/index.ts";

const ids = createIdSource(createSeededIds().next);
const header = {
  ownerUserId: ids.userId(),
  agentUserId: ids.userId(),
  ownerIdentity: { provider: "local", handle: handleSchema.parse("wren") },
} as const;

function snapshot(overrides: Partial<PortableBuddySession["snapshots"][number]> = {}): PortableBuddySession["snapshots"][number] {
  return {
    id: ids.typeId(ID_PREFIX.buddySnapshot),
    parentId: null,
    mergeParentId: null,
    message: "start",
    kind: "start",
    author: "owner",
    sourcePluginId: null,
    sourceVersion: null,
    createdAt: FROZEN_AT_MS,
    files: {},
    ...overrides,
  };
}

function branchOf(headSnapshotId: BuddySnapshotId, installedSnapshotId: BuddySnapshotId | null = null): PortableBuddySession["branch"] {
  return {
    id: ids.typeId(ID_PREFIX.buddyBranch),
    name: "kept",
    headSnapshotId,
    installedSnapshotId,
    createdAt: FROZEN_AT_MS,
    updatedAt: FROZEN_AT_MS,
  };
}

function sessionOf(branch: PortableBuddySession["branch"], snapshots: PortableBuddySession["snapshots"]): PortableBuddySession {
  return {
    part: "session",
    ...header,
    companion: null,
    branch,
    snapshots,
    blobs: [],
    builds: [],
    logs: [],
    entries: [],
    limit: null,
    memoryCalls: [],
  };
}

test("a part that repeats a snapshot id is refused by the id", () => {
  const head = snapshot();
  expect(sessionPartRefusal(sessionOf(branchOf(head.id), [head, head]))).toBe(`snapshot ${head.id} appears twice`);
});

test("a part whose installed pointer names a snapshot it does not hold is refused by the id", () => {
  const head = snapshot();
  const missing = ids.typeId(ID_PREFIX.buddySnapshot);
  expect(sessionPartRefusal(sessionOf(branchOf(head.id, missing), [head]))).toBe(
    `the session's installed snapshot ${missing} is not among the snapshots the file holds`,
  );
});

test("a part that repeats a blob hash is refused by the hash", () => {
  const head = snapshot();
  const bytes = new Uint8Array();
  const blob = { hash: createHash("sha256").update(bytes).digest("hex"), createdAt: FROZEN_AT_MS, bytes };
  expect(sessionPartRefusal({ ...sessionOf(branchOf(head.id), [head]), blobs: [blob, blob] })).toBe(`blob ${blob.hash} appears twice`);
});

test("a part whose snapshot names a blob it does not hold is refused by the snapshot and the path", () => {
  const head = snapshot({ files: { "notes.txt": "b".repeat(64) } });
  expect(sessionPartRefusal(sessionOf(branchOf(head.id), [head]))).toBe(`snapshot ${head.id} names a blob the file does not hold for "notes.txt"`);
});

test("a part that repeats a build's workload is refused by the workload id", () => {
  const head = snapshot();
  const workloadId = ids.typeId(ID_PREFIX.workload);
  const build = (ordinal: number): PortableBuddySession["builds"][number] => ({
    workloadId,
    startSeq: 0,
    ordinal,
    preamble: "",
    outcome: null,
    endedAt: null,
    createdAt: FROZEN_AT_MS,
  });
  expect(sessionPartRefusal({ ...sessionOf(branchOf(head.id), [head]), builds: [build(0), build(1)] })).toBe(`${workloadId} appears twice`);
});
