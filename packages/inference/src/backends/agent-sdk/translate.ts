// The request→SDK-options builder: `disciplineOptions` (the firewall base over the per-connection child env),
// `buildSystemPrompt` (join the static/dynamic halves leak-free), `toSdkGeneration` (emit the planned reasoning and
// turn — every gating, clamp and spelling lives in `plan/reasoning.ts` and `plan/turns.ts`; this file only places it).

import type { BUILTIN_TOOL_NAMES, EffortLevel, HookJSONOutput, Options, ThinkingConfig } from "@anthropic-ai/claude-agent-sdk";
import { SYSTEM_PROMPT_DYNAMIC_BOUNDARY } from "@anthropic-ai/claude-agent-sdk";
import type { GenerationCapability } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import type { ChatPosture, Resolved, ResolvedChatKnobs, ScrubbedWarning } from "#contract";
import { generationReadOf } from "#contract";
import type { AgentSdkReasoningSpelling } from "#src/contract/compose.ts";
import { demandedReasoningOf } from "#src/plan/reasoning.ts";
import { resolveChat } from "#src/plan/request.ts";
import { planSampling, spellSampling } from "#src/plan/sampling.ts";
import { agentSdkTurn } from "#src/plan/turns.ts";
import type { AgentSdkDeps, ClaudeRuntimeOverrides, DisciplineOptions } from "./contract.ts";

// The SDK's one plugin source: a directory on this host.
const PLUGIN_SOURCE = "local";
// The SDK's published built-in tool names, which every denied name the SDK lists is typed against.
type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];
// `DesignSync` ships in the bundled runtime but the SDK's list does not name it, so it is spelled here and checked against
// the runtime binary by `tests/inference/conformance/vendor-literals.repo.int.test.ts`.
const UNLISTED_RUNTIME_TOOL = "DesignSync";

/** The cowork tools denied on every spawn. `tools: []` alone does not remove the cowork bundle (it leaks in regardless of
 *  env and settingSources); `disallowedTools` does. */
export const COWORK_DENYLIST = [
  UNLISTED_RUNTIME_TOOL,
  ...(["Monitor", "PushNotification", "RemoteTrigger"] as const satisfies readonly BuiltinToolName[]),
] as const;

/** The in-process MCP server namespace of the caller's tools: the tool server mounts under it and the runner
 *  allows every tool under its {@link mcpToolPrefix}. */
export const MCP_NAMESPACE = "orbweaver";
/** The `serverInfo.version` the caller's tool server answers `initialize` with. The runtime's tool prefix comes from
 *  {@link MCP_NAMESPACE}, so this value never reaches a prompt. */
export const MCP_SERVER_VERSION = "1.0.0";
/** The TERMINAL-tool mount's own MCP namespace (D112), deliberately NOT {@link MCP_NAMESPACE}: the
 *  caller's tool mount is allow-listed (the SDK executes it), while a terminal tool must be DENIED at the permission
 *  seam so it never executes and never earns a second model call. */
export const TERMINAL_MCP_NAMESPACE = "orbstate";
const PCT_SCALE = 100;

/** The name prefix the runtime gives every tool an MCP server mounts under `namespace`. */
export function mcpToolPrefix(namespace: string): string {
  return `mcp__${namespace}__`;
}

// The env-free discipline shape every spawn shares.
function firewallBase(): Omit<DisciplineOptions, "env" | "cwd" | "plugins"> {
  return {
    disallowedTools: [...COWORK_DENYLIST],
    tools: [],
    mcpServers: {},
    strictMcpConfig: true,
    settingSources: [],
  };
}

/** The firewall base over one connection's child env, started in the spawn directory and loading the spawn plugin. */
export function disciplineOptions(env: Record<string, string | undefined>, spawn: Pick<AgentSdkDeps, "spawnCwd" | "spawnPlugin">): DisciplineOptions {
  return { ...firewallBase(), env, cwd: spawn.spawnCwd(), plugins: [{ type: PLUGIN_SOURCE, path: spawn.spawnPlugin() }] };
}

/** The text the tail-system hook injects for this context, or `null` when it mounts no hook. The one
 *  spelling of that rule: the hook below and the runner's wire capture both read it. */
export function hookContextOf(context: string): string | null {
  const text = context.trim();
  return text.length > 0 ? text : null;
}

/** The `UserPromptSubmit` hook that injects the tail system rows as `additionalContext` beside the user prompt, in their
 *  own position, so the system prompt and the resumed history stay byte-stable. */
export function tailSystemOptions(context: string): Pick<Options, "hooks"> {
  const text = hookContextOf(context);
  if (text === null) {
    return {};
  }
  return {
    hooks: {
      UserPromptSubmit: [
        { hooks: [(): Promise<HookJSONOutput> => Promise.resolve({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } })] },
      ],
    },
  };
}

/** The SDK's own dynamic-boundary sentinel, which a system prompt half must never carry; a suite plants it from here, not from a copy. */
export const PROMPT_BOUNDARY_SENTINEL: string = SYSTEM_PROMPT_DYNAMIC_BOUNDARY;

// Leak-proofing: user content could contain the boundary sentinel, which would ride through as prompt text.
function stripBoundaryMarker(text: string): string {
  return text.split(PROMPT_BOUNDARY_SENTINEL).join("");
}

/** Joins static+dynamic into ONE leak-free string (the SDK's array form is flag-gated OFF in the bundled CLI). */
export function buildSystemPrompt(sp: { static: string; dynamic: string } | undefined): string | undefined {
  if (sp === undefined) {
    return;
  }
  const staticPart = stripBoundaryMarker(sp.static).trim();
  const dynamicPart = stripBoundaryMarker(sp.dynamic).trim();
  if (staticPart.length === 0 && dynamicPart.length === 0) {
    return;
  }
  if (dynamicPart.length === 0) {
    return staticPart;
  }
  if (staticPart.length === 0) {
    return dynamicPart;
  }
  return `${staticPart}\n\n${dynamicPart}`;
}

interface SdkGenerationOptions {
  thinking?: ThinkingConfig;
  effort?: EffortLevel;
}

function buildGenerationOptions(spelling: AgentSdkReasoningSpelling): SdkGenerationOptions {
  return { thinking: spelling.thinking, ...(spelling.effort !== undefined ? { effort: spelling.effort } : {}) };
}

// The window native compaction runs at: the preset's Max context when it fits the resolved window, else the window,
// with a warning naming the figure that ran.
function compactionWindowOf(asked: number | undefined, window: number, warnings: ScrubbedWarning[]): number {
  if (asked === undefined || asked <= window) {
    return asked ?? window;
  }
  warnings.push({
    code: WARNING_CODE.contextWindowClamped,
    message: quotedText(
      `A context size of ${String(asked)} tokens exceeds this model's ${String(window)}-token window: native compaction runs at the window`,
      NO_PROVIDER_SECRETS,
    ),
    askedWindow: asked,
    appliedWindow: window,
  });
  return window;
}

// Compaction mode → SDK env: managed or absent → DISABLE_AUTO_COMPACT (we own compaction via the linear marker); auto →
// SDK-native compaction at the pct. `maxContextTokens` rides only when auto-compact is live: with it disabled the
// runtime has no mechanism to honour the cap and fails the turn. The number it carries is the smaller of the preset's
// Max context and the resolved window (the user's stated setting wins, and the history fit budgets against the
// window, so the runtime never compacts past it); a preset that states none runs at the window.
function buildEnvOverrides(
  params: UserIntent,
  resolved: ResolvedChatKnobs,
  spelling: AgentSdkReasoningSpelling,
  compactionWindow: number | undefined,
): ClaudeRuntimeOverrides {
  const compMode = params.compaction?.mode;
  const disableAutoCompact = compMode === "managed" || compMode === undefined;
  const thresholdPct = params.compaction?.thresholdPct;
  const autoCompactPct = compMode === "auto" && thresholdPct !== undefined ? Math.round(thresholdPct * PCT_SCALE) : undefined;

  return {
    maxOutputTokens: resolved.maxOutputTokens,
    disableThinking: spelling.disableThinking,
    ...(disableAutoCompact ? { disableAutoCompact: true } : { maxContextTokens: compactionWindow, autoCompactPct }),
    ...(params.advanced?.claudeEnv !== undefined ? { userEnv: params.advanced.claudeEnv } : {}),
  };
}

/** What one agent-sdk turn asks of the planners. */
export interface AgentSdkTurnAsk {
  readonly params: UserIntent;
  readonly posture: ChatPosture;
  readonly terminalToolsAttached: boolean;
  /** The delivered history ends on an assistant row that is not a tool exchange. */
  readonly endsOnAssistant: boolean;
  readonly prefillReasoning: string | undefined;
}

/** The turn's SDK options and runtime env: the funnel's knobs, the demanded reasoning spelling and the turn plan. No
 *  conflict row names this wire, so the demanded candidates are the turn. */
export function toSdkGeneration(
  connection: Resolved,
  capability: GenerationCapability,
  ask: AgentSdkTurnAsk,
): {
  envOverrides: ClaudeRuntimeOverrides;
  options: SdkGenerationOptions;
  warnings: readonly ScrubbedWarning[];
  knobs: ResolvedChatKnobs;
} {
  const resolved = resolveChat(
    ask.params,
    { generation: capability, leaves: generationReadOf(connection).leaves },
    { posture: ask.posture, route: connection },
  );
  const reasoning = demandedReasoningOf("agent-sdk", connection, capability, {
    params: ask.params,
    posture: ask.posture,
    terminalToolsAttached: ask.terminalToolsAttached,
    knobs: resolved,
  });
  const [turn] = agentSdkTurn(connection, ask);
  const clamps: ScrubbedWarning[] = [];
  const compactionWindow =
    ask.params.compaction?.mode === "auto" ? compactionWindowOf(ask.params.maxContextTokens, capability.context.window, clamps) : undefined;
  const { spelling } = reasoning.option;
  // The runtime takes no sampler, so the plan carries none and names each stated one.
  const [sampling] = planSampling(connection, resolved.sampling);
  const dropped: ScrubbedWarning[] = [];
  spellSampling(sampling.option, { sampling: resolved.sampling, thinking: reasoning.option.resolved.enabled }, dropped);
  return {
    envOverrides: buildEnvOverrides(ask.params, resolved, spelling, compactionWindow),
    options: buildGenerationOptions(spelling),
    warnings: [...resolved.warnings, ...dropped, ...reasoning.warnings, ...turn.warnings, ...clamps],
    knobs: resolved,
  };
}
