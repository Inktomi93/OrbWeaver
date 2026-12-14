import type { CanonRetirement } from "@orb/contracts/character";
import type { PromptConfig } from "@orb/contracts/preset";
import type { UserBusEvent } from "@orb/contracts/user-bus";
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

/** The INJECTED emit op every mutating domain verb closes over (the house cross-feature-op pattern — the verb
 *  declares this TYPE in its `contract/`, the entry root wires the runtime to transport's `publishUserEvent`).
 *  Fire-and-forget (`void`) — LIVE-ONLY, so a dead live path costs at most a stale read the next reconnect
 *  heals; called by the verb AFTER its durable write commits, with the acting principal's `userId`. */
export type EmitUserEvent = (userId: UserId, event: UserBusEvent) => void;
