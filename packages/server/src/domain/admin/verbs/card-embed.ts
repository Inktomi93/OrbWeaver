import { ownFunderOf } from "@orb/contracts/identity";
import { embedDtypeOf } from "@orb/contracts/inference";
import { embedSpaceOf } from "@orb/kit/ids";
import type { AdminCardEmbedDeps } from "../contract/ops.ts";
import type { AdminContext } from "../contract/service.ts";

/** Resolve the owned card and its caller-funded space afresh for every inline admin embed. */
export function createAdminCardEmbed(deps: AdminCardEmbedDeps): AdminContext["embed"] {
  return {
    embedCharacterCard: async (principal, characterId, signal): Promise<boolean> => {
      const card = await deps.getCard({ principal, characterId });
      if (card === null) {
        return false;
      }
      const text = await deps.loadCardText(characterId);
      if (text === null || text.length === 0) {
        return false;
      }
      const funder = ownFunderOf(principal);
      const space = await (await deps.roleClientsFor(funder)).resolved("embed", signal);
      if (space === null) {
        return false;
      }
      await deps.store({
        lens: "card-text",
        ownerId: funder,
        characterId,
        content: text,
        model: embedSpaceOf(space.model, embedDtypeOf(space.capability)),
        signal,
      });
      return true;
    },
  };
}
