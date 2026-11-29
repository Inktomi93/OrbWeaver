// @orb/workbench: the buddy's sandboxed build runtime. A bash script runs in a child process under Node's permission
// model over an in-memory workspace, and every host command it reaches re-checks the agent principal's grant at the
// host. The package holds no database or host-disk access; the server injects each port.
export { HOST_COMMAND_ACTION } from "./commands.ts";
export type {
  GrantCheck,
  HostCommand,
  ReadOnlyMount,
  RunGuestScript,
  WorkbenchRunInput,
  WorkbenchRunResult,
  WorkbenchStop,
  WorkspaceChanges,
  WorkspaceFiles,
} from "./contract/index.ts";
export { WORKBENCH_STOPS } from "./contract/index.ts";
export { HOST_REFUSED_EXIT } from "./host-result.ts";
export { WORK_BYTES_MAX } from "./limits.ts";
export { workspacePath } from "./paths.ts";
export { runWorkbench, WorkbenchInputError } from "./run.ts";
