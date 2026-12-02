// @subject packages/server/src/domain/buddy/persistence/hatch.ts
// @subject packages/server/src/domain/buddy/verbs/hatch-run.ts
// The place a packed sheet takes in `buddy_drawn_sheets`: the insert allocates one past the owner's highest number, so
// a drawing whose image is deleted leaves its place taken and the next pack lands after it. Persistence tier: the
// deletion is the rows step, and a count-based allocator would hand the next pack a number already in the table.

import { spawn } from "node:child_process";
import { assets } from "@orb/db";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { DRAWN_ROWS, drawer, drawWholeRun, switchOn } from "../hatch-run-harness.ts";
import { rowPoses } from "../hatch-sprites.ts";
import type { RowReply } from "../hatch-wire.ts";
import { hatchWire, LOCK } from "../hatch-wire.ts";

const SLOW = { tags: ["slow" as const], timeout: 600_000 };

test("a deleted drawing leaves its number behind, so the next packed sheet takes the place after the owner's highest", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", [
    ...DRAWN_ROWS.map((row): RowReply => ({ row })),
    // Registration gives every row one ground line and one body position, so a nudged pose packs to the same atlas.
    // A raised arm changes the row's reach and its scale, so each redraw packs a sheet of its own.
    { row: "idle", poses: rowPoses("idle").map((pose, index) => (index === 0 ? { ...pose, arm: true } : pose)) },
    { row: "idle", poses: rowPoses("idle").map((pose) => ({ ...pose, arm: true })) },
  ]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller } = await drawer(root);
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  await drawWholeRun(caller);

  const first = await caller.buddy.packHatch();
  if (!first.packed) {
    throw new Error(`the first pack failed: ${JSON.stringify(first.problems)}`);
  }
  await caller.buddy.drawHatchRow({ row: "idle" });
  const second = await caller.buddy.packHatch();
  if (!second.packed) {
    throw new Error(`the second pack failed: ${JSON.stringify(second.problems)}`);
  }
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([
    { ...second.pet, number: 2 },
    { ...first.pet, number: 1 },
  ]);

  // Removing the first drawing's image removes its row with it, and the place it held stays taken.
  await root.db.delete(assets).where(eq(assets.id, first.pet.sheetAssetId));
  await caller.buddy.drawHatchRow({ row: "idle" });
  const third = await caller.buddy.packHatch();
  if (!third.packed) {
    throw new Error(`the third pack failed: ${JSON.stringify(third.problems)}`);
  }
  // Counting the rows left would hand this drawing number 2 again; the place is one past the owner's highest.
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([
    { ...third.pet, number: 3 },
    { ...second.pet, number: 2 },
  ]);
});
