import { stableStringify } from "@orb/kit/stable-stringify";

/** The content identity of a preset: its config under a stable key order. Two presets with equal keys are
 *  one preset for import dedup, whatever their names. A stored blob this build cannot read is compared as
 *  the bytes it holds, so it never equals a readable file's config. */
export function presetContentKey(config: unknown): string {
  return stableStringify(config);
}
