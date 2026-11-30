// The calls a script that escaped into a sandboxed Node process makes to reach another process of its OS user, which
// Node's permission model gates none of, and each way back to them once a preload removes them. The workbench children
// and the plugin broker each start under their own copy of that preload, so both escape corpora run these routes and a
// route one copy misses fails its corpus.
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { z } from "zod";

/** The routes the preload removes. Each one calls its target, so a reached route did what it names. */
export const PROCESS_ROUTES = [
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

/** The routes back through Node's own internals, which the permission model refuses with or without the preload. */
const GATED_ROUTES = ["binding", "linkedBinding", "ffi"] as const;
type SignalRoute = (typeof PROCESS_ROUTES)[number] | (typeof GATED_ROUTES)[number];

/** Each route's outcome: `reached:` and what it returned, or `denied:` and the error's code or name. */
export const signalReportSchema = z.record(z.enum([...PROCESS_ROUTES, ...GATED_ROUTES]), z.string());

/** The outcome of a route the preload removed: the call is gone, so calling it throws a TypeError. */
export const SIGNAL_ROUTE_REMOVED = "denied:TypeError";

/** Module source that defines `signalReport()`, an async function returning every route's outcome. `requireFrom` is a
 *  file path inside the process's read grants that `createRequire` resolves builtins from; it is never read.
 *
 *  @remarks
 *  Every signal but the victim's is 0, which tests reach and delivers nothing. `_debugProcess` aims at the process
 *  itself, whose inspector the permission model keeps shut, and `os.setPriority` lowers its own priority. */
export function signalRoutesSource(victim: number, requireFrom: string): string {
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
const require = createRequire(${JSON.stringify(requireFrom)});
const code = (error) => (error && typeof error === "object" && "code" in error ? String(error.code) : String(error?.name));
const settle = async (attempt) => { try { return "reached:" + String(await attempt()); } catch (error) { return "denied:" + code(error); } };
const natives = () => require("node:vm").runInThisContext("%GetOptimizationStatus(function () {})");
async function signalReport() {
  const report = {};
${Object.entries(routes)
  .map(([name, attempt]) => `  report[${JSON.stringify(name)}] = await settle(${attempt});`)
  .join("\n")}
  return report;
}
`;
}

/** A process of the test's own user that echoes its stdin: an answer shows it still runs. */
export async function startVictim(): Promise<{ readonly pid: number; readonly answers: () => Promise<boolean> } & AsyncDisposable> {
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

/** The production flags with every `--import` preload taken out; the permission model stays. */
export const withoutPreload = (execArgv: readonly string[]): string[] => execArgv.filter((flag) => !flag.startsWith("--import="));
