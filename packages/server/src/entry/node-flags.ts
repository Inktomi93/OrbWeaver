// The Node flags the app process runs under: the one home every launcher reads, and the entry refuses to boot without.
// Zero imports: the launch plans in tooling import it as well as the entry.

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

const NEGATION_PREFIX = "--no-";

// NODE_OPTIONS split as Node's `ParseNodeOptionsEnvVar` splits it: on spaces only, a double quote toggling a quoted
// run, and inside one a backslash taking the next character literally. Node refuses to start on an unterminated
// quote or a trailing escape, so no running process holds either.
function nodeOptionsArgv(value: string): string[] {
  const argv: string[] = [];
  let quoted = false;
  let startsArgument = true;
  for (let index = 0; index < value.length; index++) {
    let char = value.charAt(index);
    if (char === "\\" && quoted) {
      index += 1;
      char = value.charAt(index);
    } else if (char === " " && !quoted) {
      startsArgument = true;
      continue;
    } else if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (startsArgument) {
      argv.push(char);
      startsArgument = false;
    } else {
      argv[argv.length - 1] += char;
    }
  }
  return argv;
}

// An option's name as Node matches it: the part before `=`, underscores read as dashes. A value never starts with
// `--`: Node refuses `--title --x` as a missing argument, so every such token is an option of its own.
function optionName(token: string): string {
  const equals = token.indexOf("=");
  return (equals === -1 ? token : token.slice(0, equals)).replaceAll("_", "-");
}

// Whether a boolean flag is on after Node reads NODE_OPTIONS and then the command line: the last mention wins, a
// `--no-` mention turns it off, and any `=value` turns it on, `=false` included.
function flagOn(flag: string, argv: readonly string[]): boolean {
  let on = false;
  for (const token of argv) {
    const name = optionName(token);
    if (name === flag) {
      on = true;
    } else if (name === `${NEGATION_PREFIX}${flag.slice(2)}`) {
      on = false;
    }
  }
  return on;
}

/** The members of {@link SERVER_NODE_FLAGS} that are off in a process started with `execArgv` and `nodeOptions`, the
 *  `NODE_OPTIONS` it was started with. */
export function missingServerNodeFlags(execArgv: readonly string[], nodeOptions: string | undefined): string[] {
  const argv = [...nodeOptionsArgv(nodeOptions ?? ""), ...execArgv];
  return SERVER_NODE_FLAGS.filter((flag) => !flagOn(flag, argv));
}

/** The line the entry refuses to boot with, naming the `missing` flags. */
export function nodeFlagsRefusal(missing: readonly string[]): string {
  return `entry: refusing to boot without the Node flags ${missing.join(" ")}. Start the app with \`pnpm start\`, or put ${SERVER_NODE_FLAGS.join(" ")} before the entry file on the node command line or in NODE_OPTIONS.`;
}
