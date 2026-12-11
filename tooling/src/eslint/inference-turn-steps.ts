// Every turn step the chat runners share, and every send step the non-chat task paths share, with what each runner or
// path does with it. A runner either runs a step (one of the step's helpers is called in its file) or skips it with the
// reason the skip is right; a task path names the function in its file that calls the step's helper, since several paths
// can share one file. The task paths are keyed by the send tasks each wire serves, so a wire that starts serving one
// adds a path `tsc` asks for. A new step is added to `TURN_STEPS` or `TASK_STEPS`, and `tsc` refuses the table until every
// runner or path answers it; `tests/tooling/inference-turn-steps.test.ts` reads each file and refuses an answer the file
// does not bear out.

import type { TASK_DEFS, Task, WIRE, Wire, WireTask } from "@orb/contracts/inference";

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
  servicePricing: ["servicePricedStandard", "servedTierWarnings"],
  // `openHostedTurn` is the hosted-turn choreography that settles every hosted runner's turn through `finishedTurn`.
  finish: ["finishedTurn", "openHostedTurn"],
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
    servicePricing: RUNS,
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

const OPENAI_COMPAT = "packages/inference/src/backends/openai-compat";
const GOOGLE = "packages/inference/src/backends/google";
const LOCAL_LIGHT = "packages/inference/src/backends/local-light";
const LOCAL_LIGHT_TASKS = `${LOCAL_LIGHT}/tasks.ts`;

// The tasks a backend runs as a send of its own; every other task is a chat turn, held by the turn table above.
type SendTask = { [T in Task]: (typeof TASK_DEFS)[T]["chatApi"] extends false ? T : never }[Task];

// The wires whose backend runs a send task, read from each wire's served tasks.
type SendingWire = { [W in Wire]: [Extract<WireTask<W>, SendTask>] extends [never] ? never : W }[Wire];

// The send a backend runs that no task names: the tokenize route the OpenAI-compatible backend counts tokens through.
const TOKENIZE = "tokenize";

/** Every non-chat send a backend runs, keyed by its wire and task: one key per send task a wire serves
 *  (`WIRE_DEFS[wire].serves` and `TASK_DEFS[task].chatApi`), so a wire that starts serving one fails `tsc` until the
 *  path is listed, beside the tokenize send no task names. */
export type TaskPath = { [W in SendingWire]: `${W}/${Extract<WireTask<W>, SendTask>}` }[SendingWire] | `${typeof WIRE.openaiCompat}/${typeof TOKENIZE}`;

/** The file that wires each sending wire's backend: the methods it builds call the entries of that wire's paths. */
export const TASK_WIRING_FILES = {
  "openai-compat": `${OPENAI_COMPAT}/index.ts`,
  "google-generative-ai": `${GOOGLE}/index.ts`,
  "local-light": `${LOCAL_LIGHT}/index.ts`,
} as const satisfies Record<SendingWire, string>;

/** Every non-chat send a backend runs: its file and the functions the backend's wiring calls to run it. */
export const TASK_PATHS = {
  "openai-compat/embed": { file: `${OPENAI_COMPAT}/embed.ts`, entries: ["runOpenAiCompatEmbed", "runOpenAiCompatEmbedSole"] },
  "openai-compat/imageEmbed": { file: `${OPENAI_COMPAT}/image-embed.ts`, entries: ["runOpenAiCompatImageEmbed", "runOpenAiCompatImageEmbedSole"] },
  "openai-compat/rerank": { file: `${OPENAI_COMPAT}/rerank.ts`, entries: ["runOpenAiCompatRerank"] },
  "openai-compat/generateImage": { file: `${OPENAI_COMPAT}/images.ts`, entries: ["runOpenAiCompatGenerateImage"] },
  "openai-compat/tokenize": { file: `${OPENAI_COMPAT}/tokens.ts`, entries: ["createTokenLexicon", "measureTokensFor"] },
  "google-generative-ai/embed": { file: `${GOOGLE}/embed.ts`, entries: ["runGoogleEmbed", "runGoogleEmbedSole"] },
  "google-generative-ai/imageEmbed": { file: `${GOOGLE}/embed.ts`, entries: ["runGoogleImageEmbed", "runGoogleImageEmbedSole"] },
  "google-generative-ai/generateImage": { file: `${GOOGLE}/images.ts`, entries: ["runGoogleGenerateImage"] },
  "local-light/embed": { file: LOCAL_LIGHT_TASKS, entries: ["createLocalLightEmbed", "createLocalLightEmbedSole"] },
  "local-light/imageEmbed": { file: LOCAL_LIGHT_TASKS, entries: ["createLocalLightImageEmbed", "createLocalLightImageEmbedSole"] },
  "local-light/rerank": { file: LOCAL_LIGHT_TASKS, entries: ["createLocalLightRerank"] },
} as const satisfies Record<TaskPath, { readonly file: string; readonly entries: readonly string[] }>;

// The factories that build an SDK model over `wrapFetch`, which bounds a JSON reply at the success limit and sends the
// route transport's headers.
const SDK_MODEL_FACTORIES = ["embeddingModelFor", "imageModelFor", "languageModelFor", "googleProviderFor"] as const;

/** The send steps the task paths share, each with the helpers that take it. */
export const TASK_STEPS = {
  deadline: ["requestDeadline"],
  providerErrorWrap: ["providerErrorOf"],
  cappedSuccessBody: ["readSuccessBody", "fetchJson", ...SDK_MODEL_FACTORIES],
  taskHeaders: ["taskHeadersOf", "routerHeadersOf", ...SDK_MODEL_FACTORIES],
  clamp: ["clampEmbedInput", "clampToTokenBudget"],
  measuredCost: ["embeddingCostOf", "reportedCostOf"],
} as const satisfies Record<string, readonly string[]>;

export type TaskStep = keyof typeof TASK_STEPS;

/** The steps a path runs over its whole length: every await an entry makes sits in a `try` whose `catch` calls the
 *  step's helper, in a `.catch` that does, or in a same-file function that holds the step the same way. A site that
 *  wraps one call of the path does not answer such a step. */
export const TASK_WHOLE_PATH_STEPS = ["providerErrorWrap"] as const satisfies readonly TaskStep[];

interface RunsAt {
  /** The function in the path's file that calls one of the step's helpers, reached from the path's entries. */
  readonly at: string;
}

type TaskStepAnswer = RunsAt | Skips;

const IMAGE_PROMPT_UNCUT =
  "an image prompt rides as the user wrote it: an over-long one draws a fast refusal from the route, and a cut one would draw another picture";
const IN_PROCESS = "the model runs in this process's worker, so there is no HTTP request, reply body or header set";
const UNPRICED = "a local model bills nothing; observeLocal records each batch as unpriced";
const LOCAL_DEADLINE = "a native inference call cannot be interrupted mid-run; abortableWait honours the caller's cancel";
const LOCAL_TYPING = "there is no HTTP answer to classify; atBoundary types every worker fault as a non-retryable ProviderError";

export const TASK_STEP_TABLE = {
  "openai-compat/embed": {
    deadline: { at: "postBatch" },
    providerErrorWrap: { at: "runOpenAiCompatEmbed" },
    cappedSuccessBody: { at: "prepareRun" },
    taskHeaders: { at: "prepareRun" },
    clamp: { at: "keepInput" },
    measuredCost: { at: "batchObservationOf" },
  },
  "openai-compat/imageEmbed": {
    deadline: { at: "sendBody" },
    providerErrorWrap: { at: "runOpenAiCompatImageEmbed" },
    cappedSuccessBody: { at: "embedOne" },
    taskHeaders: { at: "setupImageEmbed" },
    clamp: { at: "clampOf" },
    measuredCost: { at: "observeImageBatch" },
  },
  "openai-compat/rerank": {
    deadline: { at: "rerank" },
    providerErrorWrap: { at: "runOpenAiCompatRerank" },
    cappedSuccessBody: { at: "rerank" },
    taskHeaders: { at: "rerank" },
    clamp: { at: "clampToWindow" },
    measuredCost: { at: "batchObservationOf" },
  },
  "openai-compat/generateImage": {
    deadline: { at: "runOpenAiCompatGenerateImage" },
    providerErrorWrap: { at: "runOpenAiCompatGenerateImage" },
    cappedSuccessBody: { at: "runImagesApi" },
    taskHeaders: { at: "runRouterImages" },
    clamp: { skips: IMAGE_PROMPT_UNCUT },
    measuredCost: { at: "imageApiUsage" },
  },
  "openai-compat/tokenize": {
    deadline: { at: "requestTokens" },
    providerErrorWrap: {
      skips: "no tokenize failure reaches a caller as one: the lexicon drops the word with its reason, and a failed passage count falls back to the estimate",
    },
    cappedSuccessBody: { at: "requestTokens" },
    taskHeaders: {
      skips: "the tokenize route is the local server's own beside its OpenAI API, which no router serves; it carries the key and the row's headers",
    },
    clamp: { skips: "a tokenize call counts the text and runs no model, so no context window bounds it" },
    measuredCost: { skips: "a tokenize call runs no model, and no server bills one" },
  },
  "google-generative-ai/embed": {
    deadline: { at: "postBatch" },
    providerErrorWrap: { at: "embedInputs" },
    cappedSuccessBody: { at: "embedInputs" },
    taskHeaders: { at: "embedInputs" },
    clamp: { at: "keptInput" },
    measuredCost: { at: "observeGoogleBatch" },
  },
  "google-generative-ai/imageEmbed": {
    deadline: { at: "postBatch" },
    providerErrorWrap: { at: "runGoogleImageEmbed" },
    cappedSuccessBody: { at: "embedInputs" },
    taskHeaders: { at: "embedInputs" },
    clamp: { at: "keptInput" },
    measuredCost: { at: "observeGoogleBatch" },
  },
  "google-generative-ai/generateImage": {
    deadline: { at: "runGoogleGenerateImage" },
    providerErrorWrap: { at: "runGoogleGenerateImage" },
    cappedSuccessBody: { at: "runGoogleGenerateImage" },
    taskHeaders: { at: "runGoogleGenerateImage" },
    clamp: { skips: IMAGE_PROMPT_UNCUT },
    measuredCost: { at: "imageUsageOf" },
  },
  "local-light/embed": {
    deadline: { skips: LOCAL_DEADLINE },
    providerErrorWrap: { skips: LOCAL_TYPING },
    cappedSuccessBody: { skips: IN_PROCESS },
    taskHeaders: { skips: IN_PROCESS },
    clamp: { skips: "the model cache splits a long text into lossless windows (encodeTextWindows) rather than cutting it" },
    measuredCost: { skips: UNPRICED },
  },
  "local-light/imageEmbed": {
    deadline: { skips: LOCAL_DEADLINE },
    providerErrorWrap: { skips: LOCAL_TYPING },
    cappedSuccessBody: { skips: IN_PROCESS },
    taskHeaders: { skips: IN_PROCESS },
    clamp: { skips: "the model cache splits a long text side into lossless windows (encodeTextWindows), and an image has no token window" },
    measuredCost: { skips: UNPRICED },
  },
  "local-light/rerank": {
    deadline: { skips: LOCAL_DEADLINE },
    providerErrorWrap: { skips: LOCAL_TYPING },
    cappedSuccessBody: { skips: IN_PROCESS },
    taskHeaders: { skips: IN_PROCESS },
    clamp: { at: "pretrimmerOf" },
    measuredCost: { skips: UNPRICED },
  },
} as const satisfies Record<TaskPath, Record<TaskStep, TaskStepAnswer>>;
