// The words the Connections list prints and a spec locates controls by. A zero-import leaf, so a spec reads them without the component graph.

/** The button that opens the add-connection dialog. */
export const ADD_CONNECTION_NAME = "Add connection";

/** The Utility role's preset picker: its label (the visible text, its hint subject and its field name) and the labels
 *  of the two arms that mean "this surface's default" and "the chat preset". */
export const UTILITY_PRESET_LABEL = "Utility preset";
export const UTILITY_PRESET_DEFAULTS_LABEL = "Task defaults";
export const UTILITY_PRESET_SAME_AS_CHAT_LABEL = "Same as chat";

/** The row rail's label for the Model roles a connection's model can serve: a statement about the model. */
export const CAN_SERVE_LABEL = "Can serve";

/** The row rail's label for the Model roles bound to the connection now: an assignment, not a capability. */
export const USED_FOR_LABEL = "Used for";

/** A rail group's name: its label, then the connection it describes, so each row's groups are told apart. */
export function connectionRailGroupName(label: string, connection: string): string {
  return `${label}: ${connection}`;
}

/** What a connection's `allowBackground` setting governs, in the words its state and its edits are named by. */
export const BACKGROUND_WORK_NAME = "Background work";

/** A connection row's background state; the switch that sets it is in the connection's editor. */
export function backgroundStateLabel(allowed: boolean): string {
  return `${BACKGROUND_WORK_NAME} ${allowed ? "on" : "off"}`;
}

/** The Diagnostics tier's `transport` block: its label and the name an edit of it goes by. */
export const TRANSPORT_SHAPING_NAME = "Request & response shaping";

/** The notice for an editor change dropped because the user left the editor before its rebuild confirm was answered: what
 *  was dropped, on which connection, and that the notice's action reopens it. `edits` name each field the change set, in the
 *  user's words. */
export function droppedEditsNotice(edits: readonly string[], connection: string): { readonly title: string; readonly description: string } {
  const one = edits.length === 1;
  return {
    title: one ? `${edits.join("")} wasn't saved on ${connection}` : `${String(edits.length)} changes weren't saved on ${connection}`,
    description: `${one ? "" : `${edits.join("; ")}. `}You left the connection before the rebuild ${one ? "it needs" : "they need"} was confirmed. Open it to make ${one ? "it" : "them"} again.`,
  };
}

/** The connection forms' provider select. */
export const CONNECTION_PROVIDER_FIELD_NAME = "Provider";
