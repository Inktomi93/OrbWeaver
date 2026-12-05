// The request→SDK-options builder: `disciplineOptions` (the firewall base over the per-connection child env),
// `buildSystemPrompt` (join the static/dynamic halves leak-free), `toSdkGeneration` (emit the planned reasoning and
// turn — every gating, clamp and spelling lives in `plan/reasoning.ts` and `plan/turns.ts`; this file only places it).

import type { EffortLevel, HookJSONOutput, Options, ThinkingConfig } from "@anthropic-ai/claude-agent-sdk";
import { SYSTEM_PROMPT_DYNAMIC_BOUNDARY } from "@anthropic-ai/claude-agent-sdk";
import type { AdjustedKnob } from "@orb/contracts/chat";
import { ADJUSTED_KNOBS } from "@orb/contracts/chat";
import type { GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatPosture, Resolved, ResolvedChatKnobs } from "#contract";
import type { ClaudeRuntimeOverrides, DisciplineOptions } from "#src/contract/agent-sdk-backend.ts";
import type { AgentSdkReasoningSpelling } from "#src/contract/compose.ts";
import { demandedReasoningOf } from "#src/plan/reasoning.ts";
import { resolveChat } from "#src/plan/request.ts";
import { agentSdkTurn } from "#src/plan/turns.ts";

// tools:[] alone does NOT remove the cowork bundle (leaks in regardless of env/settingSources); disallowedTools does.
const COWORK_DENYLIST = ["DesignSync", "Monitor", "PushNotification", "RemoteTrigger"] as const;

/** The in-process MCP server namespace — the ONE name both the agent runner's `mcpServers` mount and the
 *  chat runner's tool mount key on (`allowedTools: mcp__<ns>__*`). */
export const MCP_NAMESPACE = "orbweaver";
/** The `serverInfo.version` the registry mount answers `initialize` with. The runtime's tool prefix comes from
 *  {@link MCP_NAMESPACE}, so this value never reaches a prompt. */
export const MCP_SERVER_VERSION = "1.0.0";
/** The TERMINAL-tool mount's own MCP namespace (D112 R1) — deliberately NOT {@link MCP_NAMESPACE}: the
 *  registry mount is allow-listed (the SDK executes it), while a terminal tool must be DENIED at the permission
 *  seam so it never executes and never earns a second model call. */
export const TERMINAL_MCP_NAMESPACE = "orbstate";
const PCT_SCALE = 100;

/** The env-free discipline shape shared by `disciplineOptions` and the model-discovery spawn. */
function firewallBase(): Omit<DisciplineOptions, "env"> {
  return {
    disallowedTools: [...COWORK_DENYLIST],
    tools: [] as string[],
    mcpServers: {},
    strictMcpConfig: true as const,
    settingSources: [] as never[],
  };
}

export function disciplineOptions(env: Record<string, string | undefined>): DisciplineOptions {
  return { ...firewallBase(), env };
}

/** The text the tail-system hook injects for this context, or `null` when it mounts no hook. The one
 *  spelling of that rule: the hook below and the runner's wire capture both read it. */
export function hookContextOf(context: string): string | null {
  const text = context.trim();
  return text.length > 0 ? text : null;
}

// Mid-conversation operator-context seam: a UserPromptSubmit hook injecting the tail system rows as
// additionalContext beside the user prompt, their own position. The system prompt and resumed history stay
// byte-stable.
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

// Leak-proofing: user content could contain the boundary sentinel, which would ride through as prompt text.
function stripBoundaryMarker(text: string): string {
  return text.split(SYSTEM_PROMPT_DYNAMIC_BOUNDARY).join("");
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

// COMPACTION MODE → SDK env: managed/absent → DISABLE_AUTO_COMPACT (WE own compaction via the LINEAR marker);
// auto → SDK-native compaction at the pct. `maxContextTokens` rides ONLY when auto-compact is LIVE — with it
// disabled the runtime has no mechanism to honour the cap and fails the turn. The number it carries is the smaller of
// the preset's Max context and the resolved window (the user's stated setting wins, and the history fit budgets
// against the window, so the runtime never compacts past it); a preset that states none runs at the window.
/** The window native compaction runs at: the preset's Max context when it fits the resolved window, else the window,
 *  with a warning naming the figure that ran. */
function compactionWindowOf(asked: number | undefined, window: number, warnings: ResolvedWarning[]): number {
  if (asked === undefined || asked <= window) {
    return asked ?? window;
  }
  warnings.push({
    code: "context_window_clamped",
    message: `Max context ${String(asked)} exceeds this model's ${String(window)}-token window: native compaction runs at the window`,
    appliedWindow: window,
  });
  return window;
}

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

/** The SDK's feature name → our knob vocabulary when the two agree — the same `knobOf` idiom
 *  `backends/v4/result.ts` uses for the hosted wires' SDK warnings, not a second mapping. A resolved knob
 *  with no `AdjustedKnob` of our own still drops loudly; it simply rides as prose, exactly as it does there. */
function knobOf(name: string): AdjustedKnob | undefined {
  return ADJUSTED_KNOBS.find((knob) => knob === name);
}

/**
 * THE SAMPLER DROP (D41, no silent degrade). `buildGenerationOptions` above spells ONLY `thinking` and
 * `effort`: the bundled Claude runtime exposes no sampler knob at all, so every resolved `temperature` /
 * `topP` / `topK` / penalty / `seed` / `stop` reaching this translation is a knob that will NOT be sent, and
 * saying so here is the only thing that keeps `resolveChat` having resolved it from reading as applied.
 *
 * THIS EMITS NOTHING ON THE SHIPPED CURATED ROW: `capability/sources/curated/anthropic.ts`'s `wire: "agent-sdk"`
 * row states `sampling: {}`, so the funnel drops each preset knob with its own `sampling_knob_dropped` long
 * before translation runs and `resolved.sampling` arrives empty. That is not a reason to skip it. The capability
 * fold puts `declared` ABOVE curated (§6.2 — "the user's box is the truth about the user's box"), so a user
 * writing a `declared.sampling` block on an agent-sdk connection widens the axis with no code change and no
 * review, and the silent path opens for them alone. The guard therefore lives in the code, with the curated row
 * pinned beside it (`tests/inference/conformance/unsupported-settings.suite.int.test.ts`).
 */
function droppedSamplerWarnings(resolved: ResolvedChatKnobs): ResolvedWarning[] {
  const out: ResolvedWarning[] = [];
  for (const [name, value] of Object.entries(resolved.sampling)) {
    if (value === undefined) {
      continue;
    }
    const knob = knobOf(name);
    out.push({
      code: "sampling_knob_dropped",
      ...(knob !== undefined ? { knob } : {}),
      message: `${name} ignored: the bundled Claude runtime exposes no sampler knob on the agent-sdk wire`,
    });
  }
  return out;
}

/** What one agent-sdk turn asks of the planners. */
export interface AgentSdkTurnAsk {
  readonly params: UserIntent;
  readonly posture?: ChatPosture | undefined;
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
  warnings: readonly ResolvedWarning[];
  turnId: string;
  knobs: ResolvedChatKnobs;
} {
  const resolved = resolveChat(ask.params, capability, { posture: ask.posture, wire: "agent-sdk" });
  const reasoning = demandedReasoningOf("agent-sdk", connection, capability, {
    params: ask.params,
    posture: ask.posture ?? "chat",
    terminalToolsAttached: ask.terminalToolsAttached,
    knobs: resolved,
  });
  const [turn] = agentSdkTurn(connection, ask);
  const clamps: ResolvedWarning[] = [];
  const compactionWindow =
    ask.params.compaction?.mode === "auto" ? compactionWindowOf(ask.params.maxContextTokens, capability.context.window, clamps) : undefined;
  const { spelling } = reasoning.option;
  return {
    envOverrides: buildEnvOverrides(ask.params, resolved, spelling, compactionWindow),
    options: buildGenerationOptions(spelling),
    warnings: [...resolved.warnings, ...droppedSamplerWarnings(resolved), ...reasoning.warnings, ...turn.warnings, ...clamps],
    turnId: resolved.turnId,
    knobs: resolved,
  };
}
