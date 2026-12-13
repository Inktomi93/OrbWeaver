// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/backends/agent-sdk/verify.ts
// How a failed or finished native turn is classified: the SDK's three error vocabularies (an assistant error code, a
// result subtype, a terminal reason), the order they outrank one another in, the fields the thrown error carries, the
// fail-fast on a futile runtime retry, and the finish reason a finished turn records. The scripted child writes the
// protocol frames and the real runner reduces them through `runChatTurn`. The vendor's unions live in a package no test
// world imports, so each table states its values by name; `verify.ts` keeps the switch itself exhaustive.

import { WIRE } from "@orb/contracts/inference";
import type { ChatResult, ProviderErrorKind } from "@orb/inference";
import { ProviderError, toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { scriptedSdkSpawner, seedRecallRoom } from "@orb/testkit/node/composed";
import { futileRetryMessage, turnFailedLabel } from "#inference/backends/agent-sdk/turn-failure-copy.ts";
import { initFrameMissingMessage } from "#inference/backends/agent-sdk/wire-read-copy.ts";
import { UNRECOGNIZED_SDK_VALUE } from "#inference/contract/agent-sdk-native.ts";
import { conformanceRoot, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const SESSION_ID = "7c1a0a8e-0f3b-4f55-9d0e-1c2b3a4d5e6f";
const MODEL = modelForWire(WIRE.agentSdk);
const NOTICE = "API Error: the runtime's own failure notice";
const USAGE = { ["input_tokens"]: 4, ["output_tokens"]: 2, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 };
// An absolute epoch second the rate-limit event names; the error carries it as milliseconds.
const RESETS_AT_SECONDS = 1_900_000_000;

const INIT = { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model: MODEL };

type Frame = Readonly<Record<string, unknown>>;

function assistant(overrides: Frame = {}, stopReason: string | null = null): Frame {
  return {
    type: "assistant",
    ["session_id"]: SESSION_ID,
    message: { role: "assistant", model: MODEL, content: [{ type: "text", text: "scripted reply" }], ["stop_reason"]: stopReason, usage: USAGE },
    ...overrides,
  };
}

/** The runtime's synthetic failure turn: an assistant frame that names the SDK error code. */
function errorNotice(code: string): Frame {
  return assistant({
    error: code,
    message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: NOTICE }], ["stop_reason"]: null, usage: USAGE },
  });
}

const MODEL_USAGE = {
  [MODEL]: {
    inputTokens: 4,
    outputTokens: 2,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    costUSD: 0,
    webSearchRequests: 0,
    contextWindow: 200_000,
    maxOutputTokens: 1024,
  },
};

function result(overrides: Frame): Frame {
  return {
    type: "result",
    ["session_id"]: SESSION_ID,
    ["is_error"]: false,
    ["num_turns"]: 1,
    ["duration_api_ms"]: 5,
    ["total_cost_usd"]: 0,
    errors: [],
    ["permission_denials"]: [],
    usage: USAGE,
    modelUsage: MODEL_USAGE,
    ...overrides,
  };
}

/** A success result the runtime flags as an error: what a synthetic API-error turn ends with. */
const FLAGGED = (overrides: Frame = {}): Frame => result({ subtype: "success", ["is_error"]: true, ["api_error_status"]: null, result: NOTICE, ...overrides });

const ERRORED = (subtype: string, overrides: Frame = {}): Frame => result({ subtype, ["is_error"]: true, errors: [], ...overrides });

interface Kind {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
}

// The frames each turn answers with, set by the case before it runs. The room's own connection save spawns a child
// that only answers the model list, so it reads no frame.
let armed: readonly Frame[] = [];

async function runTurn(frames: readonly Frame[]): Promise<ChatResult> {
  armed = frames;
  const spawn = scriptedSdkSpawner(() => ({ kind: "frames", frames: [...armed] }));
  await using root = await conformanceRoot({ sdkSpawn: spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  return await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection: await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" }),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say something." }] }],
      chatId,
      signal: new AbortController().signal,
    }),
  );
}

async function failureOf(frames: readonly Frame[]): Promise<ProviderError> {
  const outcome = await runTurn(frames).then(
    (turn) => turn,
    (error: unknown) => error,
  );
  if (!(outcome instanceof ProviderError)) {
    throw new Error(`the scripted turn did not fail with a provider error: ${JSON.stringify(outcome)}`);
  }
  return outcome;
}

const ASSISTANT_ERRORS: Readonly<Record<string, Kind>> = {
  ["authentication_failed"]: { kind: "auth_failed", retryable: false },
  ["oauth_org_not_allowed"]: { kind: "auth_failed", retryable: false },
  ["account_on_hold"]: { kind: "billing", retryable: false },
  ["verification_required"]: { kind: "billing", retryable: false },
  ["billing_error"]: { kind: "billing", retryable: false },
  ["cloud_credential_error"]: { kind: "unknown", retryable: false },
  ["rate_limit"]: { kind: "rate_limit", retryable: true },
  ["invalid_request"]: { kind: "invalid", retryable: false },
  ["model_not_found"]: { kind: "model_unavailable", retryable: false },
  ["server_error"]: { kind: "server", retryable: true },
  ["overloaded"]: { kind: "server", retryable: true },
};

test.for(Object.entries(ASSISTANT_ERRORS))("an assistant error code %s ends a flagged turn as its stated kind", { tags: "slow" }, async ([code, expected]) => {
  const error = await failureOf([INIT, errorNotice(code), FLAGGED()]);
  expect(error).toMatchObject({ kind: expected.kind, retryable: expected.retryable, detail: code });
});

const RESULT_SUBTYPES: Readonly<Record<string, Kind>> = {
  ["error_during_execution"]: { kind: "server", retryable: true },
  ["error_max_turns"]: { kind: "aborted", retryable: false },
  ["error_max_budget_usd"]: { kind: "billing", retryable: false },
  ["error_max_structured_output_retries"]: { kind: "invalid", retryable: false },
};

test.for(Object.entries(RESULT_SUBTYPES))(
  "an error result of subtype %s with no better evidence ends as its stated kind",
  { tags: "slow" },
  async ([subtype, expected]) => {
    const error = await failureOf([INIT, assistant(), ERRORED(subtype)]);
    expect(error).toMatchObject({ kind: expected.kind, retryable: expected.retryable, detail: subtype });
  },
);

const TERMINAL_REASONS: Readonly<Record<string, Kind>> = {
  ["blocking_limit"]: { kind: "rate_limit", retryable: false },
  ["rapid_refill_breaker"]: { kind: "rate_limit", retryable: true },
  ["prompt_too_long"]: { kind: "context_overflow", retryable: false },
  ["image_error"]: { kind: "invalid", retryable: false },
  ["tool_deferred_unavailable"]: { kind: "invalid", retryable: false },
  ["structured_output_retry_exhausted"]: { kind: "invalid", retryable: false },
  ["model_error"]: { kind: "server", retryable: true },
  ["api_error"]: { kind: "server", retryable: true },
  ["turn_setup_failed"]: { kind: "server", retryable: true },
  ["malformed_tool_use_exhausted"]: { kind: "server", retryable: true },
  ["completed"]: { kind: "server", retryable: true },
  ["budget_exhausted"]: { kind: "billing", retryable: false },
  ["aborted_streaming"]: { kind: "aborted", retryable: false },
  ["aborted_tools"]: { kind: "aborted", retryable: false },
  ["stop_hook_prevented"]: { kind: "aborted", retryable: false },
  ["hook_stopped"]: { kind: "aborted", retryable: false },
  ["tool_deferred"]: { kind: "aborted", retryable: false },
  ["max_turns"]: { kind: "aborted", retryable: false },
  ["background_requested"]: { kind: "aborted", retryable: false },
};

// The terminal reason outranks the coarse subtype it rides on: every case sends `error_during_execution`, which alone
// would read as a retryable server fault.
test.for(Object.entries(TERMINAL_REASONS))(
  "a terminal reason %s outranks the result subtype and ends as its stated kind",
  { tags: "slow" },
  async ([reason, expected]) => {
    const error = await failureOf([INIT, assistant(), ERRORED("error_during_execution", { ["terminal_reason"]: reason })]);
    expect(error).toMatchObject({ kind: expected.kind, retryable: expected.retryable, detail: reason, terminalReason: reason });
  },
);

test("an unknown assistant code yields to the upstream status, and the status classifies as the HTTP wire does", { tags: "slow" }, async () => {
  const unauthorized = await failureOf([INIT, errorNotice("unknown"), FLAGGED({ ["api_error_status"]: 401 })]);
  expect(unauthorized).toMatchObject({ kind: "auth_failed", retryable: false, detail: "http_401", apiErrorStatus: 401 });
  const unavailable = await failureOf([INIT, errorNotice("unknown"), FLAGGED({ ["api_error_status"]: 503 })]);
  expect(unavailable).toMatchObject({ kind: "server", retryable: true, detail: "http_503", apiErrorStatus: 503 });
  // The control: a known code beside the same status wins, so the status was not what classified the first two.
  const known = await failureOf([INIT, errorNotice("billing_error"), FLAGGED({ ["api_error_status"]: 503 })]);
  expect(known).toMatchObject({ kind: "billing", retryable: false, detail: "billing_error" });
});

test("a flagged success with no code, status or terminal reason is a retryable server fault named is_error", { tags: "slow" }, async () => {
  const error = await failureOf([INIT, assistant(), FLAGGED()]);
  expect(error).toMatchObject({ kind: "server", retryable: true, detail: "is_error", message: NOTICE });
});

test("an assistant code outranks the terminal reason beside it", { tags: "slow" }, async () => {
  const error = await failureOf([INIT, errorNotice("authentication_failed"), FLAGGED({ ["terminal_reason"]: "api_error" })]);
  expect(error).toMatchObject({ kind: "auth_failed", retryable: false, detail: "authentication_failed", terminalReason: "api_error" });
});

test("a rejected rate-limit event outranks the assistant code, and its reset rides the error in milliseconds", { tags: "slow" }, async () => {
  const limit = {
    type: "rate_limit_event",
    ["rate_limit_info"]: { status: "rejected", resetsAt: RESETS_AT_SECONDS, rateLimitType: "five_hour", isUsingOverage: false },
  };
  const error = await failureOf([INIT, limit, errorNotice("server_error"), FLAGGED()]);
  expect(error).toMatchObject({ kind: "rate_limit", retryable: true, detail: "rate_limit", resetsAt: RESETS_AT_SECONDS * 1000 });
  // The control: an allowed event beside the same code leaves the code in charge and carries no reset.
  const allowed = {
    type: "rate_limit_event",
    ["rate_limit_info"]: { status: "allowed", resetsAt: RESETS_AT_SECONDS, rateLimitType: "five_hour", isUsingOverage: false },
  };
  const code = await failureOf([INIT, allowed, errorNotice("server_error"), FLAGGED()]);
  expect(code).toMatchObject({ kind: "server", detail: "server_error" });
  expect(code.resetsAt).toBeUndefined();
});

const RETRY = (error: string): Frame => ({
  type: "system",
  subtype: "api_retry",
  error,
  attempt: 1,
  ["max_retries"]: 3,
  ["retry_delay_ms"]: 100,
  ["error_status"]: 401,
});

test("an error result after a rate_limit retry reads as a rate limit though its own subtype is a server fault", { tags: "slow" }, async () => {
  const error = await failureOf([INIT, RETRY("rate_limit"), assistant(), ERRORED("error_during_execution")]);
  expect(error).toMatchObject({ kind: "rate_limit", retryable: true, detail: "rate_limit" });
});

test("a runtime retry of a non-retryable failure aborts the turn at once, and a retryable one is waited out", { tags: "slow" }, async () => {
  const futile = await failureOf([INIT, RETRY("authentication_failed"), assistant(), result({ subtype: "success", result: "scripted reply" })]);
  expect(futile).toMatchObject({
    kind: "auth_failed",
    retryable: false,
    detail: "authentication_failed",
    apiErrorStatus: 401,
    message: futileRetryMessage("auth_failed"),
  });
  const waited = await runTurn([INIT, RETRY("overloaded"), assistant(), result({ subtype: "success", result: "scripted reply" })]);
  expect(waited.reply).toBe("scripted reply");
  expect(waited.events).toContainEqual(expect.objectContaining({ kind: "api_retry", attempt: 1, maxRetries: 3, retryDelayMs: 100, errorStatus: 401 }));
  // The runtime's own "unknown" code is no reason to wait: it aborts as an unclassified failure. A capped output is one
  // a smaller cap recovers, so its retry is waited out like a capacity one.
  const unknown = await failureOf([INIT, RETRY("unknown"), assistant(), result({ subtype: "success", result: "scripted reply" })]);
  expect(unknown).toMatchObject({ kind: "unknown", retryable: false, detail: "unknown" });
  const capped = await runTurn([INIT, RETRY("max_output_tokens"), assistant(), result({ subtype: "success", result: "scripted reply" })]);
  expect(capped.reply).toBe("scripted reply");
});

test("a capped output the runtime gave up retrying fails as a cap no resend of ours can cure", { tags: "slow" }, async () => {
  const error = await failureOf([INIT, RETRY("max_output_tokens"), assistant(), ERRORED("error_during_execution")]);
  expect(error).toMatchObject({ kind: "max_output", retryable: false, detail: "max_output_tokens" });
});

// A ban-risk block and a prompt over the window are flattened by the runtime into a generic code or a rate-limit event, so
// the terminal reason that names them outranks both.
test("a terminal reason that names the cause outranks the code and the rate-limit event it was flattened into", { tags: "slow" }, async () => {
  const overflow = await failureOf([INIT, errorNotice("invalid_request"), FLAGGED({ ["terminal_reason"]: "prompt_too_long" })]);
  expect(overflow).toMatchObject({ kind: "context_overflow", retryable: false, detail: "prompt_too_long" });
  const rejected = {
    type: "rate_limit_event",
    ["rate_limit_info"]: { status: "rejected", resetsAt: RESETS_AT_SECONDS, rateLimitType: "five_hour", isUsingOverage: false },
  };
  const blocked = await failureOf([INIT, rejected, errorNotice("rate_limit"), FLAGGED({ ["terminal_reason"]: "blocking_limit" })]);
  expect(blocked).toMatchObject({ kind: "rate_limit", retryable: false, detail: "blocking_limit", resetsAt: RESETS_AT_SECONDS * 1000 });
  // The control: a terminal reason that names no flattened cause leaves the code in charge.
  const coded = await failureOf([INIT, errorNotice("invalid_request"), FLAGGED({ ["terminal_reason"]: "api_error" })]);
  expect(coded).toMatchObject({ kind: "invalid", detail: "invalid_request" });
});

test("a spawn that throws before any child runs fails unclassified and is not retried, and the same spawn left whole runs the turn", {
  tags: "slow",
}, async () => {
  const MissingExecutable = "spawn claude ENOENT";
  let refuse = false;
  const scripted = scriptedSdkSpawner(() => ({ kind: "frames", frames: [INIT, assistant(), result({ subtype: "success", result: "scripted reply" })] }));
  const spawn: typeof scripted = (input) => {
    if (refuse) {
      throw new Error(MissingExecutable);
    }
    return scripted(input);
  };
  await using root = await conformanceRoot({ sdkSpawn: spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" });
  const turn = (): Promise<ChatResult> =>
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        connection,
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Say something." }] }],
        chatId,
        signal: new AbortController().signal,
      }),
    );
  await expect(turn()).resolves.toMatchObject({ reply: "scripted reply" });
  refuse = true;
  const error = await turn().then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ProviderError);
  expect(error).toMatchObject({ kind: "unknown", retryable: false });
  expect(error instanceof ProviderError ? error.message : "").toContain(MissingExecutable);
});

test("a failed result carries its own words, or the turn's label when the runtime wrote none", { tags: "slow" }, async () => {
  const worded = await failureOf([INIT, assistant(), ERRORED("error_during_execution", { errors: ["the tool server fell over", "twice"] })]);
  expect(worded.message).toBe("the tool server fell over; twice");
  const silent = await failureOf([INIT, assistant(), ERRORED("error_during_execution")]);
  expect(silent.message).toBe(turnFailedLabel("error_during_execution"));
  // An empty part is no words: it neither joins the others nor counts as the runtime having written something.
  const gapped = await failureOf([INIT, assistant(), ERRORED("error_during_execution", { errors: ["", "the tool server fell over"] })]);
  expect(gapped.message).toBe("the tool server fell over");
  const blank = await failureOf([INIT, assistant(), FLAGGED({ result: "" })]);
  expect(blank.message).toBe(turnFailedLabel("is_error"));
});

test("a failed turn names the session it ran in, whether a result or a futile retry ended it", { tags: "slow" }, async () => {
  const sessionId = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
  expect(await failureOf([INIT, assistant(), ERRORED("error_during_execution")])).toMatchObject({ sessionId });
  expect(await failureOf([INIT, RETRY("authentication_failed"), assistant(), result({ subtype: "success", result: "scripted reply" })])).toMatchObject({
    sessionId,
  });
});

// A success result states the reason the turn ended with in `stop_reason`, and a terminal reason beside it only when the
// stop reason is absent.
const STOP_FINISH_REASONS: Readonly<Record<string, string>> = {
  ["end_turn"]: "stop",
  ["stop_sequence"]: "stop",
  ["max_tokens"]: "length",
  ["model_context_window_exceeded"]: "length",
  ["tool_use"]: "tool",
  ["refusal"]: "filter",
  ["pause_turn"]: "other",
  compaction: "other",
  // A word outside both vendor unions records `other` and keeps the raw word beside it.
  ["a_word_the_sdk_has_not_shipped"]: "other",
};

test.for(Object.entries(STOP_FINISH_REASONS))("a finished turn whose stop reason is %s records finish reason %s", { tags: "slow" }, async ([stop, finish]) => {
  const turn = await runTurn([INIT, assistant(), result({ subtype: "success", ["stop_reason"]: stop, result: "scripted reply" })]);
  expect(turn).toMatchObject({ reply: "scripted reply", finishReason: finish, stopReason: stop });
});

const TERMINAL_FINISH_REASONS: Readonly<Record<string, string>> = {
  completed: "stop",
  ["prompt_too_long"]: "length",
  ["budget_exhausted"]: "length",
  ["blocking_limit"]: "other",
  ["max_turns"]: "other",
  ["hook_stopped"]: "other",
};

test.for(Object.entries(TERMINAL_FINISH_REASONS))(
  "a finished turn with no stop reason and terminal reason %s records finish reason %s",
  { tags: "slow" },
  async ([terminal, finish]) => {
    const turn = await runTurn([INIT, assistant(), result({ subtype: "success", ["terminal_reason"]: terminal, result: "scripted reply" })]);
    expect(turn).toMatchObject({ finishReason: finish, terminalReason: terminal, stopReason: null });
  },
);

test("a terminal reason this SDK release does not name records the unrecognized member, and a named one records itself", { tags: "slow" }, async () => {
  const unnamed = await runTurn([
    INIT,
    assistant(),
    result({ subtype: "success", ["terminal_reason"]: "a_reason_from_a_newer_runtime", result: "scripted reply" }),
  ]);
  expect(unnamed.terminalReason).toBe(UNRECOGNIZED_SDK_VALUE);
  const named = await runTurn([INIT, assistant(), result({ subtype: "success", ["terminal_reason"]: "max_turns", result: "scripted reply" })]);
  expect(named.terminalReason).toBe("max_turns");
});

test("a finished turn that reports neither a stop reason nor a terminal reason records none, and so does an empty stop reason", { tags: "slow" }, async () => {
  const absent = await runTurn([INIT, assistant(), result({ subtype: "success", result: "scripted reply" })]);
  expect(absent.finishReason).toBeNull();
  const empty = await runTurn([INIT, assistant(), result({ subtype: "success", ["stop_reason"]: "", result: "scripted reply" })]);
  expect(empty.finishReason).toBeNull();
});

async function refusalOf(frames: readonly Frame[]): Promise<ProviderError> {
  const error = await runTurn(frames).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof ProviderError)) {
    throw new Error(`the turn did not fail as a ProviderError: ${String(error)}`);
  }
  return error;
}

test("an init frame with no key source is refused as malformed before the turn reads anything else", { tags: "slow" }, async () => {
  const { apiKeySource: _dropped, ...withoutSource } = INIT;
  const error = await refusalOf([withoutSource, assistant(), result({ subtype: "success", result: "scripted reply" })]);
  expect({ kind: error.kind, retryable: error.retryable, message: error.message }).toEqual({
    kind: "invalid",
    retryable: false,
    message: initFrameMissingMessage("apiKeySource"),
  });
  // The control: the same frames with the key source stated run the turn.
  await expect(runTurn([INIT, assistant(), result({ subtype: "success", result: "scripted reply" })])).resolves.toMatchObject({ reply: "scripted reply" });
});
