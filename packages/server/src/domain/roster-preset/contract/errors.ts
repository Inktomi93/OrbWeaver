// domain/roster-preset/contract/errors — typed domain errors over the kit primitives (the persona
// precedent: distinctly-named classes so an instanceof can never match a sibling domain's). The
// not-owned and not-found answers COLLAPSE by construction (owner-scoped reads), so none of these is a
// foreign-existence oracle.

import { DomainConflictError, DomainNotFoundError } from "@orb/kit/errors";
import type { CharacterId, PersonaId, RosterPresetId } from "@orb/kit/ids";

export class RosterPresetNotFoundError extends DomainNotFoundError {
  constructor(presetId: RosterPresetId) {
    super({ kind: "roster_preset", id: presetId });
    this.name = this.constructor.name;
  }
}

/** Thrown by create/update when a member `characterId` is missing or not the caller's (the FK proves
 *  existence, never ownership — a party must never reference another user's character). */
export class RosterPresetCharacterNotFoundError extends DomainNotFoundError {
  constructor(characterId: CharacterId) {
    super({ kind: "character", id: characterId });
    this.name = this.constructor.name;
  }
}

/** Thrown by create/update when the anchor `personaId` is missing or not the caller's. */
export class RosterPresetPersonaNotFoundError extends DomainNotFoundError {
  constructor(personaId: PersonaId) {
    super({ kind: "persona", id: personaId });
    this.name = this.constructor.name;
  }
}

/** A party is PICKED BY NAME in the new-chat flow, so `(owner, name)` is unique — a duplicate is this
 *  typed conflict (rename-on-conflict is cheap), never a raw SQLITE_CONSTRAINT surfacing as a 500. */
export class RosterPresetNameConflictError extends DomainConflictError {
  constructor(presetName: string) {
    super(`a saved party named "${presetName}" already exists`);
    this.name = this.constructor.name;
  }
}
