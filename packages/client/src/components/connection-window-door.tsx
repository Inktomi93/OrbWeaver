// The door from a refusal about a connection's guessed context window to that connection's window row: it opens
// Connections and lands the editor on the row, where Override states the window. A Model roles slot and the Den's hatch
// both say that refusal, so the door has one home below them.

import type { UserConnectionId } from "@orb/kit/ids";
import { InlineAction } from "@orb/ui/inline-action";
import type { ReactElement } from "react";
import { CONNECTIONS_LIST_ADDRESS, SET_CONTEXT_WINDOW_NAME } from "#lib";
import { openConfigTo, requestConnectionEditor } from "#state";

export function ConnectionWindowDoor({ connectionId }: { readonly connectionId: UserConnectionId }): ReactElement {
  return (
    <InlineAction
      onClick={(): void => {
        openConfigTo(CONNECTIONS_LIST_ADDRESS.group, CONNECTIONS_LIST_ADDRESS.sub);
        requestConnectionEditor(connectionId, { fact: "context-window" });
      }}
      step="body"
      type="button"
      variant="link"
    >
      {SET_CONTEXT_WINDOW_NAME}
    </InlineAction>
  );
}
