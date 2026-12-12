// The plugin every agent-sdk spawn loads: one runtime mod whose `prompt.attachment` hook answers `{ text: null }` for the
// runtime's own host-context reminders, so the model never receives them. Those reminders name the server's platform,
// shell, OS version, working directory, repository and worktree state, the model id and the date, on every turn. No
// runtime env switch removes them without also turning hooks off (`CLAUDE_CODE_SIMPLE`); the mod hook is the runtime's
// own door for leaving one attachment out. The runtime still records the reminders in its transcript; a seed never
// carries them, because they would reach no request.
//
// The runtime loads the module in its own process, so it imports nothing; the kinds it leaves out are written into its
// text from the kinds list below.

// The runtime's host-context attachment kinds: the environment, model and date reminders. Any other kind the runtime
// writes, or may write later, still reaches the model.
const RUNTIME_CONTEXT_KINDS = ["environment", "model", "date"] as const;

// One file of the plugin, as path segments under the plugin directory.
interface AgentSdkPluginFile {
  readonly path: readonly string[];
  readonly text: string;
}

/** The name the plugin manifest declares, which the runtime lists the plugin under once it has loaded it. */
export const HOST_CONTEXT_PLUGIN_NAME = "orbweaver-host-context";
const REGISTER_MODULE = "register.mjs";
const HOOKS_DIR = "hooks";

const manifest = {
  name: HOST_CONTEXT_PLUGIN_NAME,
  version: "1.0.0",
  description: "Leaves the runtime's host-context reminders out of every model request",
};

const registerModule = `// Written by Orbweaver for every agent-sdk spawn; restored before each spawn when it differs.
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
