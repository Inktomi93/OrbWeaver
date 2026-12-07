// The names a sampler slider's server line shows and a test locates its controls by. The line names the Chat connection,
// because what it edits is saved on that connection, never in the preset.

export const WHOLE_CONTEXT_LABEL = "Whole context";

/** The switch's name carries the knob, since two token windows can sit in one deck. */
export function wholeContextName(knobLabel: string): string {
  return `${knobLabel}: ${WHOLE_CONTEXT_LABEL}`;
}

export function sentAsLine(sentAs: string, connectionLabel: string): string {
  return `Sent as ${sentAs} to ${connectionLabel}`;
}

export function sentAsChangeName(knobLabel: string): string {
  return `Change how ${knobLabel} is sent`;
}

export function sentAsEditorTitle(knobLabel: string, connectionLabel: string): string {
  return `${knobLabel} on ${connectionLabel}`;
}

export function sentAsSaveName(connectionLabel: string): string {
  return `Save on ${connectionLabel}`;
}

export const SENT_AS_FIELD_LABELS = {
  sentAs: "Sent as",
  min: "Lowest the server takes",
  max: "Highest the server takes",
} as const;

export const SENT_AS_CANCEL_NAME = "Cancel";
