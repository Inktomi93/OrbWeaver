// domain/persona/contract/errors — typed domain errors, extending the kit DomainNotFoundError primitive so
// the transport maps them to NOT_FOUND uniformly while callers/tests discriminate the specific entity.
// Named distinctly from domain/character's own CharacterNotFoundError — two domains can't share an error
// class, and a same-named class in each would let an instanceof check silently match the wrong domain.
import { DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { AssetId, CharacterId, PersonaId } from "@orb/kit/ids";

export class PersonaNotFoundError extends DomainNotFoundError {
  constructor(personaId: PersonaId) {
    super({ kind: "persona", id: personaId });
    this.name = this.constructor.name;
  }
}

export class PersonaCharacterNotFoundError extends DomainNotFoundError {
  constructor(characterId: CharacterId) {
    super({ kind: "character", id: characterId });
    this.name = this.constructor.name;
  }
}

/** Thrown by create/update when a supplied `avatarAssetId` is missing or not the caller's. */
export class AssetNotFoundError extends DomainNotFoundError {
  constructor(assetId: AssetId) {
    super({ kind: "asset", id: assetId });
    this.name = this.constructor.name;
  }
}

/** The one persona an account holds cannot be deleted. */
export const LAST_PERSONA_OP_CODE = "last_persona" as const;

/** `remove` refuses to delete the caller's last persona — deleting it would strand chat attribution at
 *  personaId: null. */
export class LastPersonaError extends DomainOperationError {
  constructor(personaId: PersonaId) {
    super(LAST_PERSONA_OP_CODE, `persona ${personaId}: cannot delete the last persona`);
    this.name = this.constructor.name;
  }
}
