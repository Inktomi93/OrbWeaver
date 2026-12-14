// The registry entry contract. A `ToolDefinition` is a contracts `ToolDescriptor` plus its handler, registered once
// at `entry/compose` (collision = boot-fatal) and closed over its owning domain's service — tool-use never
// imports a registrant. `ToolDefinition` stays domain-internal (no client surface enumerates tools).

import type { PluginInvocationScope } from "@orb/contracts/plugin";
import type { ChatToolExecutionData, ToolExecutionData } from "@orb/contracts/tool-use";
import type { ToolCallInput } from "@orb/inference";
import type { SignalledToolHandlerDefinition } from "#src/ports/tool-use.needs.ts";
import type { AgentToolArea, AgentToolExecutionData, AgentToolHandlerDefinition, PluginToolSpecData } from "#src/ports/tool-use.ts";

/** What a handler receives beside its parsed args: the contracts data plus the turn's cancellation, which honoring is
 *  the handler's job. */
export interface ToolExecutionContext extends ToolExecutionData {
  readonly signal: AbortSignal;
}

/** The execution context of a chat turn, the only place a first-party handler runs. */
export interface ChatToolExecutionContext extends ChatToolExecutionData {
  readonly signal: AbortSignal;
}

/** The execution context of an agent's tool in one area, and no chat. */
export type AgentToolExecutionContext<Area extends AgentToolArea = AgentToolArea> = ToolExecutionContext & AgentToolExecutionData<Area>;

/** An agent's compose-time tool in one area, bound to `AbortSignal`. */
export type AgentToolDefinition<A = unknown, Area extends AgentToolArea = AgentToolArea> = AgentToolHandlerDefinition<A, AbortSignal, Area>;

/** A RUNTIME plugin-tool registration: the contracts data plus `invoke`, which runs the guest handler under its
 *  invocation budget (the infra port's `invoke`, curried over the resident instance + the guest handler ref).
 *  `scope` is where the resident handler runs: its invocation-chat scope (`null` off-chat) and its automation depth. */
export interface PluginToolSpec extends PluginToolSpecData {
  readonly invoke: (argsJson: string, scope: PluginInvocationScope, signal: AbortSignal) => Promise<string>;
}

/** OpenAI function-name charset ∩ MCP tool-name charset — one name must survive both projections. */
export const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/u;

/** The contracts shape bound to `AbortSignal`, so a registrant outside tool-use (imagery) types its tools with the
 *  very shape tool-use runs and its handler receives the turn's cancellation. */
export type ToolDefinition<A = unknown> = SignalledToolHandlerDefinition<A, AbortSignal>;

/** The batch the loop hands execute (assembled by the stream reducer — the infra shape, one home). */
export type ToolCallBatch = readonly ToolCallInput[];
