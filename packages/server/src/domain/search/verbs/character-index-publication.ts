// Card writes invalidate the owner's lexical index before publishing the original user event.

import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { FieldIndexCache } from "../contract/field-index.ts";

export function createCharacterIndexPublication(publish: EmitUserEvent, evictFieldIndex: FieldIndexCache["evict"]): EmitUserEvent {
  return (userId, event): void => {
    if (event.type === "charactersChanged") {
      evictFieldIndex(userId);
    }
    publish(userId, event);
  };
}
