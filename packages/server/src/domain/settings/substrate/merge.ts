// domain/settings/substrate/merge — pure deep-merge helpers (zero I/O) for the settings write paths.
// Plain objects recurse; arrays + primitives replace (no array-concat). undefined means "don't touch this key".
// A TAGGED object (a `kind` variant) replaces whole instead: its fields are one variant's, never independent keys.

import type { AppSettings } from "@orb/contracts/settings";
import { isPlainObject } from "@orb/kit/guards";

/** undefined skips a key, null clears a top-level override, \{\} resets a leaf, plain objects recurse, and a tagged
 *  object replaces whole (its fields are one variant's, never independent keys). */
export function deepMergeAppSettings(base: AppSettings, patch: AppSettings): AppSettings {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    if (value === null) {
      merged[key] = null;
      continue;
    }
    const baseValue = merged[key];
    merged[key] = isPlainObject(value) && !isTaggedValue(value) && isPlainObject(baseValue) ? deepMergeAppSettings(baseValue, value as AppSettings) : value;
  }
  return merged;
}

// A discriminated-union variant is one stored value (Spine-TypeScript-and-Patterns §3). Merging a later arm's fields
// over the stored arm leaves the stored arm's fields behind, the strict union rejects the mix, and its catch reads the
// choice back as the role's defaults — a silent override of the user's pick (4529).
function isTaggedValue(value: Record<string, unknown>): boolean {
  return typeof value["kind"] === "string";
}

/** Untyped deep-merge for a UserSettings section patch (caller re-validates through the lenient parser after): a tagged
 *  value is one variant and replaces, so `{kind:"same-as-chat"}` after `{kind:"preset",presetId}` cannot inherit the id. */
export function deepMergePlain(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    const baseValue = merged[key];
    merged[key] = isPlainObject(value) && !isTaggedValue(value) && isPlainObject(baseValue) ? deepMergePlain(baseValue, value) : value;
  }
  return merged;
}
