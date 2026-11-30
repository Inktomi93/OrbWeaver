// verbs: drawPet — "make your own" pet: a sheet to the own-sheet atlas contract, drawn on the user's own image
// connection. The picture runs as its caller (no room), so the caller funds and owns it, and the sheet is an asset the
// caller already owns: the hatch form's ownership check passes on it. A hatched buddy wears it at once; before the
// hatch the sheet waits for the hatch form to name it.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import { DomainOperationError } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { DrawBuddyPetParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { writePet } from "../persistence/companion.ts";
import { petSheetPrompt } from "../substrate/prompt.ts";

export function createPetVerbs(ctx: BuddyContext): Pick<BuddyService, "drawPet"> {
  return {
    drawPet: async ({ principal, description, signal }: DrawBuddyPetParams): Promise<BuddyPet> => {
      if (!ctx.getEffectiveConfig().buddyEnabled) {
        throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
      }
      const picture = await ctx.generatePicture({
        caller: principal,
        mode: "free",
        prompt: petSheetPrompt(description),
        n: 1,
        size: "portrait",
        automationDepth: 0,
        signal,
      });
      const sheet = picture.images[0];
      if (sheet === undefined) {
        // Imagery throws on a reply with no decodable image, so an empty answer is a broken generation tail.
        throw new Error("imagery answered no picture");
      }
      const pet: BuddyPet = { pack: BUDDY_OWN_PET_PACK, sheetAssetId: sheet.assetId };
      const agentUserId = await ctx.findAgentPrincipal(principal.userId);
      if (agentUserId !== null) {
        await writePet(ctx.db, agentUserId, pet);
      }
      return pet;
    },
  };
}
