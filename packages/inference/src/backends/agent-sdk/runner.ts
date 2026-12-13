// Chat-turn orchestration on the agent-sdk wire: the turn's SDK options, the spawn, the per-chat resume, the wire
// capture of the query input and the turn's log and span records. The message stream it reads reduces in
// `packages/inference/src/backends/agent-sdk/turn-stream.ts`.

import type { HookCallback, Options, Query, SDKMessage, SDKUserMessage, SessionStore } from "@anthropic-ai/claude-agent-sdk";
import { HOOK_EVENTS } from "@anthropic-ai/claude-agent-sdk";
import { contextLimitSource, outputCeilingOf, WIRE } from "@orb/contracts/inference";
import type { ChatId, InferenceTurnId, ModelId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { emitTurnSpanEvents, isIdleTrip, observeChatResult, resolvedScrubSet, turnAbortSignal } from "#backends/http";
import { captureOf, emitTurnReceipts, warningEvents } from "#backends/language-model";
import { CHAT_REQUEST_WITNESS, foldUnnamedFields, ownServerRefusals, requestFieldWarnings, toAnthImageBlock, witnessBook } from "#backends/wire";
import type {
  AgentSdkChatRequest,
  AgentSdkSessionId,
  AgentSdkSessionTotals,
  AnthImageBlock,
  ChatEvent,
  ChatResult,
  FinishedChatResult,
  ProviderScrubSet,
  Resolved,
  ScrubbedText,
  ScrubbedWarning,
} from "#contract";
import { generationReadOf, ownText, ProviderError, postureFactsOf, postureOfRequest } from "#contract";
import type { IdleAbort, WitnessLog } from "#src/contract/http.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { AnthropicCacheDirective, NormalizeImageBytes } from "#src/contract/wire.ts";
import { EPHEMERAL } from "#src/contract/wire.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import { requireStructuredPlan } from "#src/plan/structured.ts";
import { planParallelControl } from "#src/plan/tools.ts";
import type { AgentSdkDeps, AgentSdkLog, SeededSessionDecision, UnseededDisposition } from "./contract.ts";
import { HOST_CONTEXT_PLUGIN_NAME } from "./runtime-plugin.ts";
import type { SessionCache } from "./session/index.ts";
import { NO_SAVED_TOTALS } from "./session/index.ts";
import { terminalToolOptions } from "./terminal-tools.ts";
import { buildSystemPrompt, disciplineOptions, hookContextOf, MCP_NAMESPACE, mcpToolPrefix, tailSystemOptions, toSdkGeneration } from "./translate.ts";
import { TURN_CANCELLED_MESSAGE } from "./turn-failure-copy.ts";
import { consumeTurnStream } from "./turn-stream.ts";

// The turn's structured plan: the payload schema and the terminal tools, refused before the spawn when they do not
// fit, and nothing for a turn that asks for neither. The planned schema rides as `outputFormat` (the agent-sdk carries
// only the native format, so the payload's vehicle is always `response-format`), and the planned tools are what the
// terminal mount declares.
function sdkStructuredPlanOf(
  connection: Resolved,
  req: Pick<AgentSdkChatRequest, "responseFormat" | "terminalTools">,
  label: ScrubbedText,
): { readonly options: { outputFormat?: { type: "json_schema"; schema: Record<string, unknown> } }; readonly plan: StructuredPlan | undefined } {
  const formats = req.responseFormat === undefined ? [] : [req.responseFormat];
  const tools = req.terminalTools ?? [];
  if (formats.length === 0 && tools.length === 0) {
    return { options: {}, plan: undefined };
  }
  const plan = requireStructuredPlan(connection, { formats, tools }, label);
  const planned = plan.responseFormat;
  if (formats.length > 0 && planned === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: the structured plan carried no payload`, model: connection.model });
  }
  return { options: planned === undefined ? {} : { outputFormat: { type: "json_schema", schema: planned.schema } }, plan };
}

function foldedAgainst(result: ChatResult, plan: StructuredPlan | undefined): ChatResult {
  return plan === undefined ? result : structuredChatResult(result, plan);
}

// chatId-derived metadata label only — never the user's chat title text.
function sdkChatTitle(chatId: ChatId | undefined): string {
  return chatId !== undefined ? `orb:${chatId}` : "orbweaver";
}
const DEFAULT_CHAT_TOOL_ROUNDS = 4;
// A structured turn floors at 2: the runtime's own schema-validation retry consumes a turn.
const STRUCTURED_MIN_TURNS = 2;
// A TERMINAL-tool turn floors at 2 as the degrade budget: a failed stop costs a CALL, never a BEAT (D112).
const TERMINAL_MIN_TURNS = 2;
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

// Mount the domain's in-process MCP tool server (the STATEFUL tool channel), and its round gate when it has one.
function chatToolOptions(req: AgentSdkChatRequest, turnId: InferenceTurnId, log: AgentSdkLog): MountedOptions {
  if (req.toolServer === undefined) {
    return {};
  }
  log.info(
    { turnId, mcpNamespace: MCP_NAMESPACE, toolTurnLimit: req.toolTurnLimit ?? DEFAULT_CHAT_TOOL_ROUNDS },
    "agent-sdk: chat turn mounts the in-process tool server",
  );
  return {
    mcpServers: { [MCP_NAMESPACE]: req.toolServer },
    allowedTools: [`${mcpToolPrefix(MCP_NAMESPACE)}*`],
    ...(req.toolRoundGate === undefined ? {} : { hooks: { ["PostToolBatch"]: [{ hooks: [roundGateHook(req.toolRoundGate)] }] } }),
  };
}

// UNION the channel fragments instead of spreading them (a spread lets the later fragment DELETE the earlier
// one's whole map). The per-key merge stays a SPREAD, never `Object.assign` — `__proto__` would land as an own key.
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
    for (const event of HOOK_EVENTS) {
      const matchers = hooks[event];
      if (matchers !== undefined) {
        acc[event] = [...(acc[event] ?? []), ...matchers];
      }
    }
    merged.hooks = acc;
  }
  return merged;
}

type UserContentBlock = { readonly type: "text"; readonly text: string; readonly ["cache_control"]?: typeof RUNTIME_CACHE_DIRECTIVE } | AnthImageBlock;

// The one breakpoint this backend places beside the runtime's own: the runtime marks two system blocks and the last
// message, and the Messages API takes four. It carries the runtime's lifetime, because a longer-lived breakpoint after
// the runtime's shorter-lived system markers is refused.
const RUNTIME_CACHE_DIRECTIVE = { type: EPHEMERAL } as const satisfies AnthropicCacheDirective;

// The prompt's text blocks: one, or two split where the cache depth pins the prompt, the first marked. The blocks
// join to the prompt's own text, so the transcript the runtime records reads the same either way.
function promptTextBlocks(req: AgentSdkChatRequest): readonly UserContentBlock[] {
  const at = req.promptPinnedLength;
  if (at === undefined) {
    return [{ type: TEXT_BLOCK, text: req.prompt }];
  }
  return [
    { type: TEXT_BLOCK, text: req.prompt.slice(0, at), cache_control: RUNTIME_CACHE_DIRECTIVE },
    { type: TEXT_BLOCK, text: req.prompt.slice(at) },
  ];
}

// What holds the prompt's stream: `loaded` answers whether the spawn's host-context plugin is on the runtime's own list,
// and `ended` resolves when the run has produced its result (or was cancelled), the point the SDK's own single-turn
// string prompt closes the runtime's input.
interface PromptGate {
  readonly loaded: PromiseWithResolvers<boolean>;
  readonly ended: PromiseWithResolvers<void>;
}

// The query prompt, always the SDK's streaming-input form (one full `MessageParam`): the model receives real image blocks
// and the marked block, and the message waits on the gate, so the runtime is sent nothing until the spawn plugin is
// known to be loaded (`afterHostContextPlugin`). A turn the check refused ends the stream with no message. The stream
// stays open until the run ends, so the runtime's input closes then, as it does for a string prompt.
async function queryPromptOf(req: AgentSdkChatRequest, normalize: NormalizeImageBytes, gate: PromptGate): Promise<AsyncIterable<SDKUserMessage>> {
  const blocks = await Promise.all((req.promptImages ?? []).map((image) => toAnthImageBlock(image, normalize)));
  const content: UserContentBlock[] = [...promptTextBlocks(req), ...blocks];
  const message: SDKUserMessage = { type: USER_ROLE, message: { role: USER_ROLE, content }, parent_tool_use_id: null };
  return (async function* single(): AsyncIterable<SDKUserMessage> {
    if (await gate.loaded.promise) {
      yield message;
      await gate.ended.promise;
    }
  })();
}

// The runtime skips a plugin path it cannot read without an error, and then sends every host-context reminder. The files
// are checked before each spawn; a delete after that check, or a runtime that refuses the plugin, is caught here: the
// stream waits on the runtime's own list of the plugins it loaded, and the prompt (`queryPromptOf`) is released only when
// the spawn plugin is on it. A failure reads through the turn's own failure path, which scrubs and classifies it.
async function* afterHostContextPlugin(query: AsyncIterable<SDKMessage> & Pick<Query, "reloadPlugins">, gate: PromptGate): AsyncGenerator<SDKMessage, void> {
  let loaded = false;
  try {
    const reloaded = await query.reloadPlugins();
    loaded = reloaded.plugins.some((plugin) => plugin.name === HOST_CONTEXT_PLUGIN_NAME);
  } finally {
    gate.loaded.resolve(loaded);
    if (!loaded) {
      gate.ended.resolve();
    }
  }
  if (!loaded) {
    throw new ProviderError({
      kind: "server",
      retryable: true,
      message: ownText`agent-sdk: the host-context plugin did not load, so the turn was not sent (a retry rewrites the plugin files)`,
    });
  }
  try {
    for await (const message of query) {
      yield message;
      if (message.type === "result") {
        gate.ended.resolve();
      }
    }
  } finally {
    gate.ended.resolve();
  }
}

/** What one backend keeps across its turns: the session cache, and the record of what it has already logged as unmodelled. */
export interface AgentSdkTurnState {
  readonly sessions: SessionCache;
  readonly logged: WitnessLog;
}

// What the request gives up before the spawn: the translator's drops, the server's own refusals, the tool, field and
// role-floor drops, and the plan's downgrades.
function requestWarnings(req: AgentSdkChatRequest, generationWarnings: readonly ScrubbedWarning[], plan: StructuredPlan | undefined): ScrubbedWarning[] {
  return [
    ...generationWarnings,
    ...ownServerRefusals(req.connection),
    ...parallelToolWarnings(req),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS[WIRE.agentSdk]["agent-sdk"]),
    ...(req.roleFloor ?? []),
    ...(plan?.downgrades ?? []),
  ];
}

export async function runChatTurn(req: AgentSdkChatRequest, deps: AgentSdkDeps, state: AgentSdkTurnState, log: AgentSdkLog): Promise<ChatResult> {
  const { connection } = req;
  const { sessions, logged } = state;
  if (connection.capability.kind !== "generation") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`agent-sdk chat: the connection's model is a ${connection.capability.kind} model`,
    });
  }
  const generation = connection.capability.generation;
  const turnId = deps.ids.typeId(ID_PREFIX.inferenceTurn);
  const startedAt = deps.now();
  const label = ownText`agent-sdk chat (${connection.model})`;
  const structured = sdkStructuredPlanOf(connection, req, label);
  const gen = toSdkGeneration(connection, generation, {
    params: req.params,
    posture: postureOfRequest(req.posture),
    terminalToolsAttached: (req.terminalTools ?? []).length > 0,
    // The request carries one user prompt, never a trailing assistant row.
    endsOnAssistant: false,
    prefillReasoning: req.prefillReasoning,
  });
  const warnings = requestWarnings(req, gen.warnings, structured.plan);
  const { systemPrompt, dynamicHook } = systemChannels(req);
  const { resume, disposition, savedTotals } = await resolveResume(req, sessions);
  logSessionDecision(req.chatId, resume, disposition, log);

  using abort = turnAbortOf(req, deps.scheduleIdleTimeout);
  const chatId = req.chatId;
  const terminal = terminalToolOptions(structured.plan?.tools ?? [], turnId, log);
  const turnSessions = turnSessionStore(req, sessions, resume);
  captureAgentSdkWire(req, deps, { systemPrompt, dynamicHook, resume, gen, turnId, terminalMounted: terminal !== null });
  const gate: PromptGate = { loaded: Promise.withResolvers<boolean>(), ended: Promise.withResolvers<void>() };
  await using lease = deps.execution.open(
    connection,
    {
      prompt: await queryPromptOf(req, deps.normalizeImageBytes, gate),
      options: {
        ...disciplineOptions(deps.childEnv(connection, gen.envOverrides), deps),
        ...gen.options,
        ...mergeMountedOptions(dynamicHook, chatToolOptions(req, turnId, log), terminal ?? {}),
        ...structured.options,
        includePartialMessages: req.onDelta !== undefined,
        model: connection.model,
        maxTurns: chatMaxTurns(req),
        // A chatless turn is never resumed, so its transcript stays out of the session store.
        ...(chatId !== undefined ? { sessionStore: turnSessions.store } : {}),
        ...(resume !== undefined ? { resume } : {}),
        ...(systemPrompt !== undefined ? { systemPrompt } : {}),
        title: sdkChatTitle(chatId),
      },
    },
    abort.signal,
  );
  // A turn cancelled before the check answers releases the prompt unsent, so the runtime's input never waits forever.
  lease.signal.addEventListener(
    "abort",
    () => {
      gate.loaded.resolve(false);
      gate.ended.resolve();
    },
    { once: true },
  );
  const stream = afterHostContextPlugin(lease.query, gate);

  const witnessed = witnessBook();
  const consumed = await consumeTurnStream(
    abort.bound(stream),
    {
      turnId,
      onObservedResult: (observed) => observeChatResult(req, observed),
      model: connection.model,
      savedTotals,
      disposition,
      now: deps.now,
      expectsStructured: req.responseFormat !== undefined,
      captureTerminalTools: terminal !== null,
      // What the runtime was TOLD: thinking off is `none`; a set effort is the word; nothing set is unrecorded.
      appliedEffort: gen.options.thinking?.type === "disabled" ? "none" : (gen.options.effort ?? null),
      stderrTail: lease.stderrTail,
      safeErrorMessage: lease.safeErrorMessage,
      safeCause: lease.safeCause,
      failureClassOf: lease.failureClassOf,
      settleExecution: () => lease[Symbol.asyncDispose](),
      signal: lease.signal,
      ...(chatId !== undefined ? { chatId } : {}),
      ...(req.onEvent !== undefined ? { onEvent: req.onEvent } : {}),
      ...(req.onDelta !== undefined ? { onDelta: req.onDelta } : {}),
      ...(chatId !== undefined ? { onSessionId: (sessionId: AgentSdkSessionId): void => sessions.record(chatId, connection.connectionId, sessionId) } : {}),
      // What the record states is what the fit and the request used: the capability's own window (a guessed one is no
      // figure, so the runtime's report fills it) and the cap this turn was held under.
      resolvedContextWindow: contextLimitSource(generationReadOf(connection)) === "guessed" ? null : generation.context.window,
      resolvedMaxOutputTokens: gen.knobs.maxOutputTokens ?? outputCeilingOf(generationReadOf(connection)) ?? null,
      secrets: resolvedScrubSet(connection),
    },
    log,
    witnessed,
  );
  // The observer saw the turn as the runtime answered it; the caller receives it folded against the plan, as every wire's.
  const result = foldedAgainst(consumed, structured.plan);
  // A runtime frame no table names rides as a warning; the answer comes by other frames, so it never fails the turn.
  foldUnnamedFields(witnessed.report(), { label, route: connection.route, secrets: resolvedScrubSet(connection), warnings, log: log.base, logged });
  // The warnings array is final HERE (the funnel's drops, the translator's second gate, the tool and prefill drops,
  // the witnessed frames), so the emit waits only for `result.usage`; a turn that throws before its result emits nothing.
  emitTurnReceipts({
    log: log.base,
    secrets: resolvedScrubSet(connection),
    turnId,
    knobs: gen.knobs,
    generation,
    api: req.connection.api,
    providerId: connection.providerId,
    requestedModel: connection.model,
    requestedParams: { ...req.params },
    usage: result.usage,
    warnings,
  });
  emitAgentSdkSpanEvents(deps, {
    turnId,
    model: connection.model,
    secrets: resolvedScrubSet(connection),
    startedAt,
    turn: result,
    breakpointsPlaced: turnSessions.breakpoints(),
  });
  return appendWarnings(result, warnings, deps.now(), req.onEvent);
}

// The store this turn's runtime reads: on a resumed or seeded session, the view that pins the seed turn the cache
// depth names and drops any breakpoint an earlier prompt left in the transcript. `breakpoints` counts this backend's
// markers once the runtime has loaded the transcript: the seed pin that landed, and the prompt pin.
function turnSessionStore(
  req: AgentSdkChatRequest,
  sessions: SessionCache,
  resume: AgentSdkSessionId | undefined,
): { readonly store: SessionStore; readonly breakpoints: () => number } {
  const prompt = req.promptPinnedLength === undefined ? 0 : 1;
  if (resume === undefined) {
    return { store: sessions.store, breakpoints: (): number => prompt };
  }
  const view = sessions.turnStore(resume, req.seed, RUNTIME_CACHE_DIRECTIVE);
  return { store: view.store, breakpoints: (): number => prompt + (view.marked() ? 1 : 0) };
}

// The turn's trace events through the shared emitter. The runtime reports its own time to first token, so the first
// delta is placed that far after the turn's start. The runtime places its own cache markers; the breakpoints counted
// are this backend's, the history pin at the request's depth. A turn whose runtime named no stop or terminal word has
// no finish to report.
function emitAgentSdkSpanEvents(
  deps: Pick<AgentSdkDeps, "addSpanEvent">,
  args: {
    readonly turnId: InferenceTurnId;
    readonly model: ModelId;
    readonly secrets: ProviderScrubSet;
    readonly startedAt: number;
    readonly turn: ChatResult;
    readonly breakpointsPlaced: number;
  },
): void {
  const { turn } = args;
  if (!isFinished(turn)) {
    return;
  }
  emitTurnSpanEvents({
    addSpanEvent: deps.addSpanEvent,
    turnId: args.turnId,
    model: args.model,
    secrets: args.secrets,
    startedAt: args.startedAt,
    firstDeltaAt: turn.ttftMs === null ? undefined : args.startedAt + turn.ttftMs,
    turn,
    cache: { breakpointsPlaced: args.breakpointsPlaced, readTokens: turn.usage.cacheReadTokens, writeTokens: turn.usage.cacheWriteTokens },
  });
}

function isFinished(turn: ChatResult): turn is FinishedChatResult {
  return turn.finishReason !== null;
}

// The abort a turn's subprocess takes, and the frames the turn reads. A side-generation item often has no caller
// signal and nothing else waits on it, so a wedged subprocess would pin its batch forever: it takes the same idle
// ceiling the HTTP wires use.
function turnAbortOf(
  req: AgentSdkChatRequest,
  scheduleIdleTimeout: AgentSdkDeps["scheduleIdleTimeout"],
): {
  readonly signal: AbortSignal;
  readonly bound: (stream: AsyncIterable<SDKMessage>) => AsyncIterable<SDKMessage>;
  readonly [Symbol.dispose]: () => void;
} {
  const idle = postureFactsOf(req.posture).idleBounded ? turnAbortSignal(req.signal, req.connection.features.requestTimeoutMs, scheduleIdleTimeout) : undefined;
  const signal = idle?.signal ?? req.signal;
  return {
    signal,
    bound: (stream) => (idle !== undefined ? idleBounded(stream, idle, req.connection.model) : stream),
    [Symbol.dispose]: (): void => idle?.dispose(),
  };
}

// The turn's frames, each restarting the idle window. A window with no frame aborts the subprocess and fails the
// turn retryably even if the SDK's iterator never settles; the caller's own cancel stays a non-retryable abort.
async function* idleBounded(stream: AsyncIterable<SDKMessage>, idle: IdleAbort, model: ModelId): AsyncGenerator<SDKMessage> {
  const tripped = new Promise<never>((_resolve, reject) => {
    idle.signal.addEventListener(
      "abort",
      () =>
        reject(
          isIdleTrip(idle.signal.reason)
            ? new ProviderError({ kind: "server", retryable: true, message: ownText`agent-sdk: no frame within the idle ceiling; the turn was aborted`, model })
            : new ProviderError({ kind: "aborted", retryable: false, message: ownText`${TURN_CANCELLED_MESSAGE}`, model }),
        ),
      { once: true },
    );
  });
  const frames = stream[Symbol.asyncIterator]();
  try {
    while (true) {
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

// The warning a preset's `advanced.parallelToolCalls` earns on this wire (`plan/tools.ts` owns it). Asked only on a turn
// that carries tools: without tools the setting governs nothing on any wire.
function parallelToolWarnings(req: AgentSdkChatRequest): readonly ScrubbedWarning[] {
  const carriesTools = req.toolServer !== undefined || (req.terminalTools?.length ?? 0) > 0;
  return carriesTools ? planParallelControl(req.connection, req.params).warnings : [];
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
    turnId: InferenceTurnId;
    terminalMounted: boolean;
  },
): void {
  captureOf(deps, { connection: req.connection, chatId: req.chatId, buddyStep: req.buddyStep, api: req.connection.api, turnId: ctx.turnId })?.sink({
    chatId: req.chatId,
    buddyStep: req.buddyStep,
    api: req.connection.api,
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
      // Where the request's cache depth landed: the seed turn the session view marks, or how much of the prompt the
      // leading marked block holds. Both null when the depth pins nothing of ours.
      cachePin: {
        seedTurn: req.seed === undefined ? null : nullIfAbsent(req.seed.findIndex((turn) => turn.cachePin === true)),
        promptLength: req.promptPinnedLength ?? null,
      },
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

function nullIfAbsent(index: number): number | null {
  return index === -1 ? null : index;
}

// The system-region halves join the system prompt, where the prompt order put them; the system rows below the
// history ride the `UserPromptSubmit` hook beside the prompt.
function systemChannels(req: AgentSdkChatRequest): { systemPrompt: string | undefined; dynamicHook: Pick<Options, "hooks"> } {
  return { systemPrompt: buildSystemPrompt(req.systemPrompt), dynamicHook: req.tailSystem === undefined ? {} : tailSystemOptions(req.tailSystem) };
}

type ResumeTarget =
  | { readonly resume: AgentSdkSessionId; readonly disposition: Exclude<SeededSessionDecision["disposition"], UnseededDisposition> }
  | { readonly resume: undefined; readonly disposition: UnseededDisposition };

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

function appendWarnings(result: ChatResult, warnings: readonly ScrubbedWarning[], at: number, onEvent: ((event: ChatEvent) => void) | undefined): ChatResult {
  if (warnings.length === 0) {
    return result;
  }
  const events = warningEvents(warnings, at);
  for (const event of events) {
    onEvent?.(event);
  }
  return { ...result, events: [...result.events, ...events] };
}
