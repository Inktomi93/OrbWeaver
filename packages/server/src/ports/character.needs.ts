import type { CanonRetirement } from "@orb/contracts/character";
import type { PromptConfig } from "@orb/contracts/preset";
import type { CharacterId, PresetId, UserId } from "@orb/kit/ids";

/** A character delete's scope: the character, with every started room it was its owner's last seat in. */
export interface CharacterCanonRetirementScope {
  readonly kind: "character";
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
}

/** Read the canon a character delete takes out of its owner's stats scope and plan its retirement. The caller has
 *  already authorized the delete; a refused plan is prepared again against the canon that moved. */
export type PrepareCharacterCanonRetirement<Batch, Db> = (db: Db, scope: CharacterCanonRetirementScope) => Promise<CanonRetirement<Batch, Db>>;

/** A user's preset prompt config by id, or `null` when the preset is absent. */
export type ReadOptionalPresetConfig = (userId: UserId, id: PresetId) => Promise<PromptConfig | null>;
