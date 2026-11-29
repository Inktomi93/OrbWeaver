// The booted app's inspector stays shut to a sandboxed sender on every platform, and the entry refuses to boot
// without the Node flags that keep it shut. The app boots from the real entry under the argv every launcher writes;
// only the inspector's port moves, through NODE_OPTIONS, so concurrent runs never meet on Node's default port.
// `.github/workflows/contributor.yml` runs this file on Windows and macOS, `ci.yml` on Linux.
// @subject packages/server/src/entry/index.ts
// @subject packages/server/src/entry/node-flags.ts
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { AUTH_MODE_KEY } from "@orb/contracts/identity";
import { SERVER_NODE_FLAGS } from "@orb/server/entry/node-flags";
import { expect, test } from "@orb/testkit/node";
import {
  DEBUG_SIGNAL_SENT,
  freeLoopbackPort,
  INSPECTOR_OPENED,
  inspectorPortOptions,
  loopbackListening,
  sendDebugSignalsFromSandbox,
  startStandIn,
} from "@orb/testkit/node/helpers";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";

const ENTRY = fileURLToPath(new URL("../../../packages/server/src/entry/index.ts", import.meta.url));
const LISTENING = '"msg":"boot: listening — healthz live"';
const EXIT_BOOT_FAILURE = 1;
const OK = 200;
const BOOT_TIMEOUT_MS = 60_000;
const REFUSAL_TIMEOUT_MS = 4000;

// Node's own names for the two Windows refusals: SIGUSR1 is not a Windows signal, and `_debugProcess` fails opening
// the debug-handler mapping a process under `--disable-sigusr1` never creates.
const UNKNOWN_SIGNAL = "ERR_UNKNOWN_SIGNAL";
const NO_DEBUG_HANDLER_MAPPING = "OpenFileMappingW";

// What each send answered. On POSIX the permission model lets both through, so the flags are what keep the app shut.
// On Windows `_debugProcess` reaches a process without the flags and finds no handler in the app.
const SENDS_ANSWERED = {
  posix: {
    app: { kill: DEBUG_SIGNAL_SENT, debugProcess: DEBUG_SIGNAL_SENT },
    control: { kill: DEBUG_SIGNAL_SENT, debugProcess: DEBUG_SIGNAL_SENT },
  },
  windows: {
    app: { kill: UNKNOWN_SIGNAL, debugProcess: NO_DEBUG_HANDLER_MAPPING },
    control: { kill: UNKNOWN_SIGNAL, debugProcess: DEBUG_SIGNAL_SENT },
  },
} as const;

interface BootedApp extends AsyncDisposable {
  readonly child: ChildProcess;
  readonly port: number;
  readonly output: () => string;
}

function entryEnv(dataDir: string, port: number, inspectorPort: number): NodeJS.ProcessEnv {
  return testProcessEnv({
    ["NODE_OPTIONS"]: inspectorPortOptions(inspectorPort),
    ["DATA_DIR"]: dataDir,
    ["PORT"]: String(port),
    [AUTH_MODE_KEY]: "single-user",
    ["LOCAL_LIGHT_PREFETCH"]: "off",
    ["CORPUS_AUTOINDEX"]: "false",
    ["EGRESS_FIREWALL"]: "false",
    ["LOG_LEVEL"]: "info",
  });
}

function spawnEntry(args: readonly string[], env: NodeJS.ProcessEnv): { readonly child: ChildProcess; readonly output: () => string } {
  const child = spawn(process.execPath, [...args, ENTRY], { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const capture = (chunk: Buffer): void => {
    output += chunk.toString();
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  return { child, output: () => output };
}

// Boot the real entry with the flags every launcher passes, and resolve once it listens.
async function bootApp(dataDir: string, inspectorPort: number): Promise<BootedApp> {
  const port = await freeLoopbackPort();
  const { child, output } = spawnEntry(SERVER_NODE_FLAGS, entryEnv(dataDir, port, inspectorPort));
  const closed = once(child, "close");
  const stop = async (): Promise<void> => {
    child.kill("SIGKILL");
    await closed;
  };
  try {
    await expect.poll(() => (child.exitCode === null ? output() : `exited ${child.exitCode}\n${output()}`), { timeout: BOOT_TIMEOUT_MS }).toContain(LISTENING);
  } catch (error) {
    await stop();
    throw error;
  }
  return { child, port, output, [Symbol.asyncDispose]: stop };
}

test("a sandboxed sender cannot open the booted app's inspector by SIGUSR1 or _debugProcess", { tags: "slow" }, async ({ importStagingDir }) => {
  const appInspector = await freeLoopbackPort();
  const controlInspector = await freeLoopbackPort();
  await using app = await bootApp(importStagingDir, appInspector);
  await using control = await startStandIn([], controlInspector);
  expect(await loopbackListening(appInspector)).toBe(false);

  const sentToApp = await sendDebugSignalsFromSandbox(app.child.pid ?? 0);
  const sentToControl = await sendDebugSignalsFromSandbox(control.pid);
  // The control proves both observables on this platform: a process without the flags opens its inspector on the
  // same request.
  await expect.poll(() => control.stderr()).toMatch(INSPECTOR_OPENED);
  expect(await loopbackListening(controlInspector)).toBe(true);
  // A request the app answers after the sends: its event loop has run every callback the signal queued.
  const health = await fetch(`http://127.0.0.1:${app.port}/healthz`);
  expect(health.status).toBe(OK);

  expect(app.output()).not.toMatch(INSPECTOR_OPENED);
  expect(await loopbackListening(appInspector)).toBe(false);
  expect(app.child.exitCode).toBeNull();
  expect({ app: sentToApp, control: sentToControl }).toEqual(SENDS_ANSWERED[process.platform === "win32" ? "windows" : "posix"]);
});

test("the entry refuses to boot without the Node flags, before it loads the app", async ({ importStagingDir }) => {
  const { child, output } = spawnEntry([], entryEnv(importStagingDir, await freeLoopbackPort(), await freeLoopbackPort()));
  const closed = once(child, "close");
  try {
    // An entry that boots instead ends this wait listening, and the exit code below names the failure.
    await expect.poll(() => child.exitCode !== null || output().includes(LISTENING), { timeout: REFUSAL_TIMEOUT_MS }).toBe(true);
    expect(child.exitCode).toBe(EXIT_BOOT_FAILURE);
    for (const flag of SERVER_NODE_FLAGS) {
      expect(output()).toContain(flag);
    }
    expect(output()).not.toContain(LISTENING);
  } finally {
    child.kill("SIGKILL");
    await closed;
  }
});
