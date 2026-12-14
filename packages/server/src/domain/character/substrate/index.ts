import type { CharacterProvenance, CharacterTagGroupCensus, GeneratedGreeting, ListCharacterTagGroupsResult } from "@orb/contracts/character";
import { CHARACTER_AVATAR_NAMES_MAX_IDS } from "@orb/contracts/character";
import { tagFolderTypeSchema } from "@orb/contracts/tag";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/**
 * The `creator` every SHIPPED example card carries — the tell that a row in the library is app-authored
 * rather than the owner's own work or an import.
 *
 * It lives here because both ends need it and neither may import the other: the default-card pack stamps it
 * (`domain/character/seeder/cards.ts`, `AUTHORED_CARD_DEFAULTS.creator`) and the client's provenance readout
 * reads it (`character-overview-card.tsx`). The Origin readout derives from the server's projection, so a
 * fresh library's shipped cards are not reported as the owner's own work.
 *
 * It is a card-content field, so it is a HEURISTIC by construction: an imported card whose author wrote
 * `orbweaver` in its creator field reads as shipped too. That is the honest limit of a claim derived from
 * card content, and it is strictly better than a claim derived from nothing.
 */
export const AUTHORED_CARD_CREATOR = "orbweaver";

/**
 * THE ONE DERIVATION of {@link CharacterProvenance}, from columns the `characters` row already carries — no
 * provenance column, and no second derivation at either end.
 *
 * It lives in contracts for the same reason {@link AUTHORED_CARD_CREATOR} does: the server read seam calls
 * it (`domain/character/persistence/queries.ts` — `summaryOf` and `detailOf`) and the client only DISPATCHES
 * on the result, and neither package may import the other. An Origin readout that derives this
 * itself from two raw columns cannot answer on the list row, which carries neither.
 *
 * ORDER IS LOAD-BEARING: `imported` wins outright. A card imported FROM another Orbweaver install carries
 * both signals, and what it IS to this library is an import. The shipped arm inherits
 * {@link AUTHORED_CARD_CREATOR}'s honest limit — it reads card CONTENT, so a foreign card whose author typed
 * `orbweaver` reads as shipped.
 */
export function characterProvenanceOf(row: { readonly importedFrom: string | null; readonly creator: string | null }): CharacterProvenance {
  if (row.importedFrom !== null) {
    return "imported";
  }
  return row.creator === AUTHORED_CARD_CREATOR ? "shipped" : "authored";
}

// The library-list page bounds — ONE home, because the transport enforces the ceiling and the verb applies
// the default, and a second spelling of either lets the two disagree.
//
// THE CEILING IS LOUD, NOT SILENT. The router REFUSES an over-ceiling ask (a wire-level BAD_REQUEST naming
// the bound), so an ask that cannot be served fails where it is written instead of being answered with a
// silently smaller page. 500 is the ceiling the id→name/portrait LOOKUP MAP callers need. A lookup map is
// still the wrong shape to decorate a row with: the read that carries the datum is where it belongs
// (`ChatSummary.participantPortraits`, resolved by the roster read the list projection already runs).
export const CHARACTER_LIST_DEFAULT_LIMIT = 50;

const characterTagGroupCensusSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.tag),
  name: z.string(),
  folderType: tagFolderTypeSchema,
  characters: z.number(),
}) satisfies z.ZodType<CharacterTagGroupCensus>;

export const listCharacterTagGroupsResultSchema = z.strictObject({
  groups: z.array(characterTagGroupCensusSchema).readonly(),
  uncategorized: z.number(),
}) satisfies z.ZodType<ListCharacterTagGroupsResult>;
export const generatedGreetingSchema = z.strictObject({ text: z.string(), costUsd: z.number().nullable() }) satisfies z.ZodType<GeneratedGreeting>;

/** Name the owner's characters by the avatar asset ids a caller holds (a failed image run names the pictures
 *  it could not read); an id no owned character wears as its avatar is absent from the answer. */
export const characterAvatarNamesInputSchema = z.strictObject({
  assetIds: z.array(typeIdSchema(ID_PREFIX.asset)).max(CHARACTER_AVATAR_NAMES_MAX_IDS).readonly(),
});
