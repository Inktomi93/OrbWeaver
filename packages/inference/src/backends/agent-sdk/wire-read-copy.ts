// The words the agent-sdk wire reader refuses a malformed external message with. Zero imports, so a suite and the reader share one spelling.

export const MALFORMED_EXTERNAL_MESSAGE = "agent-sdk: malformed external message fields";

/** The refusal of an init frame missing a field every later session lookup is keyed by. */
export function initFrameMissingMessage<const Field extends string>(
  field: Field,
): `agent-sdk: init frame is missing ${Field} (SDK shape changed?). Pin or upgrade carefully.` {
  return `agent-sdk: init frame is missing ${field} (SDK shape changed?). Pin or upgrade carefully.`;
}
