// Vitest setup of a mutation run that names a worker-thread file (`tooling/src/mutation-run/lib/worker-files.ts`).
// Two things the runner cannot do on its own:
// - Hand the active mutant to the worker. The runner states it on this thread's Stryker namespace, which a worker's own
//   copy of an instrumented file never sees; the instrumented header reads the environment variable below when its
//   namespace names no mutant, and a worker inherits this process's environment.
// - Cover the worker's mutants. The runner reports per-test coverage of this thread, which holds none of the worker's,
//   so every such mutant would read as uncovered and never run. A dry run that reports no coverage at all runs every
//   mutant against every named test.
import process from "node:process";
import { isPlainObject } from "@orb/kit/guards";
import { INSTRUMENTER_CONSTANTS } from "@stryker-mutator/api/core";
import { beforeAll, beforeEach } from "vitest";
import { MUTATION_WORKER_RUN_ENV } from "./stryker-config.ts";

function activeMutant(): string | undefined {
  const namespace: unknown = Reflect.get(globalThis, INSTRUMENTER_CONSTANTS.NAMESPACE);
  const active = isPlainObject(namespace) ? namespace[INSTRUMENTER_CONSTANTS.ACTIVE_MUTANT] : undefined;
  return typeof active === "string" ? active : undefined;
}

// biome-ignore lint/style/noProcessEnv: the flag is the run's own protocol with this setup file, not configuration.
if (process.env[MUTATION_WORKER_RUN_ENV] !== undefined) {
  // Each test reads the namespace again: the runner sets the mutant in a hook of its own, which runs before this one.
  beforeEach(() => {
    const active = activeMutant();
    if (active !== undefined) {
      // biome-ignore lint/style/noProcessEnv: the write is the protocol; the instrumented header of a worker thread reads this variable.
      process.env[INSTRUMENTER_CONSTANTS.ACTIVE_MUTANT_ENV_VARIABLE] = active;
    }
  });
  // The runner writes its coverage into `suite.meta` in an `afterAll` of its own, and which of the two `afterAll` hooks
  // runs last depends on registration order. A property that swallows the write does not.
  // Vitest's hooks API requires the empty destructure to reach `suite.meta`, as the runner's own setup does.
  // biome-ignore lint/correctness/noEmptyPattern: the empty destructure is what makes Vitest pass the suite as the second argument.
  beforeAll(({}, suite) => {
    if (activeMutant() === undefined) {
      Object.defineProperty(suite.meta, "mutantCoverage", { get: () => undefined, set: () => undefined, enumerable: true, configurable: true });
    }
  });
}
