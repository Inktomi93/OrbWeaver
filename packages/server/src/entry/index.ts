// The process entry point. Intentionally tiny: construct the lifecycle, wire the OS shutdown signals, run
// boot(). All the wiring lives in lifecycle.ts + app.ts. A boot failure is fatal: log it and exit non-zero
// so the orchestrator restarts the box — never leave a half-booted process pretending to be alive.

import process from "node:process";
import { launchNodeOptions } from "#foundation/env/launch";
import { EnvRefusedError } from "#foundation/env/refusal";
import { missingServerNodeFlags, nodeFlagsRefusal } from "./node-flags.ts";

const EXIT_BOOT_FAILURE = 1;

// Security: a process started without these flags hands its inspector to any process running as its user
// (node-flags.ts says how), so the entry refuses before the lifecycle graph loads, and so before boot starts the plugin
// broker or any other child. Every launcher passes them; this catches a hand-written start, an operator's own container
// `command:` and a launcher that drifted. The flags count from either place Node reads them: the command line or the
// NODE_OPTIONS captured when the launch reader loads, before anything loads `.env` over the variable.
const missingFlags = missingServerNodeFlags(process.execArgv, launchNodeOptions);
if (missingFlags.length > 0) {
  process.stderr.write(`${nodeFlagsRefusal(missingFlags)}\n`);
  process.exit(EXIT_BOOT_FAILURE);
}

// The lifecycle graph parses the environment as it loads, so a refused key surfaces as this import's rejection. It
// prints as the named refusal alone; any other load failure keeps its stack.
const { createLifecycle } = await import("./lifecycle.ts").catch((err: unknown) => {
  if (err instanceof EnvRefusedError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(EXIT_BOOT_FAILURE);
  }
  throw err;
});
const { HANGUP_DRAIN_MS } = await import("#infra/network");
const { getLog } = await import("#foundation/observability");
const { scrubAppSecretsFromProcessEnv } = await import("#foundation/env");

// The parse above holds every secret in the frozen `env`. Removing them from `process.env` keeps them out of every
// child the server starts without an explicit env: cloudflared, tar, git, and any spawn added later.
scrubAppSecretsFromProcessEnv();

const lifecycle = createLifecycle();

// Wire graceful shutdown BEFORE boot so a signal arriving mid-boot still tears down cleanly (shutdown is
// idempotent + flips healthz to 503 first). SIGHUP is a closed terminal window, the most common way a start
// is stopped; without a handler Node exits on it at once, so it drains too, on the shorter hangup budget.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    // owned: the handler logs through getLog and exits non-zero; getLog is imported after the env parse, where this policy cannot resolve it as the logger. Ends if getLog returns to a static import.
    lifecycle
      .shutdown(signal === "SIGHUP" ? { drainMs: HANGUP_DRAIN_MS } : {})
      .then(() => {
        process.exit(0);
      })
      .catch((err: unknown) => {
        getLog(lifecycle.logger).error({ err, signal }, "entry: shutdown failed — exiting non-zero");
        process.exit(EXIT_BOOT_FAILURE);
      });
  });
}

// owned: the handler logs through getLog and exits non-zero; getLog is imported after the env parse, where this policy cannot resolve it as the logger. Ends if getLog returns to a static import.
lifecycle.boot().catch((err: unknown) => {
  getLog(lifecycle.logger).error({ err }, "entry: boot failed — exiting");
  process.exit(EXIT_BOOT_FAILURE);
});
