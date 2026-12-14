// verbs: setPet and drawnPets — the buddy's pet. `setPet` changes a hatched buddy's pet to a bundled creature or to a sheet
// the caller owns, by the same rule the hatch and a backup restore hold: another user's asset reads as one that does not
// exist, and a sheet that is not the pose grid's size is refused. `drawnPets` lists the sheets the caller's packed hatch
// runs made (verbs/hatch-run.ts), newest first.

import type { BuddyDrawnPet } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import { DomainOperationError } from "@orb/kit/errors";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "../contract/errors.ts";
import type { ListBuddySessionsParams, SetBuddyPetParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { writePet } from "../persistence/companion.ts";
import { selectDrawnSheets } from "../persistence/hatch.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { BUDDY_DRAWN_PETS_MAX } from "../substrate/index.ts";
import { requirePetSheet } from "../substrate/pet-sheet.ts";

export function createPetVerbs(ctx: BuddyContext): Pick<BuddyService, "setPet" | "drawnPets"> {
  return {
    setPet: async ({ principal, pet }: SetBuddyPetParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      await requirePetSheet(ctx, principal, pet);
      await writePet(ctx.db, agentUserId, pet);
    },

    drawnPets: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyDrawnPet[]> => {
      if (!ctx.getEffectiveConfig().buddyEnabled) {
        throw new DomainOperationError(BUDDY_OP_CODES.disabled, BUDDY_MESSAGES.instanceOff);
      }
      // Every sheet, newest first. A drawing's number is the place it was drawn in, stored when it was listed, so
      // deleting an earlier drawing leaves every later drawing's number alone.
      const sheets = await selectDrawnSheets(ctx.db, principal.userId);
      return sheets.slice(0, BUDDY_DRAWN_PETS_MAX).map(({ assetId, number }) => ({ pack: BUDDY_OWN_PET_PACK, sheetAssetId: assetId, number }));
    },
  };
}
