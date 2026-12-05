// SDK-message-stream → `ChatResult` reducer plus chat-turn orchestration (spawn + per-chat resume).
// `consumeTurnStream` is isolated from the spawn so it's unit-testable with a hand-built stream. It speaks the
// SAME record as every other wire (§8.4-7): usage through the normalized core, `finishReason` through the shared
// fold, and the agent-sdk-only facts (the 5m/1h cache split, warm-spare, the SDK session id)
// under `providerMetadata[<providerId>]`. Cost on a subscription is `estimated` — the SDK's `costUSD` is what
// the turn WOULD have billed at API prices; no invoice exists.
//
// OUTPUT CAP: a reply that reaches `CLAUDE_CODE_MAX_OUTPUT_TOKENS` is continued by the bundled runtime up to three
// times (a hard-coded recovery limit, measured in 0.3.280, with no env or option to change it), each call
// re-reading the prompt. A reply that ends inside those calls completes normally, longer than the cap; one that
// does not fails the turn, and the runner returns the text the calls wrote as a truncated reply, like every other
// wire. Either way the turn carries `outputCapReached`, because the reply ran past the requested cap.

import type {
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
  McpSdkServerConfigWithInstance,
  Options,
  Query,
  SDKAssistantMessageError,
  SDKControlGetContextUsageResponse,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ChatUsage, ResolvedWarning } from "@orb/contracts/inference";
import { contextLimitSource, outputCeilingOf } from "@orb/contracts/inference";
import type { ChatId, ModelId } from "@orb/kit/ids";
import { secondsToMs } from "@orb/kit/time";
import type {
  AgentSdkChatRequest,
  AgentSdkQueryLease,
  AgentSdkSessionId,
  AgentSdkSessionTotals,
  AnthImageBlock,
  ChatEvent,
  ChatResult,
  ContextUsage,
  ProviderScrubSet,
  RateLimitSnapshot,
  Resolved,
  ResponseFormat,
  ToolCallInput,
} from "#contract";
import { agentSdkSessionIdSchema, normalizeFinishReason, ProviderError } from "#contract";
import type { AgentSdkDeps, AgentSdkLog, SeededSessionDecision, TurnStreamContext } from "#src/contract/agent-sdk-backend.ts";
import type { IdleAbort } from "#src/contract/http.ts";
import type { PlannedResponseFormat } from "#src/contract/structured.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { normalizeStructuredValue } from "#src/plan/reply.ts";
import { requireStructuredPlan } from "#src/plan/structured.ts";
import { classifyHttpStatus } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { isIdleTrip, turnAbortSignal } from "../http/idle-timeout.ts";
import { resolvedScrubSet, sanitizeApiError } from "../http/sanitize.ts";
import { captureOf } from "../v4/fetch.ts";
import { emitTurnReceipts } from "../v4/result.ts";
import { toAnthImageBlock } from "../wire/anth-image-block.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import { redactSecretsFromText } from "../wire/openai-body.ts";
import { agentSdkVariantMetadata } from "../wire/provider-metadata.ts";
import type { SessionCache } from "./session/index.ts";
import { NO_SAVED_TOTALS } from "./session/index.ts";
import { isTerminalToolCall, terminalToolOptions, toTerminalCall } from "./terminal-tools.ts";
import { buildSystemPrompt, disciplineOptions, hookContextOf, MCP_NAMESPACE, tailSystemOptions, toSdkGeneration } from "./translate.ts";
import { classifyAssistantError, classifyResultSubtype, classifyTerminalReason } from "./verify.ts";
import { assertSdkMessageRead, isQueryAbort } from "./wire-read.ts";

/** The SDK query options for a turn's structured request: the planned schema as `outputFormat`, refused before
 *  the spawn when it does not fit, and nothing for a turn that asks for none. The agent-sdk carries only the native
 *  format, so the plan's vehicle is always `response-format`. */
function sdkOutputFormatOf(
  connection: Resolved,
  format: ResponseFormat | undefined,
  label: string,
): { readonly options: { outputFormat?: { type: "json_schema"; schema: Record<string, unknown> } }; readonly planned: PlannedResponseFormat | undefined } {
  if (format === undefined) {
    return { options: {}, planned: undefined };
  }
  const planned = requireStructuredPlan(connection, { formats: [format] }, label).responseFormat;
  if (planned === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the structured plan carried no payload`, model: connection.model });
  }
  return { options: { outputFormat: { type: "json_schema", schema: planned.schema } }, planned };
}

/** chatId-derived metadata label only — never the user's chat title text. */
function sdkChatTitle(chatId: ChatId | undefined): string {
  return chatId !== undefined ? `orb:${chatId}` : "orbweaver";
}
const CONTEXT_USAGE_PROBE_TIMEOUT_MS = 2000;
const ANTHROPIC_PREFIX_RE = /^anthropic\//u;
const DEFAULT_CHAT_TOOL_ROUNDS = 4;
// A structured turn floors at 2: the runtime's own schema-validation retry consumes a turn.
const STRUCTURED_MIN_TURNS = 2;
// A TERMINAL-tool turn floors at 2 as the degrade budget: a failed stop costs a CALL, never a BEAT (D112 (2b)).
const TERMINAL_MIN_TURNS = 2;
const TRUNCATED_TERMINAL_REASON = "stream_truncated";
const OUTPUT_CAP_ERROR: SDKAssistantMessageError = "max_output_tokens";
// The Messages API's own stop word for a capped reply; the shared finish fold maps it to `length`.
const OUTPUT_CAP_STOP_REASON = "max_tokens";
const TEXT_BLOCK = "text";
const USER_ROLE = "user";

function chatMaxTurns(req: AgentSdkChatRequest): number {
  const toolTurns = req.toolServer !== undefined ? 1 + (req.toolTurnLimit ?? DEFAULT_CHAT_TOOL_ROUNDS) : 1;
  const structuredFloor = req.responseFormat !== undefined ? STRUCTURED_MIN_TURNS : 1;
  const terminalFloor = (req.terminalTools?.length ?? 0) > 0 ? TERMINAL_MIN_TURNS : 1;
  return Math.max(toolTurns, structuredFloor, terminalFloor);
}

type MountedOptions = Pick<Options, "mcpServers" | "hooks" | "allowedTools">;

// The caller's round gate as a `PostToolBatch` hook: the runtime asks it after each round's calls, and a reason stops
// the loop there with `continue: false`, the same stop the terminal channel uses, so the result frame still carries
// the round's reply and usage.
function roundGateHook(gate: () => Promise<string | null>): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PostToolBatch") {
      return {};
    }
    const reason = await gate();
    return reason === null ? {} : { continue: false, stopReason: reason };
  };
}

/** Mount the domain's in-process MCP tool server (the STATEFUL tool channel), and its round gate when it has one. */
function chatToolOptions(req: AgentSdkChatRequest, turnId: string, log: AgentSdkLog): MountedOptions {
  if (req.toolServer === undefined) {
    return {};
  }
  log.info(
    { turnId, mcpNamespace: MCP_NAMESPACE, toolTurnLimit: req.toolTurnLimit ?? DEFAULT_CHAT_TOOL_ROUNDS },
    "agent-sdk: chat turn mounts the in-process tool server",
  );
  return {
    mcpServers: { [MCP_NAMESPACE]: req.toolServer as McpSdkServerConfigWithInstance },
    allowedTools: [`mcp__${MCP_NAMESPACE}__*`],
    ...(req.toolRoundGate === undefined ? {} : { hooks: { ["PostToolBatch"]: [{ hooks: [roundGateHook(req.toolRoundGate)] }] } }),
  };
}

/** UNION the channel fragments instead of spreading them (a spread lets the later fragment DELETE the earlier
 *  one's whole map). The per-key merge stays a SPREAD, never `Object.assign` — `__proto__` would land as an own key. */
function mergeMountedOptions(...fragments: readonly Partial<MountedOptions>[]): MountedOptions {
  const merged: MountedOptions = {};
  for (const { hooks, mcpServers, allowedTools } of fragments) {
    if (mcpServers !== undefined) {
      merged.mcpServers = { ...merged.mcpServers, ...mcpServers };
    }
    if (allowedTools !== undefined) {
      merged.allowedTools = [...(merged.allowedTools ?? []), ...allowedTools];
    }
    if (hooks === undefined) {
      continue;
    }
    const acc: NonNullable<Options["hooks"]> = merged.hooks ?? {};
    for (const [event, matchers] of Object.entries(hooks) as [HookEvent, HookCallbackMatcher[] | undefined][]) {
      acc[event] = [...(acc[event] ?? []), ...(matchers ?? [])];
    }
    merged.hooks = acc;
  }
  return merged;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type UserContentBlock = { readonly type: "text"; readonly text: string } | AnthImageBlock;

/** The query prompt: a plain string, or, when images ride the user turn, the SDK's streaming-input form (one full
 *  `MessageParam`) so the model receives real image blocks. */
async function queryPromptOf(req: AgentSdkChatRequest, normalize: NormalizeImageBytes): Promise<string | AsyncIterable<SDKUserMessage>> {
  const images = req.promptImages ?? [];
  if (images.length === 0) {
    return req.prompt;
  }
  const blocks = await Promise.all(images.map((image) => toAnthImageBlock(image, normalize)));
  const content: UserContentBlock[] = [{ type: TEXT_BLOCK, text: req.prompt }, ...blocks];
  const message: SDKUserMessage = { type: USER_ROLE, message: { role: USER_ROLE, content }, parent_tool_use_id: null };
  return (async function* single(): AsyncIterable<SDKUserMessage> {
    await Promise.resolve();
    yield message;
  })();
}

export async function runChatTurn(req: AgentSdkChatRequest, deps: AgentSdkDeps, sessions: SessionCache, log: AgentSdkLog): Promise<ChatResult> {
  const { connection } = req;
  if (connection.capability.kind !== "generation") {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `agent-sdk chat: the connection's model is a ${connection.capability.kind} model` });
  }
  const generation = connection.capability.generation;
  const gen = toSdkGeneration(connection, generation, {
    params: req.params,
    posture: req.posture,
    terminalToolsAttached: (req.terminalTools ?? []).length > 0,
    // The request carries one user prompt, never a trailing assistant row.
    endsOnAssistant: false,
    prefillReasoning: req.prefillReasoning,
  });
  const warnings = [...gen.warnings, ...parallelToolWarnings(req), ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS["agent-sdk"]["agent-sdk"])];
  const { systemPrompt, dynamicHook } = systemChannels(req);
  const { resume, disposition, savedTotals } = await resolveResume(req, sessions);
  logSessionDecision(req.chatId, resume, disposition, log);

  using abort = turnAbortOf(req, deps.scheduleIdleTimeout);
  const chatId = req.chatId;
  const terminal = terminalToolOptions(req.terminalTools ?? [], gen.turnId, log);
  const structured = sdkOutputFormatOf(connection, req.responseFormat, `agent-sdk chat (${connection.model})`);
  captureAgentSdkWire(req, deps, { systemPrompt, dynamicHook, resume, gen, terminalMounted: terminal !== null });
  await using lease = deps.execution.open(
    connection,
    {
      prompt: await queryPromptOf(req, deps.normalizeImageBytes),
      options: {
        ...disciplineOptions(deps.childEnv(connection, gen.envOverrides)),
        ...gen.options,
        ...mergeMountedOptions(dynamicHook, chatToolOptions(req, gen.turnId, log), terminal ?? {}),
        ...structured.options,
        includePartialMessages: req.onDelta !== undefined,
        model: connection.model,
        maxTurns: chatMaxTurns(req),
        // A chatless turn is never resumed, so its transcript stays out of the session store.
        ...(chatId !== undefined ? { sessionStore: sessions.store } : {}),
        ...(resume !== undefined ? { resume } : {}),
        ...(systemPrompt !== undefined ? { systemPrompt } : {}),
        title: sdkChatTitle(chatId),
      },
    },
    abort.signal,
  );
  const stream = lease.query;

  const result = await consumeTurnStream(
    abort.bound(stream),
    {
      turnId: gen.turnId,
      onObservedResult: (observed) => observeChatResult(req, observed),
      model: connection.model,
      providerId: connection.providerId,
      savedTotals,
      disposition,
      now: deps.now,
      structured: structured.planned,
      captureTerminalTools: terminal !== null,
      // What the runtime was TOLD (B1): thinking off is `none`; a set effort is the word; nothing set is unrecorded.
      appliedEffort: gen.options.thinking?.type === "disabled" ? "none" : (gen.options.effort ?? null),
      stderrTail: lease.stderrTail,
      safeErrorMessage: lease.safeErrorMessage,
      settleExecution: () => lease[Symbol.asyncDispose](),
      signal: lease.signal,
      probeContextUsage: () => probeContextUsage(stream, deps, lease.safeErrorMessage),
      ...(chatId !== undefined ? { chatId } : {}),
      ...(req.onEvent !== undefined ? { onEvent: req.onEvent } : {}),
      ...(req.onDelta !== undefined ? { onDelta: req.onDelta } : {}),
      ...(chatId !== undefined ? { onSessionId: (sessionId: AgentSdkSessionId): void => sessions.record(chatId, connection.connectionId, sessionId) } : {}),
      // What the record states is what the fit and the request used: the capability's own window (a guessed one is no
      // figure, so the runtime's report fills it) and the cap this turn was held under.
      resolvedContextWindow: contextLimitSource(generation) === "guessed" ? null : generation.context.window,
      resolvedMaxOutputTokens: gen.knobs.maxOutputTokens ?? outputCeilingOf(generation) ?? null,
      secrets: resolvedScrubSet(connection),
    },
    log,
  );
  // The pair rides the shared canon like the four hosted wires. The warnings array is final HERE (the
  // funnel's drops, the translator's second gate, the tool and prefill drops are all computed above the
  // spawn, and `consumeTurnStream` adds none), so the emit waits only for `result.usage` — and like the
  // hosted wires, a turn that throws before its result emits nothing.
  emitTurnReceipts({
    log: log.base,
    knobs: gen.knobs,
    generation,
    api: req.api,
    providerId: connection.providerId,
    requestedModel: connection.model,
    requestedParams: { ...req.params },
    usage: result.usage,
    warnings,
  });
  return appendWarnings(result, warnings, deps.now(), req.onEvent);
}

/** The abort a turn's subprocess takes, and the frames the turn reads. A side-generation item often has no caller
 *  signal and nothing else waits on it, so a wedged subprocess would pin its batch forever: it takes the same idle
 *  ceiling the HTTP wires use. */
function turnAbortOf(
  req: AgentSdkChatRequest,
  scheduleIdleTimeout: AgentSdkDeps["scheduleIdleTimeout"],
): {
  readonly signal: AbortSignal;
  readonly bound: (stream: AsyncIterable<SDKMessage>) => AsyncIterable<SDKMessage>;
  readonly [Symbol.dispose]: () => void;
} {
  const idle = req.posture === "side-gen" ? turnAbortSignal(req.signal, req.connection.features.requestTimeoutMs, scheduleIdleTimeout) : undefined;
  const signal = idle?.signal ?? req.signal;
  return {
    signal,
    bound: (stream) => (idle !== undefined ? idleBounded(stream, idle, req.connection.model) : stream),
    [Symbol.dispose]: (): void => idle?.dispose(),
  };
}

/** The turn's frames, each restarting the idle window. A window with no frame aborts the subprocess and fails the
 *  turn retryably even if the SDK's iterator never settles; the caller's own cancel stays a non-retryable abort. */
async function* idleBounded(stream: AsyncIterable<SDKMessage>, idle: IdleAbort, model: ModelId): AsyncGenerator<SDKMessage> {
  const tripped = new Promise<never>((_resolve, reject) => {
    idle.signal.addEventListener(
      "abort",
      () =>
        reject(
          isIdleTrip(idle.signal.reason)
            ? new ProviderError({ kind: "server", retryable: true, message: "agent-sdk: no frame within the idle ceiling; the turn was aborted", model })
            : new ProviderError({ kind: "aborted", retryable: false, message: "agent-sdk: the turn was cancelled", model }),
        ),
      { once: true },
    );
  });
  const frames = stream[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await Promise.race([frames.next(), tripped]);
      if (next.done === true) {
        return;
      }
      idle.reset();
      yield next.value;
    }
  } finally {
    idle.dispose();
  }
}

/** The Claude runtime takes no parallel-tool control (its query options have none), so a preset's
 *  `advanced.parallelToolCalls` cannot reach this wire. Announced only on a turn that carries tools: without
 *  tools the setting governs nothing on any wire. */
function parallelToolWarnings(req: AgentSdkChatRequest): ResolvedWarning[] {
  const carriesTools = req.toolServer !== undefined || (req.terminalTools?.length ?? 0) > 0;
  if (!carriesTools || req.params.advanced?.parallelToolCalls === undefined) {
    return [];
  }
  return [
    {
      code: "sampling_knob_dropped",
      knob: "parallelToolCalls",
      message: "parallelToolCalls ignored: the bundled Claude runtime exposes no parallel tool control on the agent-sdk wire",
    },
  ];
}

// Capture the SDK QUERY INPUT — the literal Anthropic body is built INSIDE the bundled subprocess. `hookContext`
// is the text the `UserPromptSubmit` hook injects beside the prompt: it is where a lifted tail system injection
// reaches the model, so a capture without it hides what the model was told.
function captureAgentSdkWire(
  req: AgentSdkChatRequest,
  deps: AgentSdkDeps,
  ctx: {
    systemPrompt: string | undefined;
    dynamicHook: Pick<Options, "hooks">;
    resume: string | undefined;
    gen: ReturnType<typeof toSdkGeneration>;
    terminalMounted: boolean;
  },
): void {
  captureOf(deps, { connection: req.connection, chatId: req.chatId, buddyStep: req.buddyStep, api: req.api, turnId: ctx.gen.turnId })?.sink({
    chatId: req.chatId,
    buddyStep: req.buddyStep,
    api: req.api,
    wire: req.connection.wire,
    providerId: req.connection.providerId,
    model: req.connection.model,
    body: {
      prompt: req.prompt,
      promptImages: req.promptImages?.length ?? 0,
      systemPrompt: ctx.systemPrompt ?? null,
      hookContext: ctx.dynamicHook.hooks === undefined || req.tailSystem === undefined ? null : hookContextOf(req.tailSystem),
      model: req.connection.model,
      resumed: ctx.resume !== undefined,
      maxTokens: ctx.gen.envOverrides.maxOutputTokens ?? null,
      maxContextTokens: ctx.gen.envOverrides.maxContextTokens ?? null,
      disableAutoCompact: ctx.gen.envOverrides.disableAutoCompact ?? false,
      toolsMounted: req.toolServer !== undefined,
      maxTurns: chatMaxTurns(req),
      structuredOutput: req.responseFormat !== undefined,
      terminalTools: req.terminalTools?.map((t) => t.name) ?? null,
      terminalToolsMounted: ctx.terminalMounted,
    },
  });
}

/** The system-region halves join the system prompt, where the prompt order put them; the system rows below the
 *  history ride the `UserPromptSubmit` hook beside the prompt. */
function systemChannels(req: AgentSdkChatRequest): { systemPrompt: string | undefined; dynamicHook: Pick<Options, "hooks"> } {
  return { systemPrompt: buildSystemPrompt(req.systemPrompt), dynamicHook: req.tailSystem === undefined ? {} : tailSystemOptions(req.tailSystem) };
}

type ResumeTarget =
  | { readonly resume: AgentSdkSessionId; readonly disposition: Exclude<SeededSessionDecision["disposition"], "fresh" | "cleared"> }
  | { readonly resume: undefined; readonly disposition: "fresh" | "cleared" };

type ResumeDecision = ResumeTarget & { readonly savedTotals: AgentSdkSessionTotals | null };

async function resolveResume(req: AgentSdkChatRequest, sessions: SessionCache): Promise<ResumeDecision> {
  const decided = await resolveResumeId(req, sessions);
  // Read before the spawn: the runtime appends this turn's own `cost-state` entry to the same transcript.
  const savedTotals = decided.resume !== undefined ? await sessions.savedTotals(decided.resume) : NO_SAVED_TOTALS;
  return { ...decided, savedTotals };
}

async function resolveResumeId(req: AgentSdkChatRequest, sessions: SessionCache): Promise<ResumeTarget> {
  if (req.chatId === undefined) {
    return { resume: undefined, disposition: "fresh" };
  }
  if (req.seed !== undefined) {
    const decision = await sessions.ensureSeededSession(req.chatId, req.connection.connectionId, req.seed);
    return decision.sessionId === null
      ? { resume: undefined, disposition: decision.disposition }
      : { resume: decision.sessionId, disposition: decision.disposition };
  }
  const recorded = sessions.resolveResumeId(req.chatId, req.connection.connectionId);
  return recorded === undefined ? { resume: undefined, disposition: "fresh" } : { resume: recorded, disposition: "resumed" };
}

function logSessionDecision(
  chatId: ChatId | undefined,
  resume: AgentSdkSessionId | undefined,
  disposition: SeededSessionDecision["disposition"],
  log: AgentSdkLog,
): void {
  if (chatId === undefined || disposition === "resumed" || disposition === "fresh") {
    return;
  }
  log.session({ chatId, sessionId: resume ?? null, disposition });
}

function appendWarnings(result: ChatResult, warnings: readonly ResolvedWarning[], at: number, onEvent: ((event: ChatEvent) => void) | undefined): ChatResult {
  if (warnings.length === 0) {
    return result;
  }
  const events = warnings.map((warning): ChatEvent => ({ kind: "warning", at, ...warning }));
  for (const event of events) {
    onEvent?.(event);
  }
  return { ...result, events: [...result.events, ...events] };
}

function toContextUsage(res: SDKControlGetContextUsageResponse): ContextUsage {
  return { totalTokens: res.totalTokens, maxTokens: res.maxTokens, percentage: res.percentage, model: res.model };
}

/** Bounded context-fill probe: a timeout or a failed control call resolves `undefined`; an abort rejects. The runtime's
 *  refusal can quote the credential, so the logged text is the lease's scrubbed projection. */
async function probeContextUsage(
  query: Query,
  deps: Pick<AgentSdkDeps, "scheduleTimeout" | "log">,
  safeErrorMessage: AgentSdkQueryLease["safeErrorMessage"],
): Promise<ContextUsage | undefined> {
  if (typeof query.getContextUsage !== "function") {
    return;
  }
  let cancelTimer: (() => void) | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    cancelTimer = deps.scheduleTimeout(() => resolve(undefined), CONTEXT_USAGE_PROBE_TIMEOUT_MS);
  });
  let usage: ContextUsage | undefined;
  try {
    const res = await Promise.race([query.getContextUsage(), timeout]);
    usage = res !== undefined ? toContextUsage(res) : undefined;
  } catch (error) {
    // An abort is the query ending and propagates. Everything else stays contained by design: the SDK exports only its
    // abort class, and a failed control call rejects with a plain Error, so no class exists to narrow to. Context fill
    // is an optional sidecar that never governs the turn result, so the failure is logged and the sidecar omitted.
    if (isQueryAbort(error)) {
      throw error;
    }
    deps.log.warn({ err: safeErrorMessage(error) }, "agent-sdk: the context-usage probe failed; the turn reports no context fill");
  } finally {
    cancelTimer?.();
  }
  return usage;
}

/** Reduce an SDK message stream into a `ChatResult`; throws `ProviderError` on any failure result. A stream
 *  that ends without a `result` frame is a TRUNCATED turn and a retryable provider fault. */
async function consumeTurnStream(stream: AsyncIterable<SDKMessage>, ctx: TurnStreamContext, log: AgentSdkLog): Promise<ChatResult> {
  const acc = new TurnAccumulator(ctx, log);
  let streamFailure: unknown;
  try {
    for await (const message of stream) {
      assertSdkMessageRead(message);
      if (typeof message.session_id === "string" && message.session_id.length > 0) {
        acc.observeSessionId(agentSdkSessionIdSchema.parse(message.session_id));
      }
      dispatch(acc, message);
    }
  } catch (error) {
    streamFailure = error;
  }

  if (acc.sawTerminalFrame && ctx.onObservedResult !== undefined) {
    const captured: Promise<void> = ctx.onObservedResult(acc.snapshot());
    await captured;
  }
  if (streamFailure !== undefined) {
    return finishTurnWithError(acc, streamFailure);
  }
  if (!acc.sawTerminalFrame && ctx.signal.aborted) {
    return finishTurnWithError(acc, new ProviderError({ kind: "aborted", retryable: false, message: "agent-sdk: the turn was cancelled", model: ctx.model }));
  }
  if (!acc.sawTerminalFrame) {
    return finishTurnWithError(
      acc,
      new ProviderError({
        kind: "truncated",
        retryable: true,
        message: "agent-sdk: the message stream ended without a result frame (truncated turn)",
        model: ctx.model,
        terminalReason: TRUNCATED_TERMINAL_REASON,
        ...(acc.errorSessionId !== undefined ? { sessionId: acc.errorSessionId } : {}),
      }),
    );
  }
  // A structured turn's payload is the `structured_output` frame; the prose beside it is never read as the payload.
  if (ctx.structured !== undefined && acc.structuredOutput === undefined) {
    return finishTurnWithError(
      acc,
      new ProviderError({
        kind: "invalid",
        retryable: false,
        message: "agent-sdk: the turn asked for structured output and produced no structured_output frame",
        model: ctx.model,
      }),
    );
  }
  return await finishWithContextUsage(acc, ctx.probeContextUsage);
}

async function finishTurnWithError(acc: TurnAccumulator, error: unknown): Promise<never> {
  await acc.ctx.settleExecution?.();
  return acc.finishWithError(error);
}

async function finishWithContextUsage(acc: TurnAccumulator, probe: (() => Promise<ContextUsage | undefined>) | undefined): Promise<ChatResult> {
  let contextUsage: ContextUsage | undefined;
  try {
    contextUsage = await probe?.();
  } catch (error) {
    // Only an abort leaves the probe; it ends the turn as the cancel it is, mapped like a stream failure.
    return await finishTurnWithError(acc, error);
  }
  return acc.finish(contextUsage);
}

function dispatch(acc: TurnAccumulator, message: SDKMessage): void {
  switch (message.type) {
    case "assistant":
      handleAssistant(acc, message);
      break;
    case "system":
      handleSystem(acc, message);
      break;
    case "rate_limit_event":
      handleRateLimitEvent(acc, message);
      break;
    case "auth_status":
      handleAuthStatus(acc, message);
      break;
    case "result":
      handleResult(acc, message);
      break;
    case "stream_event":
      handleStreamEvent(acc, message);
      break;
    case "user":
    case "tool_progress":
    case "tool_use_summary":
    case "prompt_suggestion":
    case "conversation_reset":
      acc.log.debug({ messageType: message.type }, "agent-sdk: unhandled sdk message type");
      break;
  }
}

type Narrow<K extends SDKMessage["type"]> = Extract<SDKMessage, { type: K }>;

/** The normalized-core half the `result` frame fills. ABSENCE IS NULL, NEVER ZERO on the billed axes. */
interface UsageAcc {
  tokensIn: number | null;
  tokensOut: number | null;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  costUsd: number | null;
}

/** The agent-sdk-only facts that ride `providerMetadata[<providerId>]` (§8.4-7). */
interface SdkMetadata {
  cacheCreation5mTokens: number | null;
  cacheCreation1hTokens: number | null;
  webSearchRequests: number;
  warmSpareClaimed: boolean | null;
  sdkSessionId: AgentSdkSessionId | null;
  apiKeySource: string | null;
  servedModel: string | null;
}

/** Owns all turn-local state; `finish()`/`finishWithError()` are the only exits. */
class TurnAccumulator {
  reply = "";
  structuredOutput: unknown;
  reasoning = "";
  sessionId: AgentSdkSessionId | null = null;
  stopReason: string | null = null;
  terminalReason: string | null = null;
  private terminalFrames = 0;
  ttftMs: number | null = null;
  durationApiMs: number | null = null;
  apiErrorStatus: number | null = null;
  numTurns = 0;
  rateLimit: RateLimitSnapshot | null = null;
  /** The model the init frame says the runtime runs this request as. */
  runtimeModel: string | null = null;
  reasoningTokens: number | null = null;
  redactedThinkingBlocks = 0;
  /** A model call stopped on the output cap, so the runtime continued the reply (see the file header). */
  outputCapReached = false;
  lastRetryError: SDKAssistantMessageError | undefined;
  /** The code on the runtime's synthetic API-error assistant frame, and the upstream request id it names. */
  assistantError: SDKAssistantMessageError | undefined;
  requestId: string | undefined;
  /** The operator label of a failed result, for the `provider.error` line (the message carries runtime text). */
  failureLabel: string | undefined;
  readonly terminalToolCalls: ToolCallInput[] = [];
  readonly events: ChatEvent[] = [];
  readonly usageAcc: UsageAcc = {
    tokensIn: null,
    tokensOut: null,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    contextWindow: null,
    maxOutputTokens: null,
    costUsd: null,
  };
  readonly meta: SdkMetadata = {
    cacheCreation5mTokens: null,
    cacheCreation1hTokens: null,
    webSearchRequests: 0,
    warmSpareClaimed: null,
    sdkSessionId: null,
    apiKeySource: null,
    servedModel: null,
  };
  readonly startedAt: number;
  readonly ctx: TurnStreamContext;
  readonly log: AgentSdkLog;

  constructor(ctx: TurnStreamContext, log: AgentSdkLog) {
    this.ctx = ctx;
    this.log = log;
    this.startedAt = ctx.now();
  }

  private buildUsage(): ChatUsage {
    return {
      model: this.ctx.model,
      servedModel: this.meta.servedModel,
      tokenDetails: null,
      ...this.usageAcc,
      reasoningTokens: this.reasoningTokens,
      costDetails: null,
      // A subscription's SDK-computed price is notional — no invoice exists (§8.4-7 (a)).
      costProvenance: this.usageAcc.costUsd !== null ? "estimated" : "unrecorded",
    };
  }

  markTerminalFrame(): void {
    this.terminalFrames += 1;
  }

  get sawTerminalFrame(): boolean {
    return this.terminalFrames > 0;
  }

  observeSessionId(id: AgentSdkSessionId): void {
    const firstSighting = this.sessionId === null;
    this.sessionId = id;
    this.meta.sdkSessionId = id;
    if (firstSighting) {
      this.ctx.onSessionId?.(id);
    }
  }

  emit(event: ChatEvent): void {
    this.events.push(event);
    this.ctx.onEvent?.(event);
  }

  private logTurn(ok: boolean, contextUsage?: ContextUsage): void {
    this.log.turn({
      ...(this.ctx.turnId !== undefined ? { turnId: this.ctx.turnId } : {}),
      ...(this.ctx.chatId !== undefined ? { chatId: this.ctx.chatId } : {}),
      ...(this.sessionId !== null ? { sessionId: this.sessionId } : {}),
      ...(this.meta.apiKeySource !== null ? { apiKeySource: this.meta.apiKeySource } : {}),
      requestedModel: this.ctx.model,
      ...(this.meta.servedModel !== null ? { servedModel: this.meta.servedModel } : {}),
      ...(this.ctx.disposition !== undefined ? { disposition: this.ctx.disposition } : {}),
      terminalReason: this.terminalReason,
      numTurns: this.numTurns,
      durationMs: this.ctx.now() - this.startedAt,
      ttftMs: this.ttftMs,
      ok,
      ...(contextUsage !== undefined ? { contextUsage } : {}),
      usage: {
        ...(this.usageAcc.tokensIn !== null ? { tokensIn: this.usageAcc.tokensIn } : {}),
        ...(this.usageAcc.tokensOut !== null ? { tokensOut: this.usageAcc.tokensOut } : {}),
        reasoningTokens: this.reasoningTokens,
        cacheReadTokens: this.usageAcc.cacheReadTokens,
        cacheWriteTokens: this.usageAcc.cacheWriteTokens,
        ...(this.usageAcc.costUsd !== null ? { costUsd: this.usageAcc.costUsd } : {}),
      },
    });
  }

  finish(contextUsage?: ContextUsage): ChatResult {
    this.logTurn(true, contextUsage);
    return this.snapshot(contextUsage, true);
  }

  snapshot(contextUsage?: ContextUsage, normalize = false): ChatResult {
    const planned = normalize ? this.ctx.structured : undefined;
    const structuredReply = planned === undefined ? undefined : JSON.stringify(normalizeStructuredValue(this.structuredOutput, planned));
    // The subscription's own receipts, narrowed to the closed per-provider sidecar the variant stores
    // (`backends/wire/provider-metadata.ts`). `apiKeySource` stays OUT of the record on purpose:
    // it is a turn-LOG canary (sub vs key) with no meaning on a stored generation.
    const providerMetadata = agentSdkVariantMetadata(this.ctx.providerId, {
      cacheCreation5mTokens: this.meta.cacheCreation5mTokens,
      cacheCreation1hTokens: this.meta.cacheCreation1hTokens,
      webSearchRequests: this.meta.webSearchRequests,
      warmSpareClaimed: this.meta.warmSpareClaimed,
      sdkSessionId: this.meta.sdkSessionId,
      servedModel: this.meta.servedModel,
      durationApiMs: this.durationApiMs,
      numTurns: this.numTurns,
      outputCapReached: this.outputCapReached,
    });
    return {
      reply: structuredReply ?? this.reply.trim(),
      ...(this.ctx.captureTerminalTools === true ? { toolCalls: this.terminalToolCalls } : {}),
      reasoning: this.reasoning,
      reasoningRedacted: this.redactedThinkingBlocks > 0,
      stopReason: this.stopReason,
      terminalReason: this.terminalReason,
      finishReason: normalizeFinishReason(this.stopReason ?? this.terminalReason),
      ttftMs: this.ttftMs,
      durationApiMs: this.durationApiMs,
      apiErrorStatus: this.apiErrorStatus,
      numTurns: this.numTurns,
      generationId: null,
      appliedEffort: this.ctx.appliedEffort,
      ...(contextUsage !== undefined ? { contextUsage } : {}),
      usage: this.buildUsage(),
      ...(providerMetadata !== undefined ? { providerMetadata } : {}),
      events: this.events,
      rateLimit: this.rateLimit,
    };
  }

  finishWithError(error: unknown): never {
    throw this.logAndBuildError(error);
  }

  private logAndBuildError(error: unknown): ProviderError {
    const perr = this.toProviderError(error);
    this.logTurn(false);
    // A spawn death, a transport fault, and the message stream ending with no result frame are one class: the child
    // died mid-turn, and its last stderr words are the diagnosis.
    const spawnDeath = perr.kind === "server" || perr.kind === "unknown" || perr.kind === "truncated";
    const tail = spawnDeath ? this.ctx.stderrTail?.() : undefined;
    this.log.error(perr, {
      ...(tail !== undefined && tail.length > 0 ? { stderrTail: tail } : {}),
      ...(this.failureLabel !== undefined ? { label: this.failureLabel } : {}),
    });
    return perr;
  }

  get errorSessionId(): AgentSdkSessionId | undefined {
    return this.sessionId ?? undefined;
  }

  private toProviderError(error: unknown): ProviderError {
    if (error instanceof ProviderError) {
      return error;
    }
    const sessionId = this.errorSessionId;
    const kind = isQueryAbort(error) ? "aborted" : "server";
    const safe = this.ctx.safeErrorMessage?.(error) ?? sanitizeApiError(redactSecretsFromText(messageOf(error), this.ctx.secrets));
    return new ProviderError({
      kind,
      retryable: kind === "server",
      message: safe,
      model: this.ctx.model,
      ...(sessionId !== undefined ? { sessionId } : {}),
      cause: new Error(safe),
    });
  }
}

function handleAssistant(acc: TurnAccumulator, message: Narrow<"assistant">): void {
  acc.stopReason = message.message.stop_reason ?? acc.stopReason;
  // The code belongs to the model call this frame reports: a later clean frame clears an earlier leg's code,
  // so only the synthetic error frame that immediately precedes a failed result can classify it.
  acc.assistantError = message.error;
  acc.requestId = message.request_id ?? acc.requestId;
  // A frame carrying an error code is the runtime's synthetic failure notice, not model output.
  const synthetic = message.error !== undefined;
  for (const block of message.message.content) {
    if (block.type === "text" && !synthetic) {
      acc.reply += block.text;
    } else if (block.type === "tool_use") {
      captureTerminalCall(acc, block);
    } else if (block.type === "thinking") {
      acc.reasoning += block.thinking;
    } else if (block.type === "redacted_thinking") {
      acc.redactedThinkingBlocks += 1;
    }
  }
}

function captureTerminalCall(acc: TurnAccumulator, block: { readonly id: string; readonly name: string; readonly input: unknown }): void {
  if (acc.ctx.captureTerminalTools !== true) {
    return;
  }
  const call = toTerminalCall(block);
  if (call !== null) {
    acc.terminalToolCalls.push(call);
  }
}

function handleSystem(acc: TurnAccumulator, message: Narrow<"system">): void {
  if (message.subtype === "compact_boundary") {
    handleCompactBoundary(acc, message);
  } else if (message.subtype === "api_retry") {
    handleApiRetry(acc, message);
  } else if (message.subtype === "status") {
    handleStatus(acc, message);
  } else if (message.subtype === "thinking_tokens") {
    acc.reasoningTokens = message.estimated_tokens;
  } else if (message.subtype === "model_refusal_fallback" || message.subtype === "model_refusal_no_fallback") {
    handleRefusal(acc, message);
  } else if (message.subtype === "init") {
    acc.meta.apiKeySource = message.apiKeySource;
    acc.meta.servedModel = message.model;
    acc.runtimeModel = message.model;
  }
}

function handleRefusal(
  acc: TurnAccumulator,
  message: (Narrow<"system"> & { subtype: "model_refusal_fallback" }) | (Narrow<"system"> & { subtype: "model_refusal_no_fallback" }),
): void {
  const retried = message.subtype === "model_refusal_fallback";
  acc.emit({
    kind: "refusal",
    at: acc.ctx.now(),
    model: message.original_model,
    category: message.api_refusal_category ?? null,
    explanation: message.api_refusal_explanation ?? null,
    retried,
    fallbackModel: retried ? message.fallback_model : null,
  });
  acc.log.refusal({ category: message.api_refusal_category ?? null, retried });
}

function handleCompactBoundary(acc: TurnAccumulator, message: Narrow<"system"> & { subtype: "compact_boundary" }): void {
  const meta = message.compact_metadata;
  acc.emit({
    kind: "compaction",
    at: acc.ctx.now(),
    trigger: meta.trigger,
    preTokens: meta.pre_tokens,
    postTokens: meta.post_tokens,
    durationMs: meta.duration_ms,
    preserved: meta.preserved_messages !== undefined || meta.preserved_segment !== undefined,
  });
  acc.log.info({ trigger: meta.trigger, preTokens: meta.pre_tokens, postTokens: meta.post_tokens }, "agent-sdk: context compacted");
}

function handleApiRetry(acc: TurnAccumulator, message: Narrow<"system"> & { subtype: "api_retry" }): void {
  acc.lastRetryError = message.error;
  acc.emit({
    kind: "api_retry",
    at: acc.ctx.now(),
    attempt: message.attempt,
    maxRetries: message.max_retries,
    retryDelayMs: message.retry_delay_ms,
    errorStatus: message.error_status,
  });
  const cls = classifyAssistantError(message.error);
  acc.log.retry({
    attempt: message.attempt,
    maxRetries: message.max_retries,
    errorStatus: message.error_status,
    sdkError: message.error,
    kind: cls.kind,
    authFailure: cls.kind === "auth_failed",
  });
  // Fail-fast: the runtime sometimes retries a non-retryable failure with exponential backoff.
  if (!cls.retryable) {
    throw new ProviderError({
      kind: cls.kind,
      retryable: false,
      message: `agent-sdk: backend returned a non-retryable error (${cls.kind}); aborting futile retry`,
      model: acc.ctx.model,
      detail: message.error,
      ...(acc.errorSessionId !== undefined ? { sessionId: acc.errorSessionId } : {}),
      ...(typeof message.error_status === "number" ? { apiErrorStatus: message.error_status } : {}),
    });
  }
}

function handleStatus(acc: TurnAccumulator, message: Narrow<"system"> & { subtype: "status" }): void {
  acc.emit({ kind: "status", at: acc.ctx.now(), status: message.status ?? "unknown", compactResult: message.compact_result });
  if (message.compact_result === "failed") {
    acc.log.compaction({ compactError: message.compact_error });
  }
}

function handleRateLimitEvent(acc: TurnAccumulator, message: Narrow<"rate_limit_event">): void {
  const info = message.rate_limit_info;
  const resetsAtMs = secondsToMs(info.resetsAt);
  const overageResetsAtMs = secondsToMs(info.overageResetsAt);
  const isUsingOverage = info.isUsingOverage;
  acc.rateLimit = {
    status: info.status,
    rateLimitType: info.rateLimitType,
    resetsAt: resetsAtMs,
    utilization: info.utilization,
    isUsingOverage,
    surpassedThreshold: info.surpassedThreshold,
    overageStatus: info.overageStatus,
    overageResetsAt: overageResetsAtMs,
    overageDisabledReason: info.overageDisabledReason,
    errorCode: info.errorCode,
  };
  acc.emit({
    kind: "rate_limit",
    at: acc.ctx.now(),
    status: info.status,
    rateLimitType: info.rateLimitType,
    resetsAt: resetsAtMs,
    utilization: info.utilization,
    isUsingOverage,
  });
  const banRisk = !(info.status === "allowed" && isUsingOverage !== true);
  acc.log.rateLimit(banRisk, {
    status: info.status,
    rateLimitType: info.rateLimitType,
    resetsAt: resetsAtMs,
    utilization: info.utilization,
    isUsingOverage: isUsingOverage ?? false,
    overageStatus: info.overageStatus,
    overageDisabledReason: info.overageDisabledReason,
    errorCode: info.errorCode,
  });
}

// The runtime's auth error is its own prose about the credential, and the event is spilled to disk with the turn's
// outcome, so it is scrubbed of the credential like every other runtime text this runner keeps.
function handleAuthStatus(acc: TurnAccumulator, message: Narrow<"auth_status">): void {
  const error = message.error === undefined ? undefined : sanitizeApiError(redactSecretsFromText(message.error, acc.ctx.secrets));
  acc.emit({ kind: "auth_status", at: acc.ctx.now(), isAuthenticating: message.isAuthenticating, error });
  acc.log.warn({ isAuthenticating: message.isAuthenticating, authError: error }, "agent-sdk: auth status change");
}

// Tokens come from the result's `usage`, never from `modelUsage`: a resumed session's `modelUsage` continues
// from the totals its transcript saved, so on every turn after the first it reports the whole session. `usage` covers only this turn's main loop, which is every call a tool-less orb turn makes.
// `input_tokens` is the UNCACHED part only; the normalized `tokensIn` is the whole prompt, as on every wire.
// A crash or startup-error result can carry an empty `usage`, so it is read through a Partial view: an absent
// billed count stays null, an absent cache count is 0.
function accumulateTurnTokens(acc: TurnAccumulator, usage: Partial<Narrow<"result">["usage"]>): void {
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  acc.usageAcc.tokensIn = usage.input_tokens === undefined ? null : usage.input_tokens + cacheRead + cacheWrite;
  acc.usageAcc.tokensOut = usage.output_tokens ?? null;
  acc.usageAcc.cacheReadTokens = cacheRead;
  acc.usageAcc.cacheWriteTokens = cacheWrite;
}

function accumulateUsage(acc: TurnAccumulator, message: Narrow<"result">): void {
  accumulateTurnTokens(acc, message.usage);
  for (const modelUsage of Object.values(message.modelUsage)) {
    acc.usageAcc.costUsd = (acc.usageAcc.costUsd ?? 0) + modelUsage.costUSD;
    acc.meta.webSearchRequests += modelUsage.webSearchRequests;
    acc.usageAcc.contextWindow = acc.ctx.resolvedContextWindow ?? Math.max(acc.usageAcc.contextWindow ?? 0, modelUsage.contextWindow);
    acc.usageAcc.maxOutputTokens = acc.ctx.resolvedMaxOutputTokens ?? Math.max(acc.usageAcc.maxOutputTokens ?? 0, modelUsage.maxOutputTokens);
  }
  // `costUSD` and `webSearchRequests` have no per-turn field: on a resumed turn they continue from the totals the
  // transcript saved, so this turn's own spend is the difference. An unreadable saved total leaves it unrecorded.
  const saved = acc.ctx.savedTotals;
  if (saved === null) {
    acc.usageAcc.costUsd = null;
  } else {
    acc.usageAcc.costUsd = acc.usageAcc.costUsd === null ? null : acc.usageAcc.costUsd - saved.costUsd;
    acc.meta.webSearchRequests -= saved.webSearchRequests;
  }
  // The SDK types `usage.cache_creation` as required, but it's absent when no prompt-cache write occurred —
  // read through a Partial view so the absence is a typed fact, not a dead guard.
  const usage: Partial<Narrow<"result">["usage"]> = message.usage;
  const cacheCreation = usage.cache_creation;
  if (cacheCreation !== undefined) {
    acc.meta.cacheCreation5mTokens = cacheCreation.ephemeral_5m_input_tokens;
    acc.meta.cacheCreation1hTokens = cacheCreation.ephemeral_1h_input_tokens;
  }
}

// A downgrade is a model THIS turn billed other than the one the runtime ran the request as. `modelUsage` continues a
// resumed session's saved totals, so a model counts only when its counters grew past them; with the saved totals
// unreadable the turn's own billing is unknowable and nothing is claimed. The init frame names the id the runtime
// resolved the request to: the connection's own id stays an alias when the model catalog was cold at resolve time.
function detectModelDowngrade(acc: TurnAccumulator, message: Narrow<"result">): void {
  const billed = billedThisTurn(message.modelUsage, acc.ctx.savedTotals);
  if (billed === null) {
    return;
  }
  const canonicalize = (m: string): string => m.replace(ANTHROPIC_PREFIX_RE, "");
  const requestedCanon = canonicalize(acc.runtimeModel ?? acc.ctx.model);
  const unexpected = billed.filter((m) => canonicalize(m) !== requestedCanon);
  if (unexpected.length > 0) {
    acc.meta.servedModel = billed.length === 1 ? (billed[0] ?? null) : null;
    acc.log.drift({ requested: acc.ctx.model, billed });
    acc.emit({ kind: "model_downgrade", at: acc.ctx.now(), requested: acc.ctx.model, billed });
  }
}

// A saved entry without token counts is compared by cost alone, so an unchanged notional cost reads as not billed:
// a missed downgrade, never a false one.
function billedThisTurn(modelUsage: Narrow<"result">["modelUsage"], saved: AgentSdkSessionTotals | null): string[] | null {
  if (saved === null) {
    return null;
  }
  return Object.entries(modelUsage)
    .filter(([model, usage]) => {
      const before = saved.models[model];
      return (
        before === undefined ||
        usage.costUSD > before.costUsd ||
        (before.inputTokens !== undefined && usage.inputTokens > before.inputTokens) ||
        (before.outputTokens !== undefined && usage.outputTokens > before.outputTokens)
      );
    })
    .map(([model]) => model);
}

// Firewall tripwire: with the tool-less config, permission_denials must be empty (a terminal tool's denial is
// the MECHANISM, not a leak, and is exempted).
function checkPermissionDenials(acc: TurnAccumulator, message: Narrow<"result">): void {
  // Typed required by the SDK, absent on the wire for a tool-less turn — same Partial view as `usage`.
  const result: Partial<Pick<Narrow<"result">, "permission_denials">> = message;
  const denials = result.permission_denials;
  if (denials === undefined || denials.length === 0) {
    return;
  }
  const toolNames = denials.map((d) => d.tool_name).filter((name) => !isTerminalToolCall(name));
  if (toolNames.length === 0) {
    return;
  }
  acc.emit({ kind: "permission_leak", at: acc.ctx.now(), toolNames });
  acc.log.leak({ model: acc.ctx.model, toolNames });
}

function handleResult(acc: TurnAccumulator, message: Narrow<"result">): void {
  acc.markTerminalFrame();
  acc.numTurns = message.num_turns;
  acc.terminalReason = message.terminal_reason ?? null;
  acc.stopReason = message.stop_reason ?? acc.stopReason;
  accumulateUsage(acc, message);
  detectModelDowngrade(acc, message);
  checkPermissionDenials(acc, message);
  if (message.subtype === "success") {
    acc.structuredOutput = message.structured_output;
    acc.ttftMs = message.ttft_ms ?? null;
    acc.durationApiMs = message.duration_api_ms;
    acc.apiErrorStatus = message.api_error_status ?? null;
    acc.meta.warmSpareClaimed = message.warm_spare_claimed ?? null;
    if (!message.is_error) {
      return;
    }
    if (acc.assistantError === OUTPUT_CAP_ERROR && acc.reply.trim().length > 0) {
      // The reply reached the cap and the runtime gave up continuing it: keep what it wrote, truncated.
      acc.outputCapReached = true;
      acc.stopReason = OUTPUT_CAP_STOP_REASON;
      return;
    }
  }
  throw buildResultError(acc, message);
}

// Classify a failed turn, most specific evidence first. A `success` result flagged `is_error` is the runtime's
// synthetic API-error turn (a model its CLI version cannot serve, a model that does not exist): the assistant
// frame before it names the SDK error code, and the result carries the upstream HTTP status. `unknown` is the
// code the runtime stamps when it has no better word, so the status outranks it.
function classifyResult(
  acc: TurnAccumulator,
  message: Narrow<"result">,
): { readonly classified: ReturnType<typeof classifyAssistantError>; readonly detail: string } {
  const rateLimited = acc.rateLimit?.status === "rejected" || acc.lastRetryError === "rate_limit";
  const specific: SDKAssistantMessageError | undefined = rateLimited ? "rate_limit" : (acc.assistantError ?? acc.lastRetryError);
  if (specific !== undefined && specific !== "unknown") {
    return { classified: classifyAssistantError(specific), detail: specific };
  }
  const status = message.subtype === "success" ? message.api_error_status : undefined;
  if (typeof status === "number") {
    return { classified: classifyHttpStatus(status), detail: `http_${status}` };
  }
  if (message.terminal_reason !== undefined) {
    return { classified: classifyTerminalReason(message.terminal_reason), detail: message.terminal_reason };
  }
  if (message.subtype === "success") {
    return { classified: { kind: "server", retryable: true }, detail: "is_error" };
  }
  return { classified: classifyResultSubtype(message.subtype), detail: message.subtype };
}

/** The runtime's own words for the failure: the error result's `errors`, or the flagged success's `result`
 *  text. `invalid` carries its message to the user, so this explains a rejected model — and, being upstream
 *  prose, it is scrubbed of this spawn's credential literals and then sanitized, in that order
 *  (`transport/trpc/error-mapping.ts`, "THE ONE KIND THAT DOES"). The same message reaches the auth_failed
 *  revoke audit row. */
function failureText(message: Narrow<"result">, secrets: ProviderScrubSet): string {
  const parts = message.subtype === "success" ? [message.result] : message.errors;
  return sanitizeApiError(redactSecretsFromText(parts.filter((part) => part.length > 0).join("; "), secrets));
}

function buildResultError(acc: TurnAccumulator, message: Narrow<"result">): ProviderError {
  const { classified, detail } = classifyResult(acc, message);
  const status = message.subtype === "success" ? message.api_error_status : undefined;
  // The label is operator vocabulary: it rides the `provider.error` log line, never the user's message.
  const label = `agent-sdk: turn failed (${message.subtype === "success" ? detail : message.subtype})`;
  acc.failureLabel = label;
  const text = failureText(message, acc.ctx.secrets);
  return new ProviderError({
    kind: classified.kind,
    retryable: classified.retryable,
    message: text.length > 0 ? text : label,
    model: acc.ctx.model,
    detail,
    ...(acc.errorSessionId !== undefined ? { sessionId: acc.errorSessionId } : {}),
    ...(message.terminal_reason !== undefined ? { terminalReason: message.terminal_reason } : {}),
    ...(typeof status === "number" ? { apiErrorStatus: status } : {}),
    ...(acc.requestId !== undefined ? { requestId: acc.requestId } : {}),
    ...(classified.kind === "rate_limit" && acc.rateLimit?.resetsAt !== undefined ? { resetsAt: acc.rateLimit.resetsAt } : {}),
  });
}

function handleStreamEvent(acc: TurnAccumulator, message: Narrow<"stream_event">): void {
  const raw = message.event;
  // The assistant frames carry no stop reason while streaming; a leg's own stop arrives on its `message_delta`.
  if (raw.type === "message_delta" && raw.delta.stop_reason === OUTPUT_CAP_STOP_REASON) {
    acc.outputCapReached = true;
    return;
  }
  if (raw.type !== "content_block_delta") {
    return;
  }
  const delta = raw.delta;
  const { onDelta } = acc.ctx;
  if (onDelta === undefined) {
    return;
  }
  if (delta.type === "text_delta") {
    onDelta({ kind: "text", text: delta.text });
    return;
  }
  if (delta.type === "thinking_delta") {
    // Stream-time only — handleAssistant is the canonical accumulation source.
    onDelta({ kind: "reasoning", text: delta.thinking });
  }
}
