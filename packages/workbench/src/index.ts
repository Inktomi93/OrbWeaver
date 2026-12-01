// @orb/workbench: the buddy's sandboxed build runtime. A bash script runs in a child process under Node's permission
// model over an in-memory workspace, and every host command it reaches re-checks the agent principal's grant at the
// host. The package holds no database or host-disk access; the server injects each port.
export type {
  GitAnswer,
  GitSubcommand,
  HostCommand,
  WorkbenchAnswer,
  WorkbenchCheckRun,
  WorkbenchGit,
  WorkbenchMounts,
  WorkbenchOutputLog,
  WorkbenchPlugin,
  WorkbenchRefusal,
  WorkbenchRunResult,
} from "./contract/index.ts";
export { GIT_NO_OP_FLAGS, GIT_SUBCOMMANDS, HOST_COMMANDS } from "./contract/index.ts";
export { workspaceFilesRefusal, workspacePath } from "./paths.ts";
export { builtBundle, compileWorkspace, storedBuildOutput } from "./plugin-build.ts";
export { HOST_REFUSED_EXIT } from "./refusal-line.ts";
export { runWorkbench } from "./run.ts";
