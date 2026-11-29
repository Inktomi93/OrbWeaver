// The debug-signal request a sandboxed child can send any process running as its user, and the reads that show
// whether it opened that process's inspector. The sender is a real `--permission` Node process with no grants: Node's
// permission model gates neither `process.kill` nor `process._debugProcess`, so it reaches any pid it names.
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import process from "node:process";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";
import { z } from "zod";

/** Node's stderr line when the inspector opens, and its line when the inspector's port is already taken. */
export const INSPECTOR_OPENED = /Debugger listening|Starting inspector/u;

/** The outcome a sandboxed send reports for an attempt that did not throw. */
export const DEBUG_SIGNAL_SENT = "sent";

// POSIX `_debugProcess` is a second SIGUSR1; on Windows it starts a remote thread at the address the target's
// debug-handler mapping holds, and SIGUSR1 does not exist.
const SEND_DEBUG_SIGNALS = `const pid = Number(process.argv[1]);
const report = {};
for (const [name, send] of [["kill", () => process.kill(pid, "SIGUSR1")], ["debugProcess", () => process._debugProcess(pid)]]) {
  try {
    send();
    report[name] = ${JSON.stringify(DEBUG_SIGNAL_SENT)};
  } catch (error) {
    report[name] = String(error?.syscall ?? error?.code ?? error?.message ?? error);
  }
}
process.stdout.write(JSON.stringify(report));`;

const debugSignalReportSchema = z.object({ kill: z.string(), debugProcess: z.string() });
export type DebugSignalReport = z.infer<typeof debugSignalReportSchema>;

// The runner's own NODE_OPTIONS can name a preload file, which a process without read grants cannot load.
const NO_RUNNER_OPTIONS = { ["NODE_OPTIONS"]: "" };

/** Send SIGUSR1 to `pid` and call `process._debugProcess(pid)` from a `--permission` process with no grants, and
 *  report what each attempt answered: {@link DEBUG_SIGNAL_SENT}, or the failing syscall, else the error code. */
export async function sendDebugSignalsFromSandbox(pid: number): Promise<DebugSignalReport> {
  const sender = spawn(process.execPath, ["--permission", "-e", SEND_DEBUG_SIGNALS, String(pid)], {
    env: testProcessEnv(NO_RUNNER_OPTIONS),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  sender.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  sender.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const code = await new Promise<number | null>((resolve) => {
    sender.once("close", resolve);
  });
  if (code !== 0) {
    throw new Error(`the sandboxed sender exited ${String(code)}\n${stderr}`);
  }
  return debugSignalReportSchema.parse(JSON.parse(stdout));
}

/** The NODE_OPTIONS that move an activated inspector to loopback `port`, so concurrent runs never meet on Node's
 *  default port. The launch's own argv stays as production writes it. */
export function inspectorPortOptions(port: number): string {
  return `--inspect-port=127.0.0.1:${port}`;
}

/** Whether a TCP connection to loopback `port` is accepted. */
export async function loopbackListening(port: number): Promise<boolean> {
  const socket = connect({ host: "127.0.0.1", port });
  try {
    await once(socket, "connect");
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

const PONG = "pong";
const STAND_IN = `process.stdin.setEncoding("utf8").on("data", () => process.stdout.write(${JSON.stringify(`${PONG}\n`)}));
process.stdout.write("ready\\n");`;

export interface StandIn extends AsyncDisposable {
  readonly pid: number;
  readonly stderr: () => string;
  /** Resolve once the stand-in's event loop has answered a line written after this call. */
  readonly turn: () => Promise<void>;
}

/** Start an idle Node process under `execArgv`, its inspector port moved to `port`, and resolve once it runs. */
export async function startStandIn(execArgv: readonly string[], port: number): Promise<StandIn> {
  const child: ChildProcess = spawn(process.execPath, [...execArgv, "-e", STAND_IN], {
    env: testProcessEnv({ ["NODE_OPTIONS"]: inspectorPortOptions(port) }),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  let stdout = "";
  let stderr = "";
  const pongCount = (): number => stdout.split(`${PONG}\n`).length - 1;
  const waiters = new Set<{ readonly after: number; readonly resolve: () => void }>();
  const ready = Promise.withResolvers<void>();
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
    if (stdout.includes("ready")) {
      ready.resolve();
    }
    for (const waiter of waiters) {
      if (pongCount() > waiter.after) {
        waiters.delete(waiter);
        waiter.resolve();
      }
    }
  });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.once("exit", () => {
    ready.reject(new Error(`the stand-in exited before it ran\n${stderr}`));
  });
  await ready.promise;
  const { pid } = child;
  if (pid === undefined) {
    throw new Error("the stand-in has no pid");
  }
  return {
    pid,
    stderr: () => stderr,
    turn: async (): Promise<void> => {
      const answered = Promise.withResolvers<void>();
      waiters.add({ after: pongCount(), resolve: answered.resolve });
      child.stdin?.write("ping\n");
      await answered.promise;
    },
    [Symbol.asyncDispose]: async (): Promise<void> => {
      child.kill("SIGKILL");
      await closed;
    },
  };
}
