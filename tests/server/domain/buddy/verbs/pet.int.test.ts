// @subject packages/server/src/domain/buddy/verbs/pet.ts
// @subject packages/server/src/domain/buddy/substrate/pet-sheet.ts
// The pet door through the composed root and the tRPC door. A made-your-own sheet is worn only when it is the caller's
// own image and the size of the pose grid, through the hatch form and through `setPet`: another user's asset reads as one
// that does not exist, and a picture of another size is refused by name. A hatched familiar also changes to a bundled
// creature, and an unhatched account has no familiar to dress.

import type { BuddyOwnPet, BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_GRID, BUDDY_PET_DEFAULT, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import type { AssetId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeSizedImageBytes, seedAsset } from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";

const GRID_WIDTH = BUDDY_OWN_SHEET_GRID.columns * BUDDY_OWN_SHEET_GRID.cellWidth;
const GRID_HEIGHT = BUDDY_OWN_SHEET_GRID.rows * BUDDY_OWN_SHEET_GRID.cellHeight;
const SMALL = 8;

async function member(root: ServerTestHarness): Promise<{
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly image: (width: number, height: number) => Promise<BuddyOwnPet>;
}> {
  const account = await root.actor();
  const principal = await root.principalFor(account.id);
  return {
    caller: await root.internalCallerFor(account.id),
    // A picture the member owns, stored the way a packed hatch run stores its sheet.
    image: async (width, height): Promise<BuddyOwnPet> => {
      const { stored } = await seedAsset(root, {
        automationDepth: 0,
        principal,
        bytes: makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), width, height),
        kind: "generated",
        mime: "image/png",
      });
      const sheetAssetId: AssetId = stored.assetId;
      return { pack: BUDDY_OWN_PET_PACK, sheetAssetId };
    },
  };
}

test("a sheet is worn only when it is the caller's own and the pose grid's size, through the hatch form and the pet door", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const { caller, image } = await member(root);
  const { image: otherImage } = await member(root);
  const early = await member(root);
  const mine = await image(GRID_WIDTH, GRID_HEIGHT);
  const theirs = await otherImage(GRID_WIDTH, GRID_HEIGHT);
  const small = await image(SMALL, SMALL);
  const tall = await image(GRID_WIDTH, GRID_HEIGHT + 1);
  const creature = Object.keys(BUDDY_PET_PACKS["cozy-pixel-animals"].creatures).find((id) => id !== BUDDY_PET_DEFAULT.creature);
  if (creature === undefined) {
    throw new Error("the pack holds no creature but the default");
  }
  const bundled: BuddyPet = { pack: "cozy-pixel-animals", creature };
  const grid = `${String(GRID_WIDTH)}x${String(GRID_HEIGHT)}`;
  const tooSmall = {
    cause: {
      code: BUDDY_OP_CODES.petSheetMismatch,
      message: expect.stringContaining(`sheet is ${String(SMALL)}x${String(SMALL)}, not the pose grid's ${grid}`),
    },
  };
  const tooTall = {
    cause: {
      code: BUDDY_OP_CODES.petSheetMismatch,
      message: expect.stringContaining(`sheet is ${String(GRID_WIDTH)}x${String(GRID_HEIGHT + 1)}, not the pose grid's ${grid}`),
    },
  };

  // Not hatched: there is no familiar to dress.
  await expect(early.caller.buddy.setPet({ pet: bundled })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });

  // The hatch form refuses another user's sheet and a picture of another size, and hatches nothing.
  await expect(caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: theirs })).toThrowTRPCError("NOT_FOUND");
  await expect(caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: small })).rejects.toMatchObject(tooSmall);
  await expect(caller.buddy.status()).resolves.toMatchObject({ hatched: false });

  // Positive control: the caller's own sheet of the grid's size hatches and is worn.
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: mine });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: mine });

  // The pet door changes it to a bundled creature and back, and refuses the same two sheets with the pet unchanged.
  await caller.buddy.setPet({ pet: bundled });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: bundled });
  await caller.buddy.setPet({ pet: mine });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: mine });
  await expect(caller.buddy.setPet({ pet: theirs })).toThrowTRPCError("NOT_FOUND");
  await expect(caller.buddy.setPet({ pet: small })).rejects.toMatchObject(tooSmall);
  await expect(caller.buddy.setPet({ pet: tall })).rejects.toMatchObject(tooTall);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: mine });
});
