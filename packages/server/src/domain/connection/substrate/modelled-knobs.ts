import type { BodyKeyOwner, DeclaredCapability } from "@orb/contracts/inference";
import { ownerOf } from "@orb/contracts/inference";

/** Who already holds `key`, which a parameter `declared` states would send: `undefined` where it is free. */
export function paramKeyOwner(key: string, declared: DeclaredCapability | null | undefined): BodyKeyOwner | undefined {
  return ownerOf(key, declared, undefined);
}
