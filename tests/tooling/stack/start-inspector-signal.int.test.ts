// The `pnpm start` and `pnpm share` supervisor keeps its inspector shut to a sandboxed sender on every platform. Each
// case starts the supervisor from the root `package.json` script line pnpm runs, with one preload added that holds the
// process before the stack CLI loads, so the case never builds or boots the app. Only the inspector's port moves,
// through NODE_OPTIONS, so concurrent runs never meet on Node's default port. `.github/workflows/contributor.yml` runs
// this file on Windows and macOS.
// @subject package.json
// @subject tooling/src/stack/ops/start.ts
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { SERVER_NODE_FLAGS } from "@orb/server/entry/node-flags";
import {
  DEBUG_SIGNAL_SENT,
  freeLoopbackPort,
  INSPECTOR_OPENED,
  inspectorPortOptions,
  loopbackListening,
  sendDebugSignalsFromSandbox,
  startStandIn,
} from "@orb/testkit/node/helpers";
import { expect, test } from "@orb/testkit/tooling";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";
import { z } from "zod";

const READY = "supervisor held";
// Runs before the stack CLI and never lets it load: the interval keeps the event loop alive, so the pending top-level
// await holds the process instead of ending it.
const HOLD = `setInterval(() => undefined, 60_000); process.stdout.write(${JSON.stringify(`${READY}\n`)}); await new Promise(() => undefined);`;
const NODE = "node";
const START_TIMEOUT_MS = 30_000;

// Node's own names for the two Windows refusals: SIGUSR1 is not a Windows signal, and `_debugProcess` fails opening
// the debug-handler mapping a process under `--disable-sigusr1` never creates.
const UNKNOWN_SIGNAL = "ERR_UNKNOWN_SIGNAL";
const NO_DEBUG_HANDLER_MAPPING = "OpenFileMappingW";

const SENDS_ANSWERED = {
  posix: {
    supervisor: { kill: DEBUG_SIGNAL_SENT, debugProcess: DEBUG_SIGNAL_SENT },
    control: { kill: DEBUG_SIGNAL_SENT, debugProcess: DEBUG_SIGNAL_SENT },
  },
  windows: {
    supervisor: { kill: UNKNOWN_SIGNAL, debugProcess: NO_DEBUG_HANDLER_MAPPING },
    control: { kill: UNKNOWN_SIGNAL, debugProcess: DEBUG_SIGNAL_SENT },
  },
} as const;

const SUPERVISOR_SCRIPTS = ["start", "share"] as const;

const rootScriptsSchema = z.object({ scripts: z.record(z.string(), z.string()) });

// The argv pnpm runs for a root script: a plain `node <options> <file> <args>` line, split on spaces.
function scriptArgv(repoRoot: string, name: (typeof SUPERVISOR_SCRIPTS)[number]): readonly string[] {
  const line = rootScriptsSchema.parse(JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"))).scripts[name];
  const [command, ...args] = line?.split(" ") ?? [];
  if (command !== NODE) {
    throw new Error(`test: the ${name} script does not start node: ${String(line)}`);
  }
  return args;
}

interface HeldSupervisor extends AsyncDisposable {
  readonly child: ChildProcess;
  readonly stderr: () => string;
}

async function holdSupervisor(repoRoot: string, args: readonly string[], inspectorPort: number): Promise<HeldSupervisor> {
  const child = spawn(process.execPath, [`--import=data:text/javascript,${encodeURIComponent(HOLD)}`, ...args], {
    cwd: repoRoot,
    env: testProcessEnv({ ["NODE_OPTIONS"]: inspectorPortOptions(inspectorPort) }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  await expect.poll(() => (child.exitCode === null ? stdout : `exited ${String(child.exitCode)}\n${stderr}`), { timeout: START_TIMEOUT_MS }).toContain(READY);
  return {
    child,
    stderr: () => stderr,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      child.kill("SIGKILL");
      await closed;
    },
  };
}

test.for(SUPERVISOR_SCRIPTS)("a sandboxed sender cannot open the pnpm %s supervisor's inspector", { tags: "slow" }, async (name, { repoRoot }) => {
  const args = scriptArgv(repoRoot, name);
  const supervisorInspector = await freeLoopbackPort();
  const controlInspector = await freeLoopbackPort();
  await using supervisor = await holdSupervisor(repoRoot, args, supervisorInspector);
  await using control = await startStandIn([], controlInspector);

  const sentToSupervisor = await sendDebugSignalsFromSandbox(supervisor.child.pid ?? 0);
  const sentToControl = await sendDebugSignalsFromSandbox(control.pid);
  // The control proves both observables on this platform: a process without the flags opens its inspector on the same
  // request.
  await expect.poll(() => control.stderr()).toMatch(INSPECTOR_OPENED);
  expect(await loopbackListening(controlInspector)).toBe(true);

  expect(supervisor.stderr()).not.toMatch(INSPECTOR_OPENED);
  expect(await loopbackListening(supervisorInspector)).toBe(false);
  expect(supervisor.child.exitCode).toBeNull();
  expect({ supervisor: sentToSupervisor, control: sentToControl }).toEqual(SENDS_ANSWERED[process.platform === "win32" ? "windows" : "posix"]);
  // The supervisor's options before its file are exactly the app's flags, so a flag added to their one home fails here.
  expect(args.slice(0, SERVER_NODE_FLAGS.length)).toEqual([...SERVER_NODE_FLAGS]);
});
