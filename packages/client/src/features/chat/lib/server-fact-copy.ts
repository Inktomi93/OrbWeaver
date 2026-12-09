// What the reply-failure line says for a turn the server refused for a fact about itself, and the name of the one-click
// fix that saves the fact on the connection. Each fix names the connection, because that is where it is saved, never
// the preset. A zero-import leaf, so a test reads the same words the product prints.

/** The fact line for a sampler the server refused. */
export function samplerRefusedLine(knobLabel: string): string {
  return `This server refused ${knobLabel}.`;
}

export const PARALLEL_CONTROL_REFUSED_LINE = "This server refused the one-call-at-a-time tool switch.";

export const ROLES_REFUSED_LINE = "This server's chat template refused the message roles.";

export const TOOLS_REFUSED_LINE = "This server refused tool calls.";

/** The fix for a refused sampler. */
export function stopSendingSamplerName(knobLabel: string): string {
  return `Stop sending ${knobLabel} to this connection`;
}

export const STOP_PARALLEL_CONTROL_NAME = "Stop sending the one-call-at-a-time switch to this connection";

export const STOP_SENDING_TOOLS_NAME = "Stop sending tools to this connection";

/** The fix for refused roles, by the level it states, so the user sees what changes before the click. A level below
 *  `merge` is never a fix: a fix only tightens. */
export const STRICTER_ROLES_NAMES = {
  merge: "Merge same-role messages for this connection",
  "semi-strict": "Fold system notes into user messages for this connection",
  strict: "Open on a user message and fold system notes for this connection",
} as const;

/** What the line says once the fix is saved. */
export function serverFactSavedLine(connectionLabel: string): string {
  return `Saved on ${connectionLabel}.`;
}

/** The toast when the fix could not be saved on the connection. */
export const SERVER_FIX_FAILED_TOAST = "Couldn't save that fix on the connection.";
