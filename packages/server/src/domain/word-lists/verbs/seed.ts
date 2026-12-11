// verb: the seed step of one shipped Word list. The list starts unattached to any preset.
//
// - A list the user already holds under the shipped name is theirs: the seed settles and never overwrites it.
// - An install that ships no source for the list leaves the item unrecorded, so a repaired install seeds it.

import { WordListNameConflictError } from "../contract/errors.ts";
import type { WordListSeedStep, WordListSeedStepDeps } from "../contract/seed.ts";

export function createWordListSeedStep(deps: WordListSeedStepDeps): WordListSeedStep {
  return async (principal) => {
    const list = await deps.read();
    if (list === null) {
      return false;
    }
    try {
      await deps.create({ principal, ...list });
    } catch (error) {
      if (error instanceof WordListNameConflictError) {
        return true;
      }
      throw error;
    }
    return true;
  };
}
