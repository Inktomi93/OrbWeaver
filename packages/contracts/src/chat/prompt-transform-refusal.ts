/** The refusal's `detail` keys, stated to the transform's owner only: what stopped the turn, and its own reason. */
export const PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS = { source: "source", reason: "reason" } as const;

/** What the transform's owner reads: the registrar's display name and its own reason, as the transform wrote it. */
export function promptTransformRefusalSentence(sourceName: string, reason: string): string {
  return `${sourceName} stopped this turn: ${reason}`;
}
