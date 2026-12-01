/** @jsxImportSource @opentui/solid */
// orb-board's TUI part: the `/board` command and the panel's slot. The panel's view lives in panel.tsx; this module is
// the plugin part the host loads, and the command that opens it.
import { Plugin } from "@opencode/plugin/tui";
import type { JSX } from "@opentui/solid";
import { Show } from "solid-js";
import { BoardPanel } from "./panel.tsx";

const PANEL = "orb-board";

export default Plugin.define({
  id: "orb-board.tui",
  setup(context) {
    context.ui.slot({
      append: "session.panel",
      render: (panel): JSX.Element => (
        <Show when={panel.name === PANEL}>
          <BoardPanel panel={panel} />
        </Show>
      ),
    });

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "orb-board.open",
          title: "Open the work board",
          group: "Orbweaver",
          palette: true,
          slash: { name: "board" },
          run: () => {
            if (!context.ui.panel.open(PANEL)) {
              context.ui.toast.show({ message: "Open a session to show the board.", variant: "warning" });
            }
          },
        },
      ],
    }));
  },
});
