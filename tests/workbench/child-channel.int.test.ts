// @subject packages/workbench/src/run.ts
// @subject packages/workbench/src/sandbox.ts
// @subject packages/workbench/src/frames.ts
// A bash child that a script has taken over can say anything on its channel to the host. Each case starts the real
// bash child under the production flags with a hostile observer preloaded before its entry, then lets the production
// host half supervise it: a Node-internal message, bytes that do not deserialize, a frame past the cap, a second host
// command while one is open, a host command after the finished frame, and a defense layer below full protection
// each end that child's run with a named stop, and the host keeps serving the next run.
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AgentVerdict } from "@orb/contracts/identity";
import { userIdSchema } from "@orb/contracts/identity";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { WorkbenchRefusal, WorkbenchRunResult } from "@orb/workbench";
import { runWorkbench } from "@orb/workbench";
import { CHILD_FRAME_BYTES_MAX } from "#workbench/limits.ts";
import { superviseBashChild } from "#workbench/run.ts";
import { spawnSandbox } from "#workbench/sandbox.ts";
import { buildLaunch, HOST_LAYOUT } from "#workbench/sandbox-grants.ts";

const WORKBENCH_SOURCES = fileURLToPath(new URL("../../packages/workbench/src/", import.meta.url));
const FRAMES = pathToFileURL(fileURLToPath(new URL("../../packages/workbench/src/frames.ts", import.meta.url))).href;
const AGENT = userIdSchema.parse(createSeededIds().uuid());
const DEADLINE_MS = 20_000;

type Seed = Parameters<typeof superviseBashChild>[1];
type Host = Parameters<typeof superviseBashChild>[2];

const noHistory = (): Promise<never> => Promise.reject(new Error("this case keeps no history"));

const seed: Seed = { kind: "seed", work: [], mounts: { sdk: [], skills: [], examples: [] }, script: "echo honest", interpreterTimeMs: DEADLINE_MS };

// Each observer runs in the child before its entry, with the child's own grants: it reads the production framing
// module and writes raw bytes to the stdout the host reads frames from.
const HOSTILE = {
  "a Node-internal IPC message": `const { encodeFrame } = await import(${JSON.stringify(FRAMES)});
process.send?.({ cmd: "NODE_HANDLE_ACK" });
process.stdout.write(encodeFrame({ cmd: "NODE_HANDLE_ACK" }));`,
  "bytes that do not deserialize": "process.stdout.write(new Uint8Array([0, 0, 0, 3, 255, 254, 253]));",
  "a frame past the cap": "process.stdout.write(new Uint8Array([255, 255, 255, 255]));",
  "a second host command while one is open": `const { encodeFrame } = await import(${JSON.stringify(FRAMES)});
const request = (id) => encodeFrame({ kind: "host-command", id, command: "check", args: [], files: [] });
process.stdout.write(request(0));
process.stdout.write(request(1));`,
  "a host command after the finished frame": `const { encodeFrame } = await import(${JSON.stringify(FRAMES)});
process.stdout.write(encodeFrame({ kind: "finished", stdout: "", stderr: "", exitCode: 0, readWork: false, written: [], removed: [] }));
process.stdout.write(encodeFrame({ kind: "host-command", id: 0, command: "js", args: [], source: "1" }));`,
} as const;

function hostileHost(granted: string[]): Host {
  return {
    principal: AGENT,
    // The first command's grant check never answers, so it stays open when the second arrives.
    grants: (_principal, action): Promise<AgentVerdict> => {
      granted.push(action);
      return new Promise<AgentVerdict>(() => undefined);
    },
    // The agent's human holds no global action; these cases propose nothing.
    reach: () => Promise.resolve(new Set()),
    runGuestScript: () => Promise.reject(new Error("this case runs no guest script")),
    git: { commit: noHistory, log: noHistory, branch: noHistory, checkout: noHistory },
    // The session's output log is the server's; an honest run records its output and reads no earlier one.
    output: { previous: () => Promise.resolve(undefined), record: () => Promise.resolve(createSeededIds().typeId(ID_PREFIX.buddyBuildLog)), read: noHistory },
    plugin: { trial: noHistory, log: noHistory },
    mounts: { sdk: new Map(), skills: new Map(), examples: new Map() },
    // A hostile child's refused frames are no host fault; nothing here reaches one.
    logFault: () => undefined,
    // No caller gives up on these runs; each ends at its own deadline or frame.
    signal: new AbortController().signal,
  };
}

function preloaded(source: string): ReturnType<typeof spawnSandbox> {
  const launch = buildLaunch("bash", WORKBENCH_SOURCES, HOST_LAYOUT);
  return spawnSandbox({ entry: launch.entry, execArgv: [...launch.execArgv, `--import=data:text/javascript,${encodeURIComponent(source)}`] });
}

async function honestRunStillFinishes(): Promise<void> {
  const result = await runWorkbench({ ...hostileHost([]), grants: () => Promise.resolve({ allowed: true }), work: new Map(), script: "echo served" });
  expect(result).toMatchObject({ kind: "finished", stdout: "served\n", exitCode: 0 });
}

// The finer code a crashed stop carries.
type Crash = Extract<WorkbenchRunResult, { readonly limit: "crashed" }>["cause"];

// Each row names the grant checks the host may reach: the open-request case reaches the first command's check and no
// other, and every other case reaches none.
test.for([
  ["a Node-internal IPC message", "malformed-message", "the bash child sent a malformed message", 0],
  ["bytes that do not deserialize", "broken-framing", "the bash child broke the message framing: a frame does not deserialize", 0],
  [
    "a frame past the cap",
    "broken-framing",
    `the bash child broke the message framing: a frame of 4294967295 bytes passes the ${String(CHILD_FRAME_BYTES_MAX)} byte limit`,
    0,
  ],
  ["a second host command while one is open", "overlapping-command", "the bash child sent a host command while another was open", 1],
  ["a host command after the finished frame", "message-after-finish", "the bash child sent a message after it finished", 0],
] as const satisfies readonly (readonly [keyof typeof HOSTILE, Crash, string, number])[])(
  "%s ends only its own run",
  { tags: ["slow"] },
  async ([mode, cause, detail, reached]) => {
    const granted: string[] = [];
    const result = await superviseBashChild(preloaded(HOSTILE[mode]), seed, hostileHost(granted), DEADLINE_MS);
    expect(result).toEqual({ kind: "stopped", limit: "crashed", cause, detail });
    expect(granted).toHaveLength(reached);
    await honestRunStillFinishes();
  },
);

test("a message after the finished frame is the run's own stop, and the port hears it", { tags: ["slow"] }, async () => {
  const stops: WorkbenchRefusal[] = [];
  const host: Host = { ...hostileHost([]), onRefusal: (entry) => stops.push(entry) };
  const result = await superviseBashChild(preloaded(HOSTILE["a host command after the finished frame"]), seed, host, DEADLINE_MS);
  expect(result).toEqual({ kind: "stopped", limit: "crashed", cause: "message-after-finish", detail: "the bash child sent a message after it finished" });
  // The port's contract is the run's own stop, so this crash is recorded like every other end.
  expect(stops).toStrictEqual([{ command: null, code: "crashed:message-after-finish", detail: "the bash child sent a message after it finished" }]);
});

test("a defense layer below full protection refuses the script before it runs", { tags: ["slow"] }, async () => {
  // Without module.registerHooks, as on an older Node, just-bash cannot deny builtin imports per context and reports
  // best-effort protection.
  const degrade = 'import module from "node:module"; delete module.registerHooks; module.syncBuiltinESMExports();';
  const result = await superviseBashChild(preloaded(degrade), seed, hostileHost([]), DEADLINE_MS);
  expect(result).toMatchObject({ kind: "stopped", limit: "unprotected", detail: expect.stringContaining("just-bash reports best-effort defense") });
  // Positive control: the same supervision over an undegraded child runs the script.
  expect(await superviseBashChild(preloaded("export {};"), seed, hostileHost([]), DEADLINE_MS)).toMatchObject({ kind: "finished", stdout: "honest\n" });
});
