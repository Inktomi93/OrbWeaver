import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { awaitDevClientReady, devMarkerPreload, slowestModuleLines } from "@orb/tooling/dev";
import { closeProbeSession, launchProbeSession } from "@orb/tooling/floor/browser/browser";
import type { FullPriorityChild } from "@orb/tooling/floor/process/proc";
import { spawnFullPriorityChild } from "@orb/tooling/floor/process/proc";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";
import { RUN_MARKER_ENV } from "@orb/tooling/floor/process/run-marker";
import type { Request } from "@playwright/test";

const HEALTH_PROBE_TIMEOUT_MS = 5000;
const STARTUP_TIMEOUT_MS = 600_000;
const POLL_INTERVAL_MS = 1000;
const MODULE_EVIDENCE_COUNT = 5;
const { RUNNER_TEMP, HEALTHZ, DEV_ORIGIN } = inheritedProcessEnv();
if (RUNNER_TEMP === undefined || HEALTHZ === undefined || DEV_ORIGIN === undefined) {
  throw new Error("Contributor CI requires RUNNER_TEMP, HEALTHZ and DEV_ORIGIN");
}
const DEV_LOG = join(RUNNER_TEMP, "contributor-dev.log");
const preload = join(RUNNER_TEMP, "contributor-marker.mjs");
writeFileSync(preload, devMarkerPreload(join(RUNNER_TEMP, "contributor-dev.marker"), pathToFileURL(resolve("tooling/src/floor/process/run-marker.ts")).href));
// The native dev proof owns its marker, not a surrounding tool's inherited run.
const { [RUN_MARKER_ENV]: _inheritedMarker, ...childEnv } = inheritedProcessEnv();
childEnv["DEBUG"] = [childEnv["DEBUG"], "vite:load,vite:transform"].filter(Boolean).join(",");
childEnv["NODE_OPTIONS"] = [childEnv["NODE_OPTIONS"], `--import=${pathToFileURL(preload).href}`].filter(Boolean).join(" ");
// The existing spawn door resolves pnpm's .cmd shim on Windows through cross-spawn.
const child = spawnFullPriorityChild("pnpm", ["dev"], {
  detached: process.platform !== "win32",
  env: childEnv,
  logPath: DEV_LOG,
});
const state = { exited: false };
child.wait().then(
  (exit) => {
    state.exited = true;
    console.error("pnpm dev exited", exit);
  },
  (error: Error) => {
    state.exited = true;
    console.error("pnpm dev supervision failed", error);
  },
);
if (child.pid === undefined) {
  throw new Error("pnpm dev could not spawn");
}
writeFileSync(join(RUNNER_TEMP, "contributor-dev.pid"), String(child.pid));
child.unref();
const ready = async (url: string): Promise<boolean> => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS) })).ok;
  } catch {
    return false;
  }
};
// An overrun must name what spent the time. The dev log is the dev server's own record of it, and without
// this the only thing a reader gets is an anonymous deadline hours after the fact.
const reportSlowestModules = (when: string): void => {
  if (!existsSync(DEV_LOG)) {
    console.error("MODULE_EVIDENCE none: no dev log at", DEV_LOG);
    return;
  }
  const lines = slowestModuleLines(readFileSync(DEV_LOG, "utf8"), MODULE_EVIDENCE_COUNT);
  if (lines.length === 0) {
    console.error("MODULE_EVIDENCE none: no vite:load/vite:transform lines in", DEV_LOG);
    return;
  }
  console.error(`MODULE_EVIDENCE ${when}; slowest modules first:`);
  for (const line of lines) {
    console.error("MODULE_EVIDENCE", line);
  }
};
const startedAt = Date.now();
// Every platform samples memory and the dev tree's CPU across the budget: an overrun can be CPU starvation, swap or a
// slow module, and only a sample taken during it tells them apart.
const RESOURCE_SAMPLES = 44;
const RESOURCE_LOG = join(RUNNER_TEMP, "contributor-resources.log");
let sampler: FullPriorityChild;
if (process.platform === "win32") {
  const script = join(RUNNER_TEMP, "contributor-resources.ps1");
  writeFileSync(
    script,
    `
$ErrorActionPreference = "Stop"
for ($sample = 0; $sample -lt ${String(RESOURCE_SAMPLES)}; $sample++) {
  $memory = Get-CimInstance Win32_OperatingSystem
  $processes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='chrome.exe' OR Name='tsgo.exe'" |
    Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,KernelModeTime,UserModeTime,ThreadCount)
  [ordered]@{ atUtc = [DateTime]::UtcNow.ToString("o"); freePhysicalKiB = $memory.FreePhysicalMemory;
    totalPhysicalKiB = $memory.TotalVisibleMemorySize; processes = $processes } | ConvertTo-Json -Depth 5 -Compress
  Start-Sleep -Seconds 15
}
`,
  );
  sampler = spawnFullPriorityChild("pwsh", ["-NoProfile", "-NonInteractive", "-File", script], { logPath: RESOURCE_LOG });
} else {
  // `ps` rows carry the parent pid and the command line, so the vite, server and checker children tell apart; every
  // dev child runs a binary or script under this checkout, and the probe browser is Playwright's headless shell.
  // macOS reports swap through sysctl and vm_stat; Linux through /proc/meminfo.
  const script = join(RUNNER_TEMP, "contributor-resources.sh");
  writeFileSync(
    script,
    `
for sample in $(seq 1 ${String(RESOURCE_SAMPLES)}); do
  echo "SAMPLE $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  ps -A -o pid=,ppid=,rss=,pcpu=,time=,args= | grep -F -e "$PWD" -e headless_shell | grep -v grep | cut -c1-400
  if command -v vm_stat >/dev/null 2>&1; then
    sysctl vm.swapusage
    vm_stat | grep -E 'Pages free|Pageouts|Swapouts|compressor'
  else
    grep -E 'MemAvailable|SwapTotal|SwapFree' /proc/meminfo
  fi
  sleep 15
done
`,
  );
  sampler = spawnFullPriorityChild("sh", [script], { logPath: RESOURCE_LOG });
}
const samplerExit = sampler.wait();
try {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (!((await ready(HEALTHZ)) && (await ready(DEV_ORIGIN)))) {
    if (state.exited) {
      throw new Error("pnpm dev exited before both endpoints answered");
    }
    if (Date.now() >= deadline) {
      reportSlowestModules("the readiness budget fired");
      throw new Error("server and Vite readiness timed out");
    }
    await sleep(POLL_INTERVAL_MS);
  }
  // The origin answers only after `devPreparation` drained the authenticated graph (proven by
  // tests/tooling/vite-dev-preparation.int.test.ts), so this line's number IS the graph preparation.
  console.log(`READY server ${HEALTHZ} Vite ${DEV_ORIGIN} after ${String(Date.now() - startedAt)} ms`);
  // A fresh Vite checkout must finish its cold module transforms before Snap's bounded navigation.
  const session = await launchProbeSession({
    headless: true,
    viewport: { width: 1280, height: 720 },
    colorScheme: null,
    reducedMotion: false,
    localStorage: [],
  });
  const browser = session.browser;
  try {
    const context = await browser.newContext({
      recordHar: { path: join(RUNNER_TEMP, "contributor-startup.har"), mode: "full", content: "omit" },
    });
    try {
      const page = await context.newPage();
      page.on("pageerror", (error) => console.error("CLIENT_ERROR", error.message));
      const pending = new Map<Request, number>();
      page.on("request", (request) => pending.set(request, Date.now()));
      page.on("requestfinished", (request) => pending.delete(request));
      page.on("requestfailed", (request) => {
        pending.delete(request);
        console.error("CLIENT_REQUEST_FAILED", new URL(request.url()).pathname, request.failure()?.errorText);
      });
      try {
        await awaitDevClientReady(page, DEV_ORIGIN, deadline - Date.now());
      } catch (error) {
        const observations = [...pending].map(([request, since]) => ({
          path: new URL(request.url()).pathname,
          type: request.resourceType(),
          ageMs: Date.now() - since,
        }));
        writeFileSync(join(RUNNER_TEMP, "contributor-pending.json"), JSON.stringify(observations, null, 2));
        console.error("CLIENT_PENDING_COUNT", observations.length);
        reportSlowestModules("the client settle fired with requests still pending");
        throw error;
      }
      console.log("READY client mounted without degraded readiness");
    } finally {
      await context.close();
    }
  } finally {
    await closeProbeSession(session);
  }
} finally {
  sampler.kill("SIGTERM");
  console.log("RESOURCE_SAMPLER_EXIT", await samplerExit);
}
