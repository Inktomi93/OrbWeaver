// What a turn says when a prompt transform stops it. The server builds the refusal's message from these and the client
// prints that message, so each sentence has one home. Only the transform's owner reads its name and reason; anyone
// else in the room reads that the room's plugin stopped the turn, with no name that identifies the owner's plugin.

/** The refusal's `detail` keys, stated to the transform's owner only: what stopped the turn, and its own reason. */
export const PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS = { source: "source", reason: "reason" } as const;

/** What the transform's owner reads: the registrar's display name and its own reason, as the transform wrote it. */
export function promptTransformRefusalSentence(sourceName: string, reason: string): string {
  return `${sourceName} stopped this turn: ${reason}`;
}

/** What anyone else in the room reads. */
export const PROMPT_TRANSFORM_MEMBER_REFUSAL_COPY = "The room's plugin stopped this turn.";
