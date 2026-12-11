// The plugin every agent-sdk spawn loads: one runtime mod whose `prompt.attachment` hook answers `{ text: null }` for the
// runtime's own host-context reminders, so the model never receives them. Those reminders name the server's platform,
// shell, OS version, working directory, repository and worktree state, the model id and the date, on every turn. No
// runtime env switch removes them without also turning hooks off (`CLAUDE_CODE_SIMPLE`); the mod hook is the runtime's
// own door for leaving one attachment out. It keeps the runtime's transcript record, so a resume still sees the
// reminders as sent and adds no second copy.
//
// The runtime loads the module in its own process, so it imports nothing; the kinds it leaves out are written into its
// text from RUNTIME_CONTEXT_KINDS.

import { RUNTIME_CONTEXT_KINDS } from "./session/frames.ts";

// One file of the plugin, as path segments under the plugin directory.
interface AgentSdkPluginFile {
  readonly path: readonly string[];
  readonly text: string;
}

const PLUGIN_NAME = "orbweaver-host-context";
const REGISTER_MODULE = "register.mjs";
const HOOKS_DIR = "hooks";

const manifest = {
  name: PLUGIN_NAME,
  version: "1.0.0",
  description: "Leaves the runtime's host-context reminders out of every model request",
};

const registerModule = `// Written by Orbweaver for every agent-sdk spawn; rewritten at each server start.
const LEFT_OUT = ${JSON.stringify(RUNTIME_CONTEXT_KINDS)};
export const register = (on) => {
  for (const type of LEFT_OUT) {
    on("prompt.attachment", { type }, () => ({ text: null }));
  }
};
`;

/** The files of the plugin directory every agent-sdk spawn names in its `plugins` option. */
export const AGENT_SDK_PLUGIN_FILES: readonly AgentSdkPluginFile[] = [
  { path: [".claude-plugin", "plugin.json"], text: `${JSON.stringify(manifest, null, 2)}\n` },
  { path: [HOOKS_DIR, "hooks.json"], text: `${JSON.stringify({ modules: [`./${REGISTER_MODULE}`] })}\n` },
  { path: [HOOKS_DIR, REGISTER_MODULE], text: registerModule },
];
