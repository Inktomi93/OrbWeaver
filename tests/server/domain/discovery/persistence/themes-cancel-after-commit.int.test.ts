// A themes recompute cancelled after its replace has committed still stamps every assignment: the story-time stamp is the
// second half of the replace, and a theme left with a null message mid-point is skipped by every timeline read. The case
// reads assignment rows, so it lives in the persistence tier.
// @subject packages/server/src/domain/discovery/themes/generate.ts
// @subject packages/server/src/domain/discovery/themes/backfill.ts

import { chatDigests, chatSegments, digestThemeAssignments } from "@orb/db";
import { ID_PREFIX } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { eq } from "drizzle-orm";
import { vi } from "vitest";
import { executeAdmitted } from "../../workloads/funding.fixtures.ts";
import { memoryWorld } from "./memory-world.fixtures.ts";

// Past two stamp batches of `STAMP_WRITE_CHUNK` (`packages/server/src/domain/discovery/themes/backfill.ts`, no door for a test), so a
// stamp pass that obeys the cancel stops with rows still unstamped; the batch-count control below fails if the chunk outgrows it.
const WIDENED = 1100;

test("a themes recompute cancelled once its replace has committed stamps every assignment", { tags: ["slow"] }, async () => {
  const { root } = await memoryWorld();
  await using _root = root;
  const owner = await root.principalFor(root.ownerId);
  const [template] = await root.db.select().from(chatSegments).limit(1);
  const [digest] = await root.db.select().from(chatDigests).where(eq(chatDigests.tier, 0)).limit(1);
  if (template === undefined || digest === undefined) {
    throw new Error("the recall corpus produced no segment and digest to widen");
  }
  const widened = Array.from({ length: WIDENED }, (_, index) => ({
    ...template,
    id: root.idSource.typeId(ID_PREFIX.chatSegment),
    blockIdx: 100_000 + index,
    chunkIdx: 0,
  }));
  await root.db.insert(chatSegments).values(widened);
  await root.db.insert(chatDigests).values(
    widened.map((segment) => ({
      ...digest,
      id: root.idSource.typeId(ID_PREFIX.chatDigest),
      chatId: template.chatId,
      blockIdx: segment.blockIdx,
    })),
  );

  // The run's first batch is the replace, so the cancel lands between the commit and the first stamp.
  const controller = new AbortController();
  const settled = root.db.batch.bind(root.db);
  using batch = vi.spyOn(root.db, "batch").mockImplementationOnce(async (statements) => {
    const written = await settled(statements);
    controller.abort();
    return written;
  });
  const ref = await root.services.workloads.start({
    caller: owner,
    mode: "singular",
    ownerId: owner.userId,
    input: { kind: "compute-themes", params: { k: 1 } },
  });
  await executeAdmitted(root, ref.id, controller.signal);

  expect(controller.signal.aborted).toBe(true);
  const assignments = await root.db.select({ at: digestThemeAssignments.msgMidAt }).from(digestThemeAssignments);
  expect(assignments.length).toBeGreaterThan(WIDENED);
  expect(nonEmpty(assignments).filter((row) => row.at === null)).toHaveLength(0);
  // Control: the stamp pass ran past its first batch, so the cancel had a second batch to stop.
  expect(batch.mock.calls.length).toBeGreaterThan(2);
});
