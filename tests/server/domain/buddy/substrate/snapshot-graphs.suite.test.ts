// The pure half of a backup and a fork (D362, D365): a snapshot closure is parents-first, holds each node once, and
// closing it again changes nothing; a fork's history is the head's whole closure, and its base is the newest import
// no other reachable import follows. A crafted part whose snapshots name each other is refused by the restore, and a
// closure over any parent links at all still terminates — a cycle ends at the visited set instead of hanging.
//
// Red: `graphRefusal` accepting a parent the file does not hold before it (the cycle is no longer refused), and
// `snapshotClosure` removing the visited mark before its parents (the arbitrary-graph case recurses without end).
// @subject packages/server/src/domain/buddy/substrate/portability.ts
// @subject packages/server/src/domain/buddy/substrate/fork.ts

import type { BuddySnapshotId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { arbitrarySnapshotGraphs, cyclicSessionParts, forkHistories, snapshotDags } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { forkHistory } from "#server/domain/buddy/substrate/fork.ts";
import { sessionPartRefusal, snapshotClosure } from "#server/domain/buddy/substrate/portability.ts";

test("a snapshot closure is parents-first, holds each node once, and closing it again changes nothing", () => {
  fc.assert(
    fc.property(snapshotDags, ({ graph, roots }) => {
      const closure = snapshotClosure(graph, roots);

      const seen = new Set<BuddySnapshotId>();
      const unvisitedParents: BuddySnapshotId[] = [];
      for (const node of closure) {
        for (const parent of [node.parentId, node.mergeParentId]) {
          if (parent !== null && !seen.has(parent)) {
            unvisitedParents.push(parent);
          }
        }
        seen.add(node.id);
      }
      expect(unvisitedParents).toEqual([]);
      expect(new Set(closure.map((node) => node.id)).size).toBe(closure.length);

      // The closure is already the restore's insert order, so walking it as roots reproduces it exactly.
      expect(
        snapshotClosure(
          graph,
          closure.map((node) => node.id),
        ),
      ).toEqual(closure);
    }),
  );
});

test("a fork history is its head's whole closure, and its base is the newest reachable import nothing follows", () => {
  fc.assert(
    fc.property(forkHistories, ({ graph, headId }) => {
      const history = forkHistory(graph, headId);
      expect(history).toBeDefined();
      if (history === undefined) {
        return;
      }

      expect(new Set(history.reachable)).toEqual(new Set(snapshotClosure(graph, [headId]).map((node) => node.id)));
      expect(history.base.sourceVersion).not.toBeNull();
      expect(history.reachable).toContain(history.base.id);

      const reachableImports = graph.filter((node) => node.sourceVersion !== null && history.reachable.includes(node.id));
      const followed = new Set(reachableImports.map((node) => node.parentId));
      expect(reachableImports.filter((node) => !followed.has(node.id)).map((node) => node.id)).toEqual([history.base.id]);
    }),
  );
});

test("a crafted cycle is refused by the restore and still terminates in a closure", () => {
  fc.assert(
    fc.property(cyclicSessionParts, (part) => {
      expect(sessionPartRefusal(part)).toContain("parent");
      const closure = snapshotClosure(part.snapshots, [part.branch.headSnapshotId]);
      expect(closure).toHaveLength(part.snapshots.length);
      expect(closure.map((node) => node.id).toSorted()).toEqual(part.snapshots.map((node) => node.id).toSorted());
    }),
  );
});

test("a closure over arbitrary parent links terminates with one row per id", () => {
  fc.assert(
    fc.property(arbitrarySnapshotGraphs, ({ graph, headId }) => {
      const closure = snapshotClosure(graph, [headId]);
      expect(new Set(closure.map((node) => node.id)).size).toBe(closure.length);
    }),
  );
});
