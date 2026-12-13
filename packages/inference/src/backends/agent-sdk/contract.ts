import type { ApiKeySource, SDKAssistantMessageError, SdkPluginConfig } from "@anthropic-ai/claude-agent-sdk";
import type { ReportedContextFill } from "@orb/contracts/chat";
import type { AgentSdkAuth, AgentSdkModel } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { ANTHROPIC_API_KEY_ENV } from "@orb/contracts/preset";
import { everyMember } from "@orb/kit/guards";
import type { ChatId, InferenceTurnId, ModelId } from "@orb/kit/ids";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { ZodRawShape } from "zod";
import { z } from "zod";
import type { ScrubbedError, ScrubbedText } from "#contract";
import type { AgentSdkSessionTotals } from "#src/contract/agent.ts";
import type { AgentSdkNativeOptions, AgentSdkQuery, AgentSdkSpawn, AgentSdkTerminalReason } from "#src/contract/agent-sdk-native.ts";
import { AGENT_SDK_TERMINAL_REASONS, UNRECOGNIZED_SDK_VALUE } from "#src/contract/agent-sdk-native.ts";
import type { Backend, WireCaptureScope, WireCaptureSink } from "#src/contract/backend.ts";
import type { AgentSdkLifetime } from "#src/contract/backend-lifetimes.ts";
import type { ChatDeltaSubscription, ChatRequestBase, ChatResult } from "#src/contract/chat.ts";
import type { ProviderError, ProviderErrorClass, ProviderErrorKind, ProviderScrubSet } from "#src/contract/errors.ts";
import type { RateLimitSnapshot } from "#src/contract/events.ts";
import type { ProviderLogger, ProviderTurnUsage } from "#src/contract/http.ts";
import type { AgentSdkSessionId } from "#src/contract/identity.ts";
import type { AddSpanEvent, InferenceDeps, InferenceLog, SpawnIdentity } from "#src/contract/runtime.ts";
import type { RunSideGen } from "#src/contract/side-gen.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";

/** Per-turn knobs written into the subprocess env. Boolean fields opt OUT with `=== false`, distinguishing
 *  "unset" from "explicitly off". */
export type ClaudeRuntimeOverrides = {
  maxOutputTokens?: number | undefined;
  /** Default OFF; set `false` to engage (then the typed thinking/effort SDK Options drive depth). */
  disableThinking?: boolean | undefined;
  /** Power-user escape hatch for CLAUDE RUNTIME KNOBS only — allowlisted, then RESERVED stripped. */
  userEnv?: Record<string, string | null> | undefined;
} & (
  | { disableAutoCompact: true; maxContextTokens?: never; autoCompactPct?: never }
  | { disableAutoCompact?: false | undefined; maxContextTokens?: number | undefined; autoCompactPct?: number | undefined }
);

/** The connection's credential as the child carries it: the `auth` its row names and that row's one secret (D372). */
export interface ClaudeChildCredential {
  readonly auth: AgentSdkAuth;
  readonly secret: string;
}

export interface ClaudeSdkEnvArgs {
  /** The child-env allowlist source (`deps.env.hostEnvAllowlist()`), narrowed here to the supported keys. */
  readonly hostEnv: Readonly<Record<string, string>>;
  /** The connection's resolved credential; the builder writes it under its auth's one variable and unsets the rest. */
  readonly credential: ClaudeChildCredential;
  /** The runtime's writable state: the owner's subscription directory, or the API-key credential's own. */
  readonly configDir: string;
  readonly overrides?: ClaudeRuntimeOverrides | undefined;
}

export interface AgentSdkBackendDeps {
  /** The side-gen loop, injected at the composition root; this wire composes its parts. */
  readonly runSideGen: RunSideGen;
  readonly now: Clock;
  readonly ids: InferenceDeps["ids"];
  readonly log: InferenceDeps["log"];
  readonly env: InferenceDeps["env"];
  readonly userRuntimeDir: InferenceDeps["userRuntimeDir"];
  readonly agentSdkCwd: InferenceDeps["agentSdkCwd"];
  readonly agentSdkPlugin: InferenceDeps["agentSdkPlugin"];
  readonly agentSdk: InferenceDeps["agentSdk"];
  readonly captureWire?: InferenceDeps["captureWire"];
  readonly captureWireScope?: WireCaptureScope | undefined;
  readonly imageToPng?: InferenceDeps["imageToPng"];
  readonly addSpanEvent?: AddSpanEvent | undefined;
  /** The bounded-probe/watchdog timer seam; the root passes its unref'd scheduler. */
  readonly scheduleTimeout: AgentSdkDeps["scheduleTimeout"];
  readonly scheduleIdleTimeout: AgentSdkDeps["scheduleIdleTimeout"];
}

export interface AgentSdkBackend extends AgentSdkLifetime {
  readonly backend: Backend<"agent-sdk">;
  /** The daemon catalog under a USER's token: no host credential exists to run it under. The result is process-wide
   *  because the model list is not per-user. */
  readonly catalog: (identity: SpawnIdentity, signal: AbortSignal) => Promise<AgentSdkModel[]>;
}

// A tool's result — a thin, SDK-free shape mapped to the MCP `CallToolResult` at the boundary. The SDK reads each
// block's `type` to tell a text block from an image or a resource; this seam carries text blocks only.
interface AgentToolResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly isError?: boolean;
}

export interface AgentToolSpec {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ZodRawShape;
  readonly handler: (args: Record<string, unknown>) => Promise<AgentToolResult>;
}

export interface AgentSdkLog {
  readonly base: ProviderLogger;
  readonly turn: (entry: ProviderTurnLog) => void;
  readonly session: (entry: {
    readonly chatId: ChatId;
    readonly sessionId: AgentSdkSessionId | null;
    readonly disposition: SeededSessionDecision["disposition"];
  }) => void;
  readonly error: (err: ProviderError, extra?: { readonly stderrTail?: ScrubbedText; readonly label?: ScrubbedText }) => void;
  readonly rateLimit: (banRisk: boolean, fields: Omit<RateLimitSnapshot, "surpassedThreshold" | "overageResetsAt">) => void;
  readonly retry: (fields: {
    readonly attempt: number;
    readonly maxRetries: number;
    readonly errorStatus: number | null;
    readonly sdkError: SDKAssistantMessageError;
    readonly kind: ProviderErrorKind;
    readonly authFailure: boolean;
  }) => void;
  readonly drift: (entry: { readonly requested: ModelId; readonly billed: readonly ScrubbedText[] }) => void;
  readonly refusal: (entry: { readonly category: ScrubbedText | null; readonly retried: boolean }) => void;
  readonly leak: (entry: { readonly model: ModelId; readonly toolNames: readonly ScrubbedText[] }) => void;
  readonly terminalTools: (entry: {
    readonly turnId: InferenceTurnId;
    readonly mounted: boolean;
    readonly toolNames: readonly ScrubbedText[];
    readonly unliftable?: { readonly tool: ScrubbedText; readonly construct: ScrubbedText; readonly path: ScrubbedText };
  }) => void;
  readonly compaction: (fields: { readonly compactError: ScrubbedText | undefined }) => void;
  readonly info: InferenceLog["info"];
  readonly warn: InferenceLog["warn"];
  readonly debug: InferenceLog["debug"];
}

/** Subset of SDK `Options` the firewall base (`disciplineOptions`) pins; spread into `query` options. */
export interface DisciplineOptions {
  /** The empty directory the runtime starts in, never the server's own (`InferenceDeps.agentSdkCwd`). */
  readonly cwd: string;
  /** The spawn plugin (`packages/inference/src/backends/agent-sdk/runtime-plugin.ts`), written where `InferenceDeps.agentSdkPlugin` says. */
  readonly plugins: SdkPluginConfig[];
  /** Removes the host "cowork" bundle that `tools:[]` alone doesn't — see `packages/inference/src/backends/agent-sdk/translate.ts`. */
  readonly disallowedTools: string[];
  readonly tools: string[];
  readonly mcpServers: Record<string, never>;
  readonly strictMcpConfig: true;
  readonly settingSources: never[];
  readonly env: Record<string, string | undefined>;
}

/** Deps the agent-sdk family closes over (`createAgentSdkBackend`); injected for hermetic tests. */
export interface AgentSdkDeps {
  readonly now: Clock;
  readonly ids: InferenceDeps["ids"];
  readonly log: InferenceLog;
  readonly execution: AgentSdkExecution;
  /** The shared outbound-image seam: a summarize item's images ride the SDK streaming-input prompt. */
  readonly normalizeImageBytes: NormalizeImageBytes;
  /** The TIMER seam every bound in this backend arms through — injected so a test trips a bound by hand. */
  readonly scheduleTimeout: ScheduleOp;
  readonly scheduleIdleTimeout: ScheduleOp;
  readonly captureWire?: WireCaptureSink | undefined;
  readonly captureWireScope?: WireCaptureScope | undefined;
  /** The request span's event seam; absent ⇒ no span in scope. */
  readonly addSpanEvent?: AddSpanEvent | undefined;
  /** The per-connection spawn env: the connection's token + the funder's runtime dir + the host baseline. */
  readonly childEnv: (connection: SpawnIdentity, overrides?: ClaudeRuntimeOverrides) => Record<string, string | undefined>;
  /** The directory every spawn starts in. */
  readonly spawnCwd: AgentSdkBackendDeps["agentSdkCwd"];
  /** The plugin directory every spawn loads. */
  readonly spawnPlugin: AgentSdkBackendDeps["agentSdkPlugin"];
}

/** `consumeTurnStream` parameter shape. */
export interface TurnStreamContext {
  readonly settleExecution?: AgentSdkQueryLease[typeof Symbol.asyncDispose];
  readonly signal: AbortSignal;
  readonly onObservedResult?: ((result: ChatResult) => Promise<void>) | undefined;
  readonly turnId?: InferenceTurnId | undefined;
  readonly model: ModelId;
  /** The spend totals the resumed transcript saved, which this turn's result carries forward; null when a saved
   *  entry was unreadable, which leaves the turn's cost unrecorded. */
  readonly savedTotals: AgentSdkSessionTotals | null;
  readonly disposition?: SeededSessionDecision["disposition"] | undefined;
  readonly now: Clock;
  readonly chatId?: ChatId | undefined;
  readonly onEvent?: ChatRequestBase["onEvent"];
  readonly onDelta?: ChatDeltaSubscription["onDelta"];
  readonly onSessionId?: ((sessionId: AgentSdkSessionId) => void) | undefined;
  /** The resolved capability's window and the output cap the turn was held under: what the record states. Null when
   *  the capability states no figure of its own, which leaves the runtime's reported one as the record's source. */
  readonly resolvedContextWindow: number | null;
  readonly resolvedMaxOutputTokens: number | null;
  readonly stderrTail?: AgentSdkQueryLease["stderrTail"];
  readonly safeErrorMessage: AgentSdkQueryLease["safeErrorMessage"];
  readonly safeCause: AgentSdkQueryLease["safeCause"];
  readonly failureClassOf: AgentSdkQueryLease["failureClassOf"];
  /** True when the request carried a `responseFormat` (`outputFormat: json_schema` mounted): the reply is the
   *  `structured_output` frame's payload, which the runner folds against its plan. */
  readonly expectsStructured: boolean;
  /** True when the request carried TERMINAL tools (D112), which then mounted: a tool that would not lift fails the turn
   *  before the spawn. False leaves the result's tool channel `null`: the registry tools this backend runs itself never
   *  reach it. */
  readonly captureTerminalTools: boolean;
  /** What the spawned runtime was told for effort (`ChatResult.appliedEffort`): `none` when thinking was disabled,
   *  the SDK effort word when one was set, `null` when neither (the runtime's own default — unrecorded). */
  readonly appliedEffort: IntentEffortLevel | null;
  /** Every credential literal this spawn ran under. A failure's runtime text is scrubbed against it before it
   *  becomes a `ProviderError` message, which `invalid` shows to the user. */
  readonly secrets: ProviderScrubSet;
}

const UNSEEDED_DISPOSITIONS = ["fresh", "cleared"] as const;
/** A session decision that resumes nothing: no saved session, or an empty seed that dropped the mapping. */
export type UnseededDisposition = (typeof UNSEEDED_DISPOSITIONS)[number];

/**
 * `ensureSeededSession` outcome: the session to resume (`null` = SDK-fresh) + which branch decided it.
 *   • `resumed`   — the recorded session's stored transcript still matched the seed.
 *   • `forked`    — a branch divergence (swipe/edit sharing a prefix); recorded lineage stays intact,
 *                   the branch seeds under its own deterministic lineage.
 *   • `reseeded`  — a non-branch divergence (window-slide) → in-place replace.
 *   • `seeded`    — cold cache → a fresh deterministic seed-derived session was appended.
 *   • `readopted` — a previously-seeded deterministic session for this exact state was re-adopted.
 *   • `rewound`   — that session had already run a turn on this seed (a regenerate), so it was cut back
 *                   to the seed in place before resuming.
 *   • `fresh`     — no cache hit usable (salt ceiling) → SDK-fresh.
 *   • `cleared`   — an empty seed dropped the mapping.
 */
export type SeededSessionDecision =
  | { readonly sessionId: AgentSdkSessionId; readonly disposition: "resumed" | "forked" | "reseeded" | "seeded" | "readopted" | "rewound" }
  | { readonly sessionId: null; readonly disposition: UnseededDisposition };

/** Every key source the init frame names (the sub-vs-key canary), and the one an unnamed source reads as. */
const AGENT_SDK_API_KEY_SOURCES = everyMember<ApiKeySource | typeof UNRECOGNIZED_SDK_VALUE>()([
  ANTHROPIC_API_KEY_ENV,
  "apiKeyHelper",
  "/login managed key",
  "none",
  "user",
  "project",
  "org",
  "temporary",
  "oauth",
  UNRECOGNIZED_SDK_VALUE,
]);
export type AgentSdkApiKeySource = (typeof AGENT_SDK_API_KEY_SOURCES)[number];

/** The runtime's reported words, parsed: a word a newer runtime adds reads as {@link UNRECOGNIZED_SDK_VALUE}. */
export const agentSdkTerminalReasonSchema = z.enum(AGENT_SDK_TERMINAL_REASONS).catch(UNRECOGNIZED_SDK_VALUE);
export const agentSdkApiKeySourceSchema = z.enum(AGENT_SDK_API_KEY_SOURCES).catch(UNRECOGNIZED_SDK_VALUE);

// One-line-per-turn anchor (`provider.turn`, info) — success or failure.
interface ProviderTurnLog {
  readonly turnId?: InferenceTurnId;
  readonly chatId?: ChatId;
  readonly sessionId?: AgentSdkSessionId;
  readonly apiKeySource?: AgentSdkApiKeySource;
  readonly requestedModel: ModelId;
  readonly servedModel?: ScrubbedText;
  readonly disposition?: SeededSessionDecision["disposition"];
  readonly terminalReason?: AgentSdkTerminalReason | null;
  /** How many MODEL CALLS the agentic loop made for this ONE turn — the DENOMINATOR for `usage.tokensOut`. */
  readonly numTurns?: number;
  readonly durationMs?: number;
  readonly ttftMs?: number | null;
  readonly ok: boolean;
  readonly usage?: ProviderTurnUsage;
  readonly contextUsage?: ReportedContextFill;
}

export interface AgentSdkQueryLease extends AsyncDisposable {
  readonly signal: AbortSignal;
  readonly query: ReturnType<AgentSdkQuery>;
  readonly stderrTail: () => string;
  readonly safeErrorMessage: (error: unknown) => ScrubbedText;
  /** A failure as a `cause` may keep it: `scrubbedError` over this spawn's credential literals, worded as {@link AgentSdkQueryLease.safeErrorMessage}. */
  readonly safeCause: (error: unknown) => ScrubbedError;
  /** How a failure the query raised that is no {@link ProviderError} classifies: a cancel, the child exiting, or the floor. */
  readonly failureClassOf: (error: unknown) => ProviderErrorClass;
}

export interface AgentSdkExecution extends AgentSdkLifetime {
  readonly open: (connection: SpawnIdentity, input: Parameters<AgentSdkQuery>[0], signal: AbortSignal) => AgentSdkQueryLease;
}

export interface AgentSdkExecutionDeps {
  readonly query: AgentSdkQuery;
  readonly spawn?: AgentSdkSpawn;
  readonly native?: AgentSdkNativeOptions;
  readonly log: InferenceLog;
}
