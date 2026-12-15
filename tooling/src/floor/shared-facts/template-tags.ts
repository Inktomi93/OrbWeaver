// The template tags whose text is the template's own spelling. A tagged template's value is what its tag returns, so
// only an untagged template or one of these tags can spell a selector or page script. It loads no compiler, so the
// TypeScript 7.1 graph reads it (D357).

// The template tags that return their template's own spelling: `String.raw` returns the raw characters as written.
const SPELLING_TEMPLATE_TAGS = ["String.raw"] as const;

/** The names of the spelling-preserving template tags, as a set. */
export const SPELLING_TEMPLATE_TAG_NAMES: ReadonlySet<string> = new Set(SPELLING_TEMPLATE_TAGS);
