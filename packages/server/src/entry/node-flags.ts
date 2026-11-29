// The Node flags the app process runs under: the one home every launcher reads, and the entry refuses to boot without.
// Zero imports, so the entry checks them before any other module loads.

/** The flags every launcher puts before the server entry.
 *
 *  @remarks
 *  Security: Node's permission model does not gate signals, so any process running as the app's user, the plugin
 *  broker included, can call `process.kill(pid, "SIGUSR1")` on POSIX or `process._debugProcess(pid)` on Windows.
 *  Either one opens the app's V8 inspector on loopback, and the inspector runs code for any loopback client.
 *  `--disable-sigusr1` keeps Node from installing the debug-signal handler at all: on POSIX the signal is never
 *  read, and on Windows the shared mapping `_debugProcess` reads its thread start from is never created, so its
 *  remote thread has nothing to start. */
export const SERVER_NODE_FLAGS = ["--disable-sigusr1"] as const;

/** The members of {@link SERVER_NODE_FLAGS} that a process's `execArgv` lacks. */
export function missingServerNodeFlags(execArgv: readonly string[]): string[] {
  return SERVER_NODE_FLAGS.filter((flag) => !execArgv.includes(flag));
}
