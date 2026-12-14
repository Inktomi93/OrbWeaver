// domain/settings/substrate/merge — pure deep-merge helpers (zero I/O) for the settings write paths.
// Plain objects recurse; arrays + primitives replace (no array-concat). undefined means "don't touch this key".
// A TAGGED object (a `kind` variant) replaces whole instead: its fields are one variant's, never independent keys.

import type { AppSettings, UserSettings } from "@orb/contracts/settings";
import { USER_SETTINGS_SCHEMA_VERSION } from "@orb/contracts/settings";
import { DomainOperationError } from "@orb/kit/errors";
import { isPlainObject } from "@orb/kit/guards";
import { userSettingsConfig } from "../codec/user-settings.ts";
import { SETTINGS_OP_CODES } from "../contract/errors.ts";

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
// choice back as the role's defaults — a silent override of the user's pick.
function isTaggedValue(value: Record<string, unknown>): boolean {
  return typeof value["kind"] === "string";
}

/** Untyped deep-merge for a UserSettings section patch (the caller validates the result with {@link requireValidMerge}): a tagged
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

/** The merged settings blob when the settings schema reads it whole. A leaf that heals element-wise still writes; a
 *  merge the schema rejects is refused, because the lenient parse would answer the whole default blob and the write
 *  would replace every section the user stored.
 *  @throws DomainOperationError `settings_merge_rejected`, before any write. */
export function requireValidMerge(merged: Record<string, unknown>): UserSettings {
  const outcome = userSettingsConfig.parseOutcome(merged, USER_SETTINGS_SCHEMA_VERSION);
  if (!outcome.intact) {
    const field = outcome.issue === undefined ? "" : ` (${outcome.issue.path}: ${outcome.issue.message})`;
    throw new DomainOperationError(SETTINGS_OP_CODES.mergeRejected, `These settings are not valid${field}, so nothing was saved.`);
  }
  return outcome.value;
}
