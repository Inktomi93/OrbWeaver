// The Layer-2 prototype-pollution defense: `deepMergeRequestBody`. Layer 1 is each connection write that names a body key
// (a declared server parameter, a knob's sent-as name) refusing `FORBIDDEN_KEYS` out loud; this is the runtime merge-time
// check every runner overlay must route through, because a key Layer 1 does not see (a user's own extras) still arrives
// here. A caller that skips this and spreads user-authored keys directly has no defense left.

import { isPlainObject } from "#guards";

/** The keys a plain-object merge never copies: assigning `__proto__` re-parents the target, and `constructor` and
 *  `prototype` are the two other names every object already answers. A request body cannot carry any of them. */
export const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"] as const;
export type ForbiddenKey = (typeof FORBIDDEN_KEYS)[number];

const FORBIDDEN_KEY_SET: ReadonlySet<string> = new Set(FORBIDDEN_KEYS);

/** Whether `key` is one of {@link FORBIDDEN_KEYS}. */
export function isForbiddenKey(key: string): key is ForbiddenKey {
  return FORBIDDEN_KEY_SET.has(key);
}

// Deep-strip FORBIDDEN_KEYS from a value copied wholesale (present on only one side, or winning a type
// mismatch) — a subtree that skips the key-by-key merge loop still needs its own poison keys scrubbed.
function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitize);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (!isForbiddenKey(key)) {
      out[key] = sanitize(value[key]);
    }
  }
  return out;
}

/**
 * Recursively merge `patch` onto `base` — second argument wins at any leaf/type-mismatch (the caller
 * encodes its own precedence by argument order). Any `__proto__`/`constructor`/`prototype` key is dropped
 * as a no-op at every depth, on either side, including inside a subtree copied wholesale via
 * {@link sanitize}. Plain objects recurse key-by-key; arrays/primitives/a type mismatch replace the base
 * value outright at that node.
 */
export function deepMergeRequestBody(base: Readonly<Record<string, unknown>>, patch: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(patch)])) {
    if (isForbiddenKey(key)) {
      continue;
    }
    if (!(key in patch)) {
      merged[key] = sanitize(base[key]);
      continue;
    }
    if (!(key in base)) {
      merged[key] = sanitize(patch[key]);
      continue;
    }
    const baseValue = base[key];
    const patchValue = patch[key];
    merged[key] = isPlainObject(baseValue) && isPlainObject(patchValue) ? deepMergeRequestBody(baseValue, patchValue) : sanitize(patchValue);
  }
  return merged;
}
