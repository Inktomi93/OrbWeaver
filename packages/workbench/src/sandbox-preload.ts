// Loaded through `--import` before a workbench child's entry (`sandbox-grants.ts`), so it runs before any module the
// child loads and before any script.
//
// SECURITY: Node's permission model gates no call that reaches another process of the same OS user, and no V8 flag set
// at run time. A script that escaped the interpreter could kill or stop the app server (`process.kill` and the binding
// `process._kill` behind it, which also take pid 0 for the process group and -1 for every process of the user), open
// its inspector (`process._debugProcess`), lower its CPU priority (`os.setPriority`), or turn on V8's natives syntax
// (`v8.setFlagsFromString`), whose test-only runtime calls are not memory safe and so would undo every control here.
// No child uses any of them, so each is overwritten with `undefined` as an own member of the one object that holds it,
// and the ESM views of those builtins are synced to it. Nothing a script can reach gives one back: `process.binding`
// and `process._linkedBinding` are refused under the permission model, internal modules cannot be required, and FFI is
// gated. A member that keeps its call throws here, so the child never starts without the removal. The plugin broker
// runs its own copy, `packages/server/src/infra/plugin-host/broker-preload.ts`, since D363 keeps the server's plugin host
// off the workbench; both escape corpora run the routes in `tests/support/node/signal-routes.ts`, so a route one copy
// misses fails its corpus.
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import process from "node:process";
import v8 from "node:v8";

// `_kill` and `_debugProcess` are internals the Node types do not declare.
interface RemovedMembers {
  kill?: unknown;
  _kill?: unknown;
  _debugProcess?: unknown;
  setPriority?: unknown;
  setFlagsFromString?: unknown;
}

const signals = process as RemovedMembers;
const priority = os as RemovedMembers;
const flags = v8 as RemovedMembers;
signals.kill = undefined;
signals._kill = undefined;
signals._debugProcess = undefined;
priority.setPriority = undefined;
flags.setFlagsFromString = undefined;
syncBuiltinESMExports();

if ([signals.kill, signals._kill, signals._debugProcess, priority.setPriority, flags.setFlagsFromString].some((member) => member !== undefined)) {
  throw new Error("the workbench child kept a call that reaches another process");
}
