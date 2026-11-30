// verbs: drawPet and setPet — the buddy's pet. "Make your own" is a sheet drawn to the own-sheet atlas contract on the
// user's own image connection. The picture runs as its caller (no room), so the caller funds and owns it, and the sheet
// is an asset the caller already owns: the hatch form's ownership check passes on it. A hatched buddy wears it at once;
// before the hatch the sheet waits for the hatch form to name it. `setPet` changes a hatched buddy's pet to a bundled
// creature or to a sheet the caller owns, by the same ownership rule the hatch and a backup restore hold: another user's
// asset reads as one that does not exist. A packed hatch run (verbs/hatch-run.ts) lists beside the one-shot drawings.

import type { BuddyDrawnPet, BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_DRAWN_PETS_MAX, BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import type { ImageryPurpose } from "@orb/contracts/imagery";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { DrawBuddyPetParams, ListBuddySessionsParams, SetBuddyPetParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { writePet } from "../persistence/companion.ts";
import { selectDrawnSheets } from "../persistence/hatch.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { petSheetPrompt } from "../substrate/prompt.ts";

// The tag every drawn sheet carries on its provenance, which is how `drawnPets` finds them again.
const BUDDY_PET_SHEET_PURPOSE = "buddy-pet-sheet" satisfies ImageryPurpose;

export function createPetVerbs(ctx: BuddyContext): Pick<BuddyService, "drawPet" | "setPet" | "drawnPets"> {
  return {
    drawPet: async ({ principal, description, signal }: DrawBuddyPetParams): Promise<BuddyPet> => {
      if (!ctx.getEffectiveConfig().buddyEnabled) {
        throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
      }
      const picture = await ctx.generatePicture({
        caller: principal,
        mode: "free",
        prompt: petSheetPrompt(description),
        purpose: BUDDY_PET_SHEET_PURPOSE,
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

    setPet: async ({ principal, pet }: SetBuddyPetParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      if (pet.pack === BUDDY_OWN_PET_PACK && !(await ctx.ownsImageAsset(principal.userId, pet.sheetAssetId))) {
        throw new DomainNotFoundError(notFoundIdRef("asset", pet.sheetAssetId));
      }
      await writePet(ctx.db, agentUserId, pet);
    },

    drawnPets: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyDrawnPet[]> => {
      if (!ctx.getEffectiveConfig().buddyEnabled) {
        throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
      }
      // Every sheet, newest first: one-shot drawings and packed hatch runs together. A drawing's number counts the ones drawn
      // before it, so it needs the whole history, not only the newest page.
      const [drawn, hatched] = await Promise.all([
        ctx.listGeneratedByPurpose({ ownerId: principal.userId, purpose: BUDDY_PET_SHEET_PURPOSE }),
        selectDrawnSheets(ctx.db, principal.userId),
      ]);
      const sheets = [...drawn, ...hatched].toSorted((a, b) => b.createdAt - a.createdAt);
      return sheets
        .slice(0, BUDDY_DRAWN_PETS_MAX)
        .map(({ assetId }, index) => ({ pack: BUDDY_OWN_PET_PACK, sheetAssetId: assetId, number: sheets.length - index }));
    },
  };
}
