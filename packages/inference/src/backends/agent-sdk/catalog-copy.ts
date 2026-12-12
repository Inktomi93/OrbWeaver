// The bounds and words of the agent-sdk model-catalog fetch. Zero imports, so a suite reads the spelling and the window
// production uses instead of copying them.

/** How long the daemon has to list its models. */
export const DISCOVERY_TIMEOUT_MS = 15_000;
/** The teardown's own bound: a daemon wedged on `supportedModels()` may never answer `interrupt()` either. */
export const INTERRUPT_TIMEOUT_MS = 2000;

export const DISCOVERY_STEP = "model discovery";
export const TEARDOWN_STEP = "discovery turn teardown";

export function stepTimedOutMessage<const Step extends string, const Ms extends number>(step: Step, ms: Ms): `agent-sdk ${Step} timed out after ${Ms}ms` {
  return `agent-sdk ${step} timed out after ${ms}ms`;
}

/** The warn line a teardown that neither answered nor failed in time leaves. */
export const TEARDOWN_INCOMPLETE_MESSAGE = "agent-sdk model discovery: turn teardown did not complete — the spawn may already be gone";
