// Loaded through `--import` before the broker's entry (`process-permission.ts`), so it runs before any module the broker
// loads. A guest Worker started without its own `execArgv` inherits the flag, so it runs again in each Worker before
// the runtime and before any guest code.
//
// SECURITY: Node's permission model gates no call that reaches another process of the same OS user, and no V8 flag set
// at run time. Code that escaped QuickJS in a guest Worker could kill or stop the app server (`process.kill` and the
// binding `process._kill` behind it, which also take pid 0 for the process group and -1 for every process of the user),
// open its inspector (`process._debugProcess`, absent in a Worker), lower a thread's CPU priority (`os.setPriority`), or
// turn on V8's natives syntax for the whole process (`v8.setFlagsFromString`), whose test-only runtime calls are not
// memory safe. The broker uses none of them, so each is overwritten with `undefined` as an own member of the one object
// that holds it, and the ESM views of those builtins are synced to it. `process.binding`, `process._linkedBinding` and
// FFI stay refused under the permission model. A member that keeps its call throws here, so neither the broker nor a
// Worker starts without the removal. This is the workbench's `packages/workbench/src/sandbox-preload.ts` over again:
// D363 keeps the plugin host off the workbench, and `tests/server/infra/plugin-host/broker-signal-preload.int.test.ts`
// runs the same routes as the workbench corpus, so a route this copy misses fails there.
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
  throw new Error("the plugin broker kept a call that reaches another process");
}
