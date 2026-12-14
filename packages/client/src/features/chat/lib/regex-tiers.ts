import type { RegexTierKey } from "@orb/contracts/chat";
import { CHARACTER_TIER_PREFIX } from "@orb/contracts/chat";
import type { CharacterId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";

/** The character id inside a character tier key, or `null` for one of the three fixed keys. The ONE reader. */
export function parseCharacterRegexTierKey(key: RegexTierKey): CharacterId | null {
  return key.startsWith(CHARACTER_TIER_PREFIX) ? typeIdSchema(ID_PREFIX.character).parse(key.slice(CHARACTER_TIER_PREFIX.length)) : null;
}
