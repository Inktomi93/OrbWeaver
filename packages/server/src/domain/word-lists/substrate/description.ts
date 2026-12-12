// The description rule every write runs: NUL goes first, as the column drops it anyway, and then a description of only
// whitespace is none, so the library never shows an empty line for a list nobody described.

import { withoutNul } from "@orb/kit/strings";

/** The description a write stores, or `null` for a blank one. `undefined` passes through, so a patch leaves it as it is. */
export function storedDescription(description: string | null): string | null;
export function storedDescription(description: string | null | undefined): string | null | undefined;
export function storedDescription(description: string | null | undefined): string | null | undefined {
  if (typeof description !== "string") {
    return description;
  }
  const text = withoutNul(description);
  return text.trim().length === 0 ? null : text;
}
