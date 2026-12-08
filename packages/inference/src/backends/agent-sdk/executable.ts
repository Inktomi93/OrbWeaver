// The agent-sdk wire's registration fact: the bundled `claude` runtime resolves. The SDK ships the CLI inside its own
// bundle (`extractFromBunfs`, no `cli.js` on disk) and spawns it itself unless `pathToClaudeCodeExecutable` overrides
// the path, so the honest probe is module resolution of the SDK entry, the path the runtime is launched from. `null`
// leaves the wire unbuilt and every agent-sdk row reads `runtime-missing`, never a spawn that fails later.

import { createRequire } from "node:module";

const SDK_PACKAGE = "@anthropic-ai/claude-agent-sdk";
const MODULE_NOT_FOUND = "MODULE_NOT_FOUND";

function resolveClaudeExecutable(): string | null {
  // A module-resolution miss is the answer: null leaves the wire unbuilt and every agent-sdk row reads
  // `runtime-missing`. Any other throw is a fault.
  try {
    return createRequire(import.meta.url).resolve(SDK_PACKAGE);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === MODULE_NOT_FOUND) {
      return null;
    }
    throw error;
  }
}

/** The runtime env port represents an unavailable executable by absence rather than null. */
export function availableClaudeExecutable(): string | undefined {
  return resolveClaudeExecutable() ?? undefined;
}
