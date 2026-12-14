// ── `pnpm start` — run the production app from a checkout, on ANY platform, with ONE command ─────────
//
//   pnpm start                boot production (building the client bundle first only if it needs it)
//   pnpm start --build        force the client build first
//   pnpm start --no-build     never build (refuses if there is no bundle — prod boot would throw)
//   pnpm start --setup        ask the setup questions again (ops/setup.ts); a first run in a terminal asks anyway
//   pnpm start --port <n>     bind <n> for this launch only; `.env` is not written
//   pnpm start --share        (alias `pnpm share`) this launch with a public relay, a single-user box in `local` mode;
//                             an oidc or forward-header box refuses; `.env` is not written
//   pnpm start --reset-owner-password   no server: set a new local owner password and write it under the data folder
//
// A start in a terminal opens the app in the default browser once the server first answers `/healthz`, once per
// invocation; `OPEN_BROWSER=off` in `.env` turns that off, and a start with no terminal never opens one.
//
// A server that exits with `RESTART_EXIT_CODE` (@orb/kit/supervisor) is spawned again from a re-read `.env`
// (lib/supervisor.ts); the setup pass and the build run once per invocation, never per respawn.
//
// THE AUDIENCE IS A STRANGER on macOS, Windows or Linux with node 26, pnpm and a clone: it runs the release's
// prebuilt client bundle when the installer fetched one for this commit (lib/start-plan.ts `decideStartBundle`),
// else builds the client when needed, asks the setup questions once, and fills the single-user fallback so the
// banner can say who can log in (the schema resolves the same value; the fill only makes the posture legible).
//
// PORTABILITY IS THE CONTRACT, so nothing here may reach for a POSIX-ism:
//   • every spawn is `shell: false` with an argv array (no shell string, no quoting, no injection door);
//   • node is `process.execPath`, pnpm is resolved per platform (`floor/host/platform.ts` `pnpmInvocation`);
//   • this launcher stays in the FOREGROUND, so the terminal IS the supervisor and there is no pidfile, no
//     port probe and no process table to read;
//   • paths are composed with node:path, and the server spawn is the SHARED `buildProdSpawnPlan`.
// What cannot be proven here is a macOS/Windows BOOT — this box is Linux. The substitutes are `shell:
// false` everywhere and platform-parameterised units for the win32 pnpm answer and the win32 stop signal.
//
// FULL PRIORITY, deliberately: the child spawned here IS the application serving the
// operator's requests. The niced doors are also structurally unavailable — they exec the POSIX `nice`
// binary, which does not exist on Windows.
import { existsSync, readFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { SETUP_COMMAND } from "@orb/contracts/identity";
import { parseJsonText } from "@orb/kit/json";
import { versionStampSchema } from "@orb/kit/version-identity";
import { readCheckoutCommit } from "@orb/server/foundation/version";
import { print, REPO_ROOT } from "../../floor/artifacts/artifacts.ts";
import { buildShowcaseArtifacts, showcaseArtifactsAreCurrent } from "../../floor/artifacts/showcase-artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { EXIT } from "../../floor/cli/exit-contract.ts";
import { warn } from "../../floor/cli/log.ts";
import { isWsl2, openUrl, pnpmInvocation } from "../../floor/host/platform.ts";
import { httpOk } from "../../floor/http/http-probe.ts";
import { spawnFullPriorityChild, spawnFullPrioritySync } from "../../floor/process/proc.ts";
import type { PrebuiltBundleFacts, SetupMachine, SetupResult, StartInvocation, StartLaunch, StartSpawn } from "../contract/types.ts";
import { CLIENT_BUILD_TOOL_REL, CLIENT_BUNDLE_STAMP_REL } from "../lib/client-bundle.ts";
import { AMBIENT, ENV_FILE_PATH, LOG_PATH, MS_PER_SECOND, readEnvFile, resolvePort } from "../lib/prod-state.ts";
import { distVerdict } from "../lib/prod-support.ts";
import { CLIENT_DIST_INDEX_REL } from "../lib/spawn-plan.ts";
import { healthzUrl } from "../lib/stack-plan.ts";
import {
  decideStartBuild,
  decideStartBundle,
  ownerPasswordResetPlan,
  parseStartArgv,
  START_USAGE,
  startBannerLines,
  startBrowser,
  startLaunch,
} from "../lib/start-plan.ts";
import { superviseStart } from "../lib/supervisor.ts";
import { runSetup } from "./setup.ts";

refuseDirectInvocation(import.meta.url, "pnpm start");

/** How often the browser open asks whether the server answers yet. */
const SERVED_POLL_MS = 500;

function log(message: string): void {
  print(`start: ${message}`);
}

/** A person at the terminal: setup may ask questions, and the app may open in their browser. */
function interactive(): boolean {
  // Node types `isTTY` as boolean but leaves it undefined when the stream is piped.
  const streams: readonly { readonly isTTY?: boolean | undefined }[] = [process.stdin, process.stdout];
  return streams.every((stream) => stream.isTTY === true);
}

/** Run the root `pnpm build` (the ui tokens build + the client's vite build). Returns an exit code when the
 *  caller must stop, `null` when the build succeeded. */
function runBuild(): number | null {
  const pnpm = pnpmInvocation({ ambient: AMBIENT, platform: process.platform, nodePath: process.execPath, args: ["build"] });
  if (pnpm.kind === "refused") {
    warn(`start: ${pnpm.reason}`);
    return EXIT.toolError;
  }
  // Timestamped at both ends, so a slow first build reads as progress rather than a hang.
  const started = Date.now();
  log(`client build started at ${new Date(started).toISOString()}`);
  const res = spawnFullPrioritySync(pnpm.command, [...pnpm.args], { cwd: REPO_ROOT, stdio: "inherit" });
  log(`client build ended at ${new Date().toISOString()} after ${((Date.now() - started) / MS_PER_SECOND).toFixed(1)} s`);
  if (res.status !== 0) {
    warn("start: the build FAILED — nothing was started. Fix the build output above and re-run `pnpm start`.");
    return EXIT.violations;
  }
  return null;
}

/** The prebuilt bundle's stamp, the checkout's commit and whether the build tools are installed. A stamp that is not a
 *  version stamp reads as no stamp, which only ever leads to a build or a named refusal. */
function prebuiltBundleFacts(): PrebuiltBundleFacts {
  const stampPath = join(REPO_ROOT, CLIENT_BUNDLE_STAMP_REL);
  const stamp = existsSync(stampPath) ? versionStampSchema.safeParse(parseJsonText(readFileSync(stampPath, "utf8"))) : null;
  return {
    stampCommit: stamp?.success === true ? stamp.data.commit : null,
    checkoutCommit: readCheckoutCommit(REPO_ROOT),
    buildTools: existsSync(join(REPO_ROOT, CLIENT_BUILD_TOOL_REL)),
  };
}

function thisMachine(): SetupMachine {
  return { hostname: hostname(), interfaces: networkInterfaces(), wsl: isWsl2() };
}

/** What each setup outcome means for the launch: an exit code to stop with, or `null` to go on. */
const SETUP_OUTCOMES: Record<SetupResult["kind"], () => number | null> = {
  refuse: () => {
    warn(`start: --setup asks questions, and there is no terminal to ask in. Run \`${SETUP_COMMAND}\` in a terminal.`);
    return EXIT.misuse;
  },
  cancelled: () => {
    warn("start: setup stopped; nothing was written and nothing was started.");
    return EXIT.violations;
  },
  defaults: () => {
    log(
      `no .env and no terminal to ask in: nothing was written, and the banner below shows the settings in force. To change them, run \`${SETUP_COMMAND}\` in a terminal.`,
    );
    return null;
  },
  keep: () => null,
  written: () => null,
};

/** The setup pass before anything is built or started. Returns an exit code when the launch must stop. */
async function prepareEnvFile(setup: boolean): Promise<number | null> {
  const result = await runSetup({
    envPath: ENV_FILE_PATH(),
    setup,
    interactive: interactive(),
    input: process.stdin,
    output: process.stdout,
    ambient: AMBIENT,
    machine: thisMachine(),
  });
  return SETUP_OUTCOMES[result.kind]();
}

function launchFor(invocation: StartInvocation, fileEnv: Readonly<Record<string, string | undefined>>): StartLaunch {
  return startLaunch({ repoRoot: REPO_ROOT, nodePath: process.execPath, fileEnv, ambient: AMBIENT, invocation, logPath: LOG_PATH() });
}

/** Everything before the first spawn, once per invocation: the setup pass, the build, the bundle check. Returns an
 *  exit code when the launch must stop. */
async function prepareLaunch(invocation: StartInvocation): Promise<number | null> {
  const stop = await prepareEnvFile(invocation.setup);
  if (stop !== null) {
    return stop;
  }
  // After the setup pass, so the mode is the one this launch would boot in; before the build, so a refused share builds
  // nothing. The supervisor refuses again on every spawn, because only a `launch` carries a plan.
  const launch = launchFor(invocation, readEnvFile());
  if (launch.kind === "refused") {
    warn(`start: ${launch.reason}`);
    return EXIT.misuse;
  }
  const bundle = decideStartBundle(prebuiltBundleFacts(), invocation.build);
  if (bundle.kind === "refused") {
    warn(`start: ${bundle.reason}`);
    return EXIT.violations;
  }
  if (bundle.kind === "prebuilt") {
    log(bundle.reason);
    return null;
  }
  const decision = decideStartBuild(distVerdict(), invocation.build);
  log(decision.reason);
  if (decision.run) {
    const buildStop = runBuild();
    if (buildStop !== null) {
      return buildStop;
    }
  }
  // Re-read after the build: production boot THROWS without dist/index.html (entry/http/spa.ts
  // `resolveSpaDistDir`), so an absent bundle is refused here with the command that fixes it rather than
  // as a stack trace 200ms into a boot the operator is watching.
  if (distVerdict().state === "missing") {
    warn(`start: there is no ${CLIENT_DIST_INDEX_REL} and --no-build was given — production boot would throw. Re-run \`pnpm start\` without --no-build.`);
    return EXIT.violations;
  }
  if (!showcaseArtifactsAreCurrent()) {
    if (invocation.build === "skip") {
      warn("start: showcase plugin artifacts are missing or stale and --no-build was given. Re-run without --no-build.");
      return EXIT.violations;
    }
    log("building release showcase plugin artifacts");
    if (!buildShowcaseArtifacts()) {
      warn("start: showcase plugin artifact build failed; no server was started.");
      return EXIT.violations;
    }
  }
  return null;
}

/** One spawn's plan from `.env` as it is now and the banner for it, or the launch's refusal. The app loads the file
 *  itself; the launcher reads it for the child env overlays, the port to print and the auth mode in force. */
function launchFromFile(invocation: StartInvocation): StartSpawn {
  const fileEnv = readEnvFile();
  const launch = launchFor(invocation, fileEnv);
  if (launch.kind === "refused") {
    return launch;
  }
  const port = invocation.port ?? resolvePort(fileEnv);
  for (const line of startBannerLines({ port, mode: launch.mode, fallbackFilled: launch.fallbackFilled, share: invocation.share })) {
    print(line);
  }
  return { kind: "launch", plan: launch.plan, port };
}

/** Poll `/healthz` until the server answers or the child it belongs to exits. The timer is unref'd, so a launcher
 *  whose server has exited never waits out a poll interval before it can exit too. */
async function served(port: number, alive: AbortSignal): Promise<boolean> {
  while (!alive.aborted) {
    if (await httpOk(healthzUrl(port))) {
      return true;
    }
    await sleep(SERVED_POLL_MS, undefined, { ref: false });
  }
  return false;
}

/** Open the app in the default browser; an opener that could not run is a notice, because the banner already printed
 *  the address. */
async function openApp(url: string): Promise<void> {
  const error = await openUrl(url);
  if (error !== undefined) {
    warn(`start: could not open a browser (${error.message}); open ${url} yourself.`);
  }
}

/** `pnpm start`'s whole dispatch. argv is WITHOUT the node/script prefix. */
export async function runStart(argv: readonly string[]): Promise<number> {
  const parsed = parseStartArgv(argv);
  if (!parsed.ok) {
    warn(`start: ${parsed.error}\n${START_USAGE}`);
    return EXIT.misuse;
  }
  if ("resetOwnerPassword" in parsed) {
    // No setup, build or supervisor: the reset is one process that runs to its exit, beside a running server or none.
    const plan = ownerPasswordResetPlan({ repoRoot: REPO_ROOT, nodePath: process.execPath, baseEnv: AMBIENT });
    const { code } = await spawnFullPriorityChild(plan.command, [...plan.args], { cwd: plan.cwd, env: { ...plan.env }, stdio: "inherit" }).wait();
    return code ?? EXIT.toolError;
  }
  const { invocation } = parsed;
  return await superviseStart({
    prepare: async () => await prepareLaunch(invocation),
    launch: () => launchFromFile(invocation),
    spawn: (plan) => spawnFullPriorityChild(plan.command, [...plan.args], { cwd: plan.cwd, env: { ...plan.env }, stdio: "inherit" }),
    register: (signal, handler) => {
      process.on(signal, handler);
    },
    notice: (message) => {
      warn(`start: ${message}`);
    },
    platform: process.platform,
    browser: () => startBrowser({ interactive: interactive(), fileEnv: readEnvFile(), ambient: AMBIENT }),
    served,
    openApp,
  });
}
