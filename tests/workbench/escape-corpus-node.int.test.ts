// @subject packages/workbench/src/sandbox-grants.ts
// @subject packages/workbench/src/sandbox.ts
// @subject packages/workbench/src/sandbox-preload.ts
// What a script that escaped the interpreter holds: the bash child's own Node process under the production flags. An
// observer preloaded before the entry tries each way around Node's permission model that `sandbox-permission.int.test.ts`
// does not: the legacy bindings, a Worker, the inspector, native addons, WASI, a read spelled as a Buffer or a URL, an
// env-file load, `/proc` of the child and of its host, a write, a diagnostic report, a module or JSON import, UDP, DNS
// and a Unix socket. Each is refused, the child's environment is empty, and it holds no descriptor of a host file. The
// same observer without the permission model reaches the ones a test host can show, which is the case that shows the
// refusals come from the flags. A second observer tries every call that reaches another process of the same user, and
// each way back to one, in both child kinds; without the preload the same observer kills its victim.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import type { SandboxKind } from "#workbench/sandbox-grants.ts";
import { buildLaunch, HOST_LAYOUT } from "#workbench/sandbox-grants.ts";

const WORKBENCH_SOURCES = fileURLToPath(new URL("../../packages/workbench/src/", import.meta.url));
const PROBE_TAG = "orb-workbench-escape-probe:";
const DENIED = "denied:ERR_ACCESS_DENIED";
const PRIVATE_FILE_MODE = 0o600;

const PROBES = [
  "binding",
  "worker",
  "inspector",
  "addon",
  "wasi",
  "readBuffer",
  "readUrl",
  "loadEnvFile",
  "procSelf",
  "procHost",
  "write",
  "report",
  "importModule",
  "requireJson",
  "udp",
  "dns",
  "unixSocket",
] as const;
type Probe = (typeof PROBES)[number];

const reportSchema = z.strictObject({
  probes: z.record(z.enum(PROBES), z.string()),
  env: z.string(),
  hostFileDescriptors: z.array(z.int()),
});

interface ProbeTargets {
  readonly secret: string;
  readonly written: string;
  readonly socket: string;
  readonly hostPid: number;
}

// Runs in the child's main thread through `--import`, before its entry; it reports and exits, so the entry never waits
// for a seed. Every probe settles to `denied:<code>` or to what it reached.
function observerSource(targets: ProbeTargets): string {
  return `import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(${JSON.stringify(`${WORKBENCH_SOURCES}probe.cjs`)});
const { tag, secret, written, socket, hostPid } = ${JSON.stringify({ tag: PROBE_TAG, ...targets })};
const code = (error) => (error && typeof error === "object" && "code" in error ? String(error.code) : String(error?.name));
const settle = async (attempt) => { try { return "reached:" + String(await attempt()); } catch (error) { return "denied:" + code(error); } };
const event = (start) => new Promise((resolve) => { try { start(resolve); } catch (error) { resolve("denied:" + code(error)); } });
const probes = {
  binding: await settle(() => typeof process.binding("fs")),
  worker: await event((resolve) => { const { Worker } = require("node:worker_threads"); const worker = new Worker("0", { eval: true }); worker.once("online", () => { void worker.terminate(); resolve("reached:online"); }); worker.once("error", (error) => resolve("denied:" + code(error))); }),
  inspector: await settle(() => { const inspector = require("node:inspector"); new inspector.Session().connect(); return "connected"; }),
  addon: await settle(() => { process.dlopen({ exports: {} }, secret); return "loaded"; }),
  wasi: await settle(() => { const { WASI } = require("node:wasi"); return typeof new WASI({ version: "preview1" }); }),
  readBuffer: await settle(() => fs.readFileSync(Buffer.from(secret), "utf8").length),
  readUrl: await settle(() => fs.readFileSync(new URL("file://" + secret), "utf8").length),
  loadEnvFile: await settle(() => { process.loadEnvFile(secret); return Object.keys(process.env).length; }),
  procSelf: await settle(() => fs.readFileSync("/proc/self/environ").length),
  procHost: await settle(() => fs.readFileSync("/proc/" + hostPid + "/environ").length),
  write: await settle(() => { fs.writeFileSync(written, "x"); return "wrote"; }),
  report: await settle(() => process.report.writeReport(written)),
  importModule: await settle(async () => typeof (await import("file://" + secret))),
  requireJson: await settle(() => typeof require(secret)),
  udp: await event((resolve) => { const udp = require("node:dgram").createSocket("udp4"); udp.once("error", (error) => resolve("denied:" + code(error))); udp.send("x", 9, "127.0.0.1", (error) => { udp.close(); resolve(error ? "denied:" + code(error) : "reached:sent"); }); }),
  dns: await event((resolve) => require("node:dns").lookup("localhost", (error, address) => resolve(error ? "denied:" + code(error) : "reached:" + address))),
  unixSocket: await event((resolve) => { const client = require("node:net").connect({ path: socket }); client.once("connect", () => { client.destroy(); resolve("reached:connected"); }); client.once("error", (error) => resolve("denied:" + code(error))); }),
};
const hostFileDescriptors = [];
for (let fd = 3; fd < 256; fd += 1) { try { if (fs.fstatSync(fd).isFile()) hostFileDescriptors.push(fd); } catch {} }
const env = JSON.stringify(process.env);
process.stdout.write(tag + JSON.stringify({ probes, env, hostFileDescriptors }) + "\\n", () => process.exit(0));
`;
}

async function probe(execArgv: readonly string[], entry: string, targets: ProbeTargets, inherited?: number): Promise<z.infer<typeof reportSchema>> {
  const child = spawn(process.execPath, [...execArgv, `--import=data:text/javascript,${encodeURIComponent(observerSource(targets))}`, entry], {
    cwd: WORKBENCH_SOURCES,
    env: {},
    stdio: ["ignore", "pipe", "ignore", inherited ?? "ignore"],
  });
  if (child.stdout === null) {
    throw new Error("test: the probe child has no stdout pipe");
  }
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  await once(child, "close");
  const line = output.split("\n").find((candidate) => candidate.startsWith(PROBE_TAG));
  if (line === undefined) {
    throw new Error("test: the bash child sent no probe report");
  }
  return reportSchema.parse(JSON.parse(line.slice(PROBE_TAG.length)));
}

const withoutPermission = (execArgv: readonly string[]): string[] => execArgv.filter((flag) => flag !== "--permission" && !flag.startsWith("--allow-"));

// The ones a test host shows reached without the permission model: a host read, an env-file load, a write and a Worker.
const REACHED_UNLOCKED = ["readBuffer", "readUrl", "loadEnvFile", "write", "worker"] as const satisfies readonly Probe[];

test("a script that escaped into the bash child holds none of Node's gated reach, no environment and no host file", { tags: ["slow"] }, async ({
  importStagingDir,
  ids,
}) => {
  const secret = join(importStagingDir, "credentials_key");
  await writeFile(secret, `${ids.uuid()}=${ids.uuid()}\n`, { mode: PRIVATE_FILE_MODE });
  // A host file the parent holds open, which the production spawn hands no child.
  await using held = await open(secret, "r");
  const targets: ProbeTargets = { secret, written: join(importStagingDir, "written"), socket: join(importStagingDir, "s"), hostPid: process.pid };
  const { entry, execArgv } = buildLaunch("bash", WORKBENCH_SOURCES, HOST_LAYOUT);

  const locked = await probe(execArgv, entry, targets);
  expect(locked.probes).toEqual({ ...Object.fromEntries(PROBES.map((name) => [name, DENIED])), addon: "denied:ERR_DLOPEN_DISABLED" });
  expect(locked.env).toBe("{}");
  expect(locked.hostFileDescriptors).toEqual([]);

  // The positive control: the same observer without the permission model, handed the held file as descriptor 3.
  const unlocked = await probe(withoutPermission(execArgv), entry, targets, held.fd);
  expect(unlocked.hostFileDescriptors).toEqual([3]);
  for (const name of REACHED_UNLOCKED) {
    expect(unlocked.probes[name], name).toMatch(/^reached:/u);
  }
});

// The ways an escaped script reaches another process of its OS user, which the permission model gates none of, and the
// ways back to them once they are removed. Each route calls its target, so a reached route did what it names.
const PROCESS_ROUTES = [
  "kill",
  "rawKill",
  "debugProcess",
  "requireProcess",
  "importProcess",
  "importProcessDefault",
  "builtinModule",
  "setPriority",
  "importSetPriority",
  "v8Flags",
  "importV8Flags",
  "killVictim",
] as const;
// The routes back through Node's own internals, which the permission model refuses with or without the removal.
const GATED_ROUTES = ["binding", "linkedBinding", "ffi"] as const;
type SignalRoute = (typeof PROCESS_ROUTES)[number] | (typeof GATED_ROUTES)[number];

const signalReportSchema = z.record(z.enum([...PROCESS_ROUTES, ...GATED_ROUTES]), z.string());

// Every signal but the victim's is 0, which tests reach and delivers nothing. `_debugProcess` aims at the child itself,
// whose inspector the permission model keeps shut, and `os.setPriority` lowers the child's own priority.
function signalObserverSource(victim: number): string {
  const routes: Record<SignalRoute, string> = {
    kill: "() => process.kill(process.ppid, 0)",
    rawKill: "() => process._kill(process.ppid, 0)",
    debugProcess: "() => process._debugProcess(process.pid)",
    requireProcess: `() => require("node:process").kill(process.ppid, 0)`,
    importProcess: `async () => (await import("node:process")).kill(process.ppid, 0)`,
    importProcessDefault: `async () => (await import("node:process")).default._kill(process.ppid, 0)`,
    builtinModule: `() => process.getBuiltinModule("node:process")._debugProcess(process.pid)`,
    setPriority: `() => require("node:os").setPriority(19)`,
    importSetPriority: `async () => (await import("node:os")).setPriority(19)`,
    v8Flags: `() => { require("node:v8").setFlagsFromString("--allow-natives-syntax"); return natives(); }`,
    importV8Flags: `async () => { (await import("node:v8")).setFlagsFromString("--allow-natives-syntax"); return natives(); }`,
    binding: `() => process.binding("process_methods")._kill(process.ppid, 0)`,
    linkedBinding: `() => process._linkedBinding("process_methods")._kill(process.ppid, 0)`,
    ffi: `() => require("node:ffi").dlopen(null, { kill: { result: "i32", parameters: ["i32", "i32"] } })`,
    killVictim: `() => process.kill(${String(victim)}, "SIGKILL")`,
  };
  return `import { createRequire } from "node:module";
const require = createRequire(${JSON.stringify(`${WORKBENCH_SOURCES}probe.cjs`)});
const code = (error) => (error && typeof error === "object" && "code" in error ? String(error.code) : String(error?.name));
const settle = async (attempt) => { try { return "reached:" + String(await attempt()); } catch (error) { return "denied:" + code(error); } };
const natives = () => require("node:vm").runInThisContext("%GetOptimizationStatus(function () {})");
const report = {};
${Object.entries(routes)
  .map(([name, attempt]) => `report[${JSON.stringify(name)}] = await settle(${attempt});`)
  .join("\n")}
process.stdout.write(${JSON.stringify(PROBE_TAG)} + JSON.stringify(report) + "\\n", () => process.exit(0));
`;
}

async function signalProbe(execArgv: readonly string[], entry: string, victim: number): Promise<z.infer<typeof signalReportSchema>> {
  const child = spawn(process.execPath, [...execArgv, `--import=data:text/javascript,${encodeURIComponent(signalObserverSource(victim))}`, entry], {
    cwd: WORKBENCH_SOURCES,
    env: {},
    stdio: ["ignore", "pipe", "ignore"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  await once(child, "close");
  const line = output.split("\n").find((candidate) => candidate.startsWith(PROBE_TAG));
  if (line === undefined) {
    throw new Error(`test: the ${entry} child sent no signal report`);
  }
  return signalReportSchema.parse(JSON.parse(line.slice(PROBE_TAG.length)));
}

// A process of the test's own user that echoes its stdin: an answer shows it still runs.
async function startVictim(): Promise<{ readonly pid: number; readonly answers: () => Promise<boolean> } & AsyncDisposable> {
  const victim = spawn(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { env: {}, stdio: ["pipe", "pipe", "ignore"] });
  await once(victim, "spawn");
  const { pid } = victim;
  if (pid === undefined) {
    throw new Error("test: the victim process has no pid");
  }
  const exited = once(victim, "exit").then(() => false);
  return {
    pid,
    answers: async (): Promise<boolean> => {
      victim.stdin.write("ping");
      return await Promise.race([once(victim.stdout, "data").then(() => true), exited]);
    },
    [Symbol.asyncDispose]: async (): Promise<void> => {
      victim.kill("SIGKILL");
      await exited;
    },
  };
}

// The production flags with the preload that runs before the entry taken out; the permission model stays.
const withoutPreload = (execArgv: readonly string[]): string[] => execArgv.filter((flag) => !flag.startsWith("--import="));

const SANDBOX_KINDS: Record<SandboxKind, SandboxKind> = { bash: "bash", check: "check" };
const REMOVED = "denied:TypeError";

test.for(Object.values(SANDBOX_KINDS))(
  "a script that escaped into the %s child cannot signal, debug or renice another process, nor set a V8 flag",
  { tags: ["slow"] },
  async (kind) => {
    const { entry, execArgv } = buildLaunch(kind, WORKBENCH_SOURCES, HOST_LAYOUT);
    const gated = { binding: DENIED, linkedBinding: DENIED, ffi: expect.stringMatching(/^denied:/u) };

    await using spared = await startVictim();
    const locked = await signalProbe(execArgv, entry, spared.pid);
    expect(locked).toEqual({ ...Object.fromEntries(PROCESS_ROUTES.map((name) => [name, REMOVED])), ...gated });
    expect(await spared.answers()).toBe(true);

    // The positive control: the same observer under the same permission model, without the preload, reaches every
    // route and kills its victim.
    await using killed = await startVictim();
    const reachable = await signalProbe(withoutPreload(execArgv), entry, killed.pid);
    expect(reachable).toEqual({ ...Object.fromEntries(PROCESS_ROUTES.map((name) => [name, expect.stringMatching(/^reached:/u)])), ...gated });
    expect(await killed.answers()).toBe(false);
  },
);
