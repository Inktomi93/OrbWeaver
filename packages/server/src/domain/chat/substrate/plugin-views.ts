// Names the chat rows a plugin reads through the character rows chat's owner reads return. The rows arrive already
// floored, stripped and scoped to one room (`persistence/plugin-reads.ts`); this only joins the names on.

import type { PluginCharacterView, PluginMessageView } from "@orb/contracts/plugin";
import type { CharacterId } from "@orb/kit/ids";
import type { ChatOwnerReads } from "../contract/owner-reads.ts";
import type { PluginMessageRow } from "../contract/views.ts";

type CharacterReads = Pick<ChatOwnerReads, "characters">;

/** Each row with its author's display name: the character's name, else the row's role. */
export async function namePluginMessages(reads: CharacterReads, rows: readonly PluginMessageRow[]): Promise<readonly PluginMessageView[]> {
  const authors = await reads.characters(rows.flatMap((row) => (row.characterId === null ? [] : [row.characterId])));
  return rows.map((row) => ({ ...row, authorDisplayName: (row.characterId === null ? undefined : authors.get(row.characterId)?.name) ?? row.role }));
}

/** The roster view of each seated character, in seat order. `avatarAssetId` crosses as inert text a guest may hand to
 *  an `image` node or `assets.read`. */
export async function pluginCharacterViews(reads: CharacterReads, ids: readonly CharacterId[]): Promise<readonly PluginCharacterView[]> {
  const cards = await reads.characters(ids);
  // A seat whose card is gone drops out, as the old inner join dropped it.
  return ids.flatMap((id) => {
    const card = cards.get(id);
    return card === undefined ? [] : [{ id, name: card.name, avatarAssetId: card.avatarAssetId }];
  });
}
