import { INTERNAL_SEED_TAG_NAMES } from "@orb/contracts/tag";
import { tagMatchKey } from "@orb/kit/tag";

const INTERNAL_SEED_TAG_KEYS: ReadonlySet<string> = new Set(INTERNAL_SEED_TAG_NAMES);

export function isInternalSeedTagName(name: string): boolean {
  return INTERNAL_SEED_TAG_KEYS.has(tagMatchKey(name));
}
