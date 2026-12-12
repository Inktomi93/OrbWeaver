// The description rule every write runs: a description of only whitespace is none, so the library never shows an empty
// line for a list nobody described.

/** The description a write stores, or `null` for a blank one. `undefined` passes through, so a patch leaves it as it is. */
export function storedDescription<T extends string | null | undefined>(description: T): T | null {
  return typeof description === "string" && description.trim().length === 0 ? null : description;
}
