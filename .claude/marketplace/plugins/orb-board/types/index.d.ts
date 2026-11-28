// The orb-board pane state. The engine takes this file as the plugin's self-contained state contract, so it
// imports nothing; the tool inputs, which read the doc tool's vocabularies, are hooks/inputs.ts.

/** What the pane draws: the CLI's own lines for the current filter, and the values its pickers offer. */
export interface BoardPane {
  plan: string | null;
  status: string | null;
  lane: string | null;
  lines: string[];
  drift: string[];
  plans: string[];
  lanes: string[];
  error: string | null;
}

declare module "claude-code" {
  interface PluginState {
    "orb-board": { pane: Shaped<BoardPane> };
  }
}
