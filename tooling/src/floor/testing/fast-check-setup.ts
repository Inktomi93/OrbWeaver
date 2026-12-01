// The one installation of fast-check's run settings, loaded by every Vitest project through the root
// `setupFiles` list. A suite never configures fast-check itself, so a copy of this repository copies this
// module and one config line rather than editing every suite.
//
// THE SEED IS A CONSTANT, NEVER THE CLOCK. fast-check seeds itself from `Date.now()` by default, which is
// ambient randomness and would make a failing run unrepeatable (Spine-Testing §3). Every run starts from
// PROPERTY_SEED; ORB_PROPERTY_SEED is the deliberate way to search another space, read once here and never in
// a suite. A failing run prints its seed and counterexample: pin the counterexample as that property's
// `examples` entry and leave the default seed alone.
//
// `configureGlobal` REPLACES every earlier option rather than merging, so the patch spreads the current
// global settings first. Plugins do not ride it: the time limit installs through `installGlobalPlugin`, and
// the lifecycle hooks (`beforeEach`/`afterEach`) do the same — their option forms are deprecated.

import type { GlobalParameters } from "fast-check";
import fc from "fast-check";
import { budget } from "../host/load-budget.ts";
import { processEnvValue } from "../process/process-env.ts";

/** The seed every property run starts from. Changing it changes every property's case history: re-run each
 *  property and re-pin any counterexample, or leave it fixed and pin failures as `examples` entries. */
export const PROPERTY_SEED = 20_261_201;

/** Runs per property. 100 is fast-check's own default, kept explicit so the budget is one readable number. */
export const PROPERTY_NUM_RUNS = 100;

// The whole property's watchdog, kept below Vitest's default test budget: a run that spends this long reports
// its seed and counterexample instead of the runner killing the file with no case to replay. It cannot stop a
// running predicate (no plugin can), so a single hung evaluation still belongs to the test timeout.
const PROPERTY_INTERRUPT_BASE_MS = 4000;
export const PROPERTY_INTERRUPT_MS = budget(PROPERTY_INTERRUPT_BASE_MS);

/** The seed this run starts from: {@link PROPERTY_SEED}, or `ORB_PROPERTY_SEED` when the operator set it. */
export function propertySeed(): number {
  const raw = processEnvValue("ORB_PROPERTY_SEED");
  if (raw === undefined || raw.length === 0) {
    return PROPERTY_SEED;
  }
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed)) {
    throw new Error(`ORB_PROPERTY_SEED must be an integer, got ${JSON.stringify(raw)}`);
  }
  return seed;
}

/** The global settings this repository runs under. Exported so a suite can read the pinned values instead of
 *  restating them, and so another repository can copy this module whole. */
export function propertySettings(seed: number): GlobalParameters {
  return {
    ...fc.readConfigureGlobal(),
    seed,
    numRuns: PROPERTY_NUM_RUNS,
    // On failure fast-check reports the counterexample, the seed and the replay parameters; verbose adds the
    // run's own details. `endOnFailure: false` keeps shrinking, so the pinned example is the minimal case.
    verbose: 1,
    endOnFailure: false,
  };
}

let installed = false;

/** Install the settings and the time-limit plugin. Idempotent: a second setup-file evaluation (one module
 *  registry per worker, so this should not happen) must not stack a second interrupt plugin. */
export function installPropertyDefaults(): void {
  fc.configureGlobal(propertySettings(propertySeed()));
  if (!installed) {
    fc.installGlobalPlugin(fc.interruptAfterTimeLimit(PROPERTY_INTERRUPT_MS, { failOnInterrupt: true }));
    installed = true;
  }
}

installPropertyDefaults();
