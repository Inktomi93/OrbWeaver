// Every turn step the chat runners share, and what each runner does with it. A runner either runs a step (one of the
// step's helpers is called in its file) or skips it with the reason the skip is right. A new step is added to
// `TURN_STEPS`, and `tsc` refuses `TURN_STEP_TABLE` until every runner answers it; `tests/tooling/inference-turn-steps.test.ts`
// reads each runner's file and refuses an answer the file does not bear out.

/** The runners that settle one chat turn, each with the file that holds it. */
export const TURN_RUNNER_FILES = {
  "openai-chat-completions": "packages/inference/src/backends/openai-compat/chat.ts",
  "openai-responses": "packages/inference/src/backends/openai-compat/responses.ts",
  "anthropic-messages": "packages/inference/src/backends/anthropic-messages/chat.ts",
  google: "packages/inference/src/backends/google/chat.ts",
  "agent-sdk": "packages/inference/src/backends/agent-sdk/runner.ts",
} as const;

export type TurnRunner = keyof typeof TURN_RUNNER_FILES;

/** The shared turn steps, each with the helpers that take it. A runner that calls one of them runs the step. */
export const TURN_STEPS = {
  failureTyping: ["typedTurnFailure", "turnFailureClassifier"],
  serverRefusalReading: ["turnFailureClassifier"],
  replyNotice: ["spelledReplyRefusal"],
  vendorTap: ["foldTap"],
  servicePricing: ["servicePricedStandard", "servedTierNote"],
  finish: ["finishedTurn"],
} as const satisfies Record<string, readonly string[]>;

export type TurnStep = keyof typeof TURN_STEPS;

interface Runs {
  readonly runs: true;
}

interface Skips {
  /** Why this runner is right not to take the step. */
  readonly skips: string;
}

type StepAnswer = Runs | Skips;

const RUNS: Runs = { runs: true };

const NO_HTTP_REPLY = "the Claude Code runtime answers in its own session, so there is no HTTP reply or error body to read";

export const TURN_STEP_TABLE = {
  "openai-chat-completions": {
    failureTyping: RUNS,
    serverRefusalReading: RUNS,
    replyNotice: RUNS,
    vendorTap: RUNS,
    servicePricing: RUNS,
    finish: RUNS,
  },
  "openai-responses": {
    failureTyping: RUNS,
    serverRefusalReading: RUNS,
    replyNotice: RUNS,
    vendorTap: RUNS,
    servicePricing: RUNS,
    finish: RUNS,
  },
  "anthropic-messages": {
    failureTyping: RUNS,
    serverRefusalReading: {
      skips: "the spellings and the refused-field read key off the OpenAI-compatible request's sampler names, which this wire does not send",
    },
    replyNotice: { skips: "no row on this wire states a reply spelling, and a finished reply carries the usage that the notice rule requires to be absent" },
    vendorTap: { skips: "it reads its own witness book through foldWitnesses; there is no raw tap on the Messages stream" },
    servicePricing: { skips: "the route states no standard tier and records no cost at a tier; the Messages reply's own service_tier is not read yet" },
    finish: RUNS,
  },
  google: {
    failureTyping: RUNS,
    serverRefusalReading: {
      skips: "the spellings and the refused-field read key off the OpenAI-compatible request's sampler names, which this wire does not send",
    },
    replyNotice: { skips: "no row on this wire states a reply spelling" },
    vendorTap: { skips: "it reads its own witness book through foldWitnesses; there is no raw tap on the GenerateContent stream" },
    servicePricing: RUNS,
    finish: RUNS,
  },
  "agent-sdk": {
    failureTyping: { skips: NO_HTTP_REPLY },
    serverRefusalReading: { skips: NO_HTTP_REPLY },
    replyNotice: { skips: NO_HTTP_REPLY },
    vendorTap: { skips: NO_HTTP_REPLY },
    servicePricing: { skips: "the subscription runtime reports its own cost and tier" },
    finish: { skips: "the runtime's own rate_limit frame is the canary, and its session folds the result" },
  },
} as const satisfies Record<TurnRunner, Record<TurnStep, StepAnswer>>;
