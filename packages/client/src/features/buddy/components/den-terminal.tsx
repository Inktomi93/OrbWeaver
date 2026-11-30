// The Den's terminal frame, shared by the console and the chat with the familiar: the log fills the pane and scrolls inside
// it, and the writing region (choices, chips, the prompt and its notes) sits pinned at the foot. The page never grows with
// the log, and the pane's own surface is the one frame: no card holds the log or the prompt. The familiar's prose in
// either log goes through the house markdown renderer, which folds a code block it draws as the log folds output.

import { RoomPane, RoomPaneBody, RoomPaneThread, Stack } from "@orb/ui/layout";
import { Markdown } from "@orb/ui/markdown";
import type { ReactElement, ReactNode } from "react";
import { useRef } from "react";
import { useFocusOnMount } from "#lib";

/** How a Den log draws the familiar's prose: untrusted, since the text is its model's. */
export function DenProse({ text }: { readonly text: string }): ReactElement {
  return (
    <Markdown trust="untrusted" mode="static" foldCode={true}>
      {text}
    </Markdown>
  );
}

export interface DenTerminalProps {
  /** The terminal's name, which is the content pane's group name. */
  readonly label: string;
  /** What heads the log, such as a fork's merge banner or the chat's note. */
  readonly lead?: ReactNode;
  readonly log: ReactNode;
  readonly writing: ReactNode;
  /** The owner-CSS hook of this terminal. */
  readonly slot: "den-console" | "den-chat";
}

export function DenTerminal({ label, lead, log, writing, slot }: DenTerminalProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useFocusOnMount(ref);
  return (
    <RoomPane ownSlot={slot} aria-label={label} ref={ref}>
      <RoomPaneBody ownSlot={`${slot}-body`}>
        {lead}
        <RoomPaneThread ownSlot={`${slot}-log`}>{log}</RoomPaneThread>
        <Stack gap="row" data-slot={`${slot}-writing`}>
          {writing}
        </Stack>
      </RoomPaneBody>
    </RoomPane>
  );
}
