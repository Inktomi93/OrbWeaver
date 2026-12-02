// What a compiled /work installs as: its manifest, the build output under the bundle names the install funnel reads,
// and its UI images. `run` and the session install both assemble a bundle here, so the two never disagree.
import { PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ASSET_ENTRY_RE } from "@orb/contracts/plugin";
import { compileWork } from "./check-command.ts";
import type { CompileOutcome } from "./check-verdict.ts";
import { BUILD_OUTPUT_DIRECTORY } from "./commands.ts";
import type { WorkspaceFiles } from "./contract/index.ts";
import { startSandbox } from "./sandbox.ts";

/** The bundle entries of a compiled /work: `work`'s manifest and images, and each build output under its file name. */
export function builtBundle(work: WorkspaceFiles, outputs: WorkspaceFiles): WorkspaceFiles {
  const entries = new Map([...work].filter(([path]) => path === PLUGIN_MANIFEST_ENTRY || PLUGIN_UI_ASSET_ENTRY_RE.test(path)));
  for (const [path, bytes] of outputs) {
    entries.set(path.slice(BUILD_OUTPUT_DIRECTORY.length + 1), bytes);
  }
  return entries;
}

/** The build output `work` holds now, by workspace path. */
export function storedBuildOutput(work: WorkspaceFiles): WorkspaceFiles {
  return new Map([...work].filter(([path]) => path.startsWith(`${BUILD_OUTPUT_DIRECTORY}/`)));
}

/** Compile a session's files outside a run, as `build` compiles /work. */
export async function compileWorkspace(files: WorkspaceFiles, sdk: WorkspaceFiles, signal: AbortSignal): Promise<CompileOutcome> {
  return await compileWork([...files], sdk, signal, startSandbox);
}
