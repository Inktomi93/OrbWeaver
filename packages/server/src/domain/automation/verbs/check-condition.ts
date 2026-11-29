// verbs: checkCondition — whether a rule condition would pass the mint's own predicate rows, without minting. It reads
// no row and names no chat, so its answer cannot reveal a room.

import { DomainOperationError } from "@orb/kit/errors";
import type { CheckConditionParams } from "../contract/params.ts";
import type { AutomationService } from "../contract/service.ts";
import { assertPredicateAdmissible } from "../persistence/validate.ts";

export function createCheckCondition(): AutomationService["checkCondition"] {
  return ({ global, predicateCel }: CheckConditionParams): string | null => {
    try {
      assertPredicateAdmissible(global, predicateCel);
      return null;
    } catch (err) {
      if (err instanceof DomainOperationError) {
        return err.message;
      }
      throw err;
    }
  };
}
