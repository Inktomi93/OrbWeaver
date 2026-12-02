// @subject packages/server/src/domain/buddy/verbs/pet.ts
// @subject packages/server/src/domain/buddy/persistence/hatch.ts
// The drawings list reads `buddy_drawn_sheets`, the table a packed hatch run writes (persistence tier: the rows are planted
// directly, since filling the cap through hatch runs would spend a full run per sheet). The list is the caller's own, newest
// first, capped at the newest drawings; each drawing keeps the place it was drawn in, so none renumbers when the oldest
// drops off or an earlier drawing is deleted; and a switched-off instance lists nothing.

import { BUDDY_DRAWN_PETS_MAX, BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import { assets, buddyDrawnSheets } from "@orb/db";
import type { AssetId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes, seedAsset } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { insertDrawnSheet } from "#server/domain/buddy/persistence/hatch.ts";

const DRAW_GAP_MS = 1000;

async function ownedPicture(root: ServerTestHarness, userId: Awaited<ReturnType<ServerTestHarness["actor"]>>["id"]): Promise<AssetId> {
  const { stored } = await seedAsset(root, {
    automationDepth: 0,
    principal: await root.principalFor(userId),
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
    kind: "generated",
    mime: "image/png",
  });
  return stored.assetId;
}

test("the drawings list is the caller's own, newest first and capped, and a drawing keeps its number when older ones fall off", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  const stranger = await root.actor();
  const drawings = BUDDY_DRAWN_PETS_MAX + 1;
  const sheets: AssetId[] = [];
  for (let drawn = 0; drawn < drawings; drawn += 1) {
    const sheetAssetId = await ownedPicture(root, account.id);
    sheets.push(sheetAssetId);
    await root.db.insert(buddyDrawnSheets).values({ ownerUserId: account.id, sheetAssetId, number: drawn + 1, createdAt: root.clock.now() });
    root.clock.advance(DRAW_GAP_MS);
  }
  const foreign = await ownedPicture(root, stranger.id);
  await root.db.insert(buddyDrawnSheets).values({ ownerUserId: stranger.id, sheetAssetId: foreign, number: 1, createdAt: root.clock.now() });

  // The newest drawings only, each with the place it was drawn in, so none renumbers when the oldest drops off.
  const listed = await caller.buddy.drawnPets();
  expect(listed.map(({ number }) => number)).toStrictEqual(Array.from({ length: BUDDY_DRAWN_PETS_MAX }, (_, index) => drawings - index));
  expect(listed.map(({ sheetAssetId }) => sheetAssetId)).toStrictEqual(sheets.slice(1).reverse());
  // Another user's drawing never lists for the caller, and lists for its own user.
  expect(listed.map(({ sheetAssetId }) => sheetAssetId)).not.toContain(foreign);
  await expect((await root.internalCallerFor(stranger.id)).buddy.drawnPets()).resolves.toStrictEqual([
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: foreign, number: 1 },
  ]);
});

test("deleting an earlier drawing's image leaves every later drawing's number where it was", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  const drawn: AssetId[] = [];
  for (let made = 0; made < 3; made += 1) {
    const sheetAssetId = await ownedPicture(root, account.id);
    drawn.push(sheetAssetId);
    await root.db.insert(buddyDrawnSheets).values({ ownerUserId: account.id, sheetAssetId, number: made + 1, createdAt: root.clock.now() });
    root.clock.advance(DRAW_GAP_MS);
  }
  // Positive control: the drawings are numbered in the order they were made.
  expect((await caller.buddy.drawnPets()).map(({ number }) => number)).toStrictEqual([3, 2, 1]);

  // The user deletes the first drawing's image, so its provenance row cascades away. The others keep their places; a
  // number derived from the row count would renumber the survivor to 1.
  await root.db.delete(assets).where(eq(assets.id, present(drawn[0])));
  expect(await caller.buddy.drawnPets()).toStrictEqual([
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: present(drawn[2]), number: 3 },
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: present(drawn[1]), number: 2 },
  ]);
});

test("a new drawing takes the number after the highest, so a deleted drawing's place stays a gap", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  const first = await ownedPicture(root, account.id);
  const second = await ownedPicture(root, account.id);
  await insertDrawnSheet(root.db, account.id, first, root.clock.now());
  root.clock.advance(DRAW_GAP_MS);
  await insertDrawnSheet(root.db, account.id, second, root.clock.now());
  expect((await caller.buddy.drawnPets()).map(({ number }) => number)).toStrictEqual([2, 1]);

  // The user deletes the oldest drawing's image, so its row cascades away and leaves a hole at 1. The next drawing takes
  // the number after the highest (3), never the hole: a count-based allocator would hand it 2 and collide with the one
  // already there.
  await root.db.delete(assets).where(eq(assets.id, first));
  root.clock.advance(DRAW_GAP_MS);
  const third = await ownedPicture(root, account.id);
  await insertDrawnSheet(root.db, account.id, third, root.clock.now());
  expect(await caller.buddy.drawnPets()).toStrictEqual([
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: third, number: 3 },
    { pack: BUDDY_OWN_PET_PACK, sheetAssetId: second, number: 2 },
  ]);
});

test("a switched-off instance lists no drawings", { tags: ["slow"], timeout: 120_000 }, async () => {
  await using root = await createServerHarness({ startJobs: false });
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(caller.buddy.drawnPets()).toThrowTRPCError("BAD_REQUEST");
  // Positive control: the same caller lists once the instance switch is on.
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([]);
});
