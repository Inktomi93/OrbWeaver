import type { MemoryDefaultsBoundKey } from "@orb/contracts/settings";
import { MEMORY_DEFAULTS_BOUNDS } from "@orb/contracts/settings";

/** Clamp a raw numeric input for one memoryDefaults knob to its schema bounds (min/max + round-to-int),
 *  returning `null` for a non-finite input (the caller drops it). The admin surface calls this before
 *  writing so a fat-fingered value is CLAMPED to a valid one instead of sent out-of-range — which would fail
 *  the inner schema and trip `memoryDefaults.catch(undefined)`, silently wiping every override. One home for
 *  the bounds ⇒ the clamp and the schema can never disagree. */
export function clampMemoryDefault(key: MemoryDefaultsBoundKey, raw: number): number | null {
  if (!Number.isFinite(raw)) {
    return null;
  }
  const b = MEMORY_DEFAULTS_BOUNDS[key];
  const rounded = b.int ? Math.round(raw) : raw;
  const floored = Math.max(b.min, rounded);
  return b.max === null ? floored : Math.min(b.max, floored);
}
