import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import { z } from "zod";
import { workflowJobs } from "./_workflow-support.ts";

const FAKES = `
import { writeFileSync } from "node:fs";
const events = [];
process.on("exit", () => writeFileSync(process.env.PROOF_PATH, JSON.stringify(events)));
Object.defineProperty(process, "platform", { value: "win32" });
globalThis.fetch = async () => ({ ok: process.env.CASE !== "endpoint-failure" });
export const RUN_MARKER_ENV = "ORB_RUN_MARKER";
export const devMarkerPreload = () => "";
export const slowestModuleLines = () => [];
export function spawnFullPriorityChild(command) {
  events.push("spawn:" + command);
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  return { pid: command === "pnpm" ? 100 : 101, unref() {},
    wait() { events.push("wait:" + command); return command === "pnpm" && process.env.CASE === "endpoint-failure" ? Promise.resolve({ code: 1 }) : pending; },
    kill() { events.push("kill:" + command); finish({ code: 0 }); }
  };
}
export const inheritedProcessEnv = () => ({ ...process.env });
export async function launchProbeSession() { return { browser: {
  async newContext(options) {
    events.push("har:" + options.recordHar.mode + ":" + options.recordHar.content);
    return { async newPage() { return { on(event, callback) {
      if (event === "request") for (let i = 0; i < 171; i++) callback({ url: () => "http://localhost/module-" + i + ".js", resourceType: () => "script" });
    } }; }, async close() { events.push("close:context"); } };
  }, async close() { events.push("close:browser"); }
} }; }
export async function closeProbeSession(session) { await session.browser.close(); }
export async function awaitDevClientReady() {
  if (process.env.CASE === "readiness-failure") throw new Error("planted readiness failure");
}
`;

for (const scenario of ["ready", "readiness-failure", "endpoint-failure"] as const) {
  test(`contributor observations release only their sampler on ${scenario}`, ({ repoRoot, scratch }) => {
    const fake = join(scratch, "fakes.mjs");
    const entry = join(scratch, "startup.mjs");
    const proof = join(scratch, "proof.json");
    writeFileSync(fake, FAKES);
    const source = transpileModule(readFileSync(join(repoRoot, "scripts/ci/contributor-ready.ts"), "utf8"), {
      compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ESNext },
    }).outputText.replace(/from "(?:@orb\/tooling[^"]+|@playwright\/test)"/gu, `from ${JSON.stringify(pathToFileURL(fake).href)}`);
    writeFileSync(entry, source);
    const result = spawnSync(process.execPath, [entry], {
      encoding: "utf8",
      env: inheritedProcessEnv(
        Object.fromEntries([
          ["RUNNER_TEMP", scratch],
          ["PROOF_PATH", proof],
          ["CASE", scenario],
          ["HEALTHZ", "http://localhost/healthz"],
          ["DEV_ORIGIN", "http://localhost"],
        ]),
      ),
    });
    expect(result.status).toBe(scenario === "ready" ? 0 : 1);
    const events = z.array(z.string()).parse(JSON.parse(readFileSync(proof, "utf8")));
    expect(events).toEqual([
      "spawn:pnpm",
      "wait:pnpm",
      "spawn:pwsh",
      "wait:pwsh",
      ...(scenario === "endpoint-failure" ? [] : ["har:full:omit", "close:context", "close:browser"]),
      "kill:pwsh",
    ]);
    const pending = join(scratch, "contributor-pending.json");
    expect(existsSync(pending)).toBe(scenario === "readiness-failure");
    const rows = existsSync(pending)
      ? z.array(z.object({ path: z.string(), type: z.string(), ageMs: z.number() })).parse(JSON.parse(readFileSync(pending, "utf8")))
      : [];
    expect(rows.length).toBe(scenario === "readiness-failure" ? 171 : 0);
  });
}

for (const [scenario, status] of [
  ["no-record", 0],
  ["invalid-pid", 1],
  ["stopped", 0],
  ["foreign-listener", 1],
  ["bound-port", 1],
  ["unknown-ports", 1],
] as const) {
  test(`contributor teardown preserves the ${scenario} ownership boundary`, ({ repoRoot, scratch }) => {
    const fake = join(scratch, "stop-fakes.mjs");
    const entry = join(scratch, "stop.mjs");
    const proof = join(scratch, "proof.json");
    writeFileSync(
      fake,
      `
      import fs from 'node:fs';const events=[];
      process.on('exit',()=>fs.writeFileSync(process.env.PROOF_PATH,JSON.stringify(events)));
      export const inheritedProcessEnv=()=>({...process.env});
      export const setTimeout=()=>Promise.resolve();
      export const observeProcessGroup=pid=>({signal:signal=>events.push(['kill',pid,signal]),alive:()=>false});
      export async function sweepRunMarker(marker){events.push(['marker',marker]);return {};}
      export const describeRunMarkerSweep=()=>null;
      export const stackContext=(root)=>({root});
      export async function doDevDown(){events.push(['owned-down']);return process.env.CASE==='foreign-listener'?2:0;}
      export function listeningPids(){return process.env.CASE==='unknown-ports'?{kind:'refused',reason:'unknown'}:{kind:'resolved',value:new Map(process.env.CASE==='bound-port'?[[8788,77]]:[])};}
    `,
    );
    if (scenario !== "no-record") {
      writeFileSync(join(scratch, "contributor-dev.pid"), scenario === "invalid-pid" ? "0" : "100");
      writeFileSync(join(scratch, "contributor-dev.marker"), "owned-marker");
    }
    const source = transpileModule(readFileSync(join(repoRoot, "scripts/ci/contributor-stop.ts"), "utf8"), {
      compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ESNext },
    }).outputText.replace(/from "(?:@orb\/tooling[^"]+|node:timers\/promises)"/gu, `from ${JSON.stringify(pathToFileURL(fake).href)}`);
    writeFileSync(entry, source);
    const result = spawnSync(process.execPath, [entry], {
      encoding: "utf8",
      env: inheritedProcessEnv({
        ["RUNNER_TEMP"]: scratch,
        ["PROOF_PATH"]: proof,
        ["CASE"]: scenario,
        ["HEALTHZ"]: "http://localhost:8788/healthz",
        ["DEV_ORIGIN"]: "http://localhost:5173",
      }),
    });
    expect(result.status, result.stderr).toBe(status);
    const events = z.array(z.array(z.union([z.string(), z.number()]))).parse(JSON.parse(readFileSync(proof, "utf8")));
    expect(events).toEqual(
      scenario === "no-record" || scenario === "invalid-pid"
        ? []
        : [["kill", 100, "SIGTERM"], ["kill", 100, "SIGKILL"], ["marker", "owned-marker"], ["owned-down"]],
    );
  });
}

// The capture door: it must keep the assertions the workflow used to spell out, pass Snap's verdict through,
// and when its ceiling fires it must end the step by name — the child is never waited on past the bound.
const CAPTURE_FAKES = `
import { writeFileSync } from "node:fs";
const events = [];
const outcome = { code: Number(process.env.CHILD_CODE), signal: null, error: undefined };
let finishOverrun;
const overrun = new Promise((resolve) => { finishOverrun = resolve; });
process.on("exit", () => writeFileSync(process.env.PROOF_PATH, JSON.stringify(events)));
export const EXIT = { clean: 0, violations: 1, toolError: 2, misuse: 3 };
export const budget = () => Number(process.env.CEILING_MS);
export const loadKillMessage = (kill) => "ORB-LOAD-KILL: " + kill.what + " exceeded " + kill.budgetMs + "ms";
export const inheritedProcessEnv = () => ({ ...process.env });
export const slowestModuleLines = (log) => log.includes("vite:transform") ? ["transform 15386.5ms /src/features/user-admin/components/restart-server-control.tsx"] : [];
export const setTimeout = (_ms, value) => Promise.resolve(value);
export function spawnFullPriorityChild(command, args, options) {
  events.push("spawn:" + command + ":" + args.join(" ") + ":log=" + options.logPath);
  return { pid: 100, stdout: null, unref() { events.push("unref"); },
    wait() { return process.env.CASE === "overrun" ? overrun : Promise.resolve(outcome); }, kill() {}, killGroup() {} };
}
export function observeProcessGroup(pid) {
  events.push("observe:" + pid);
  return { platform: "linux", signal(signal) { events.push("signal:" + signal); if (signal === "SIGKILL") finishOverrun(outcome); }, signalRoot() {}, alive: () => false, rootAlive: () => false };
}
`;

const captureScript = (repoRoot: string, scratch: string): { readonly fake: string; readonly entry: string; readonly proof: string } => {
  const fake = join(scratch, "capture-fakes.mjs");
  const entry = join(scratch, "capture.mjs");
  const proof = join(scratch, "proof.json");
  writeFileSync(fake, CAPTURE_FAKES);
  writeFileSync(
    join(scratch, "contributor-dev.log"),
    "2026-12-03T17:21:22.303Z vite:transform 15386.50ms /src/features/user-admin/components/restart-server-control.tsx\n",
  );
  writeFileSync(join(scratch, "contributor-snap.log"), "NAV START /\nnav=OK\n");
  const source = transpileModule(readFileSync(join(repoRoot, "scripts/ci/contributor-capture.ts"), "utf8"), {
    compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ESNext },
  }).outputText.replace(/from "(?:@orb\/tooling[^"]+|node:timers\/promises)"/gu, `from ${JSON.stringify(pathToFileURL(fake).href)}`);
  writeFileSync(entry, source);
  return { fake, entry, proof };
};

const runCapture = (
  paths: { readonly entry: string; readonly proof: string },
  scratch: string,
  env: Readonly<Record<string, string>>,
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } =>
  spawnSync(process.execPath, [paths.entry], {
    encoding: "utf8",
    env: inheritedProcessEnv({ ["RUNNER_TEMP"]: scratch, ["PROOF_PATH"]: paths.proof, ["DEV_ORIGIN"]: "http://localhost:5173", ...env }),
  });

for (const [scenario, childCode] of [
  ["clean", 0],
  ["red", 1],
] as const) {
  test(`the bounded capture passes Snap's ${scenario} verdict through`, ({ repoRoot, scratch }) => {
    const paths = captureScript(repoRoot, scratch);
    const result = runCapture(paths, scratch, { ["CASE"]: "verdict", ["CHILD_CODE"]: String(childCode), ["CEILING_MS"]: "600000" });
    expect(result.status, result.stderr).toBe(childCode);
    const events = z.array(z.string()).parse(JSON.parse(readFileSync(paths.proof, "utf8")));
    // The argv the workflow used to spell out is the capture's contract: cold start against the live origin,
    // and the same assertions on the rendered Home surface.
    expect(events[0]).toContain("--cold-start --base http://localhost:5173 --map --aria --json --out contributor-home");
    expect(events).toEqual([expect.stringContaining("spawn:pnpm"), "observe:100"]);
    expect(result.stdout).toContain("CAPTURE wall=");
  });
}

test("the bounded capture ends by name at its ceiling instead of waiting for the child", ({ repoRoot, scratch }) => {
  const paths = captureScript(repoRoot, scratch);
  const result = runCapture(paths, scratch, { ["CASE"]: "overrun", ["CHILD_CODE"]: "0", ["CEILING_MS"]: "20" });
  expect(result.status, result.stderr).toBe(2);
  const events = z.array(z.string()).parse(JSON.parse(readFileSync(paths.proof, "utf8")));
  expect(events[0]).toContain("--cold-start --base http://localhost:5173 --map --aria --json --out contributor-home");
  expect(events).toEqual([expect.stringContaining("spawn:pnpm"), "observe:100", "signal:SIGTERM", "signal:SIGKILL", "unref"]);
  expect(result.stderr).toContain("ORB-LOAD-KILL: the contributor Home capture");
  expect(result.stderr).toContain("CAPTURE_OVERRUN wall=");
  expect(result.stderr).toContain("MODULE_EVIDENCE transform 15386.5ms /src/features/user-admin/components/restart-server-control.tsx");
  expect(result.stderr).toContain("SNAP_TAIL nav=OK");
  // The uploaded artifact and the job summary read the snap log, so the reason must land there too.
  expect(readFileSync(join(scratch, "contributor-snap.log"), "utf8")).toContain("CAPTURE_OVERRUN");
});

test("each dev step in the contributor job carries a step bound and runs its bounded door", ({ repoRoot }) => {
  const steps = workflowJobs(repoRoot, "contributor")["contributor"]?.steps ?? [];
  const ready = steps.find((step) => step.run?.includes("pnpm ci:contributor-ready"));
  const capture = steps.find((step) => step.run?.includes("pnpm ci:contributor-capture"));
  const captureRun = capture?.run ?? "";
  // Positive first: the step exists and runs the bounded door, so the negative below is about a real command.
  expect(captureRun).toContain("pnpm ci:contributor-capture");
  expect(ready?.run ?? "").toContain("pnpm ci:contributor-ready");
  expect(ready?.["timeout-minutes"]).toBeDefined();
  expect(capture?.["timeout-minutes"]).toBeDefined();
  // The raw invocation is what consumed a six-hour job cap once; the step must not spell it again.
  expect(captureRun).not.toContain("pnpm snap");
});
