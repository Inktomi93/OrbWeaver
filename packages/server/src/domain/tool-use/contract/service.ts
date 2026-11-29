// domain/tool-use/contract/service — the typed API surface. One registry, projected onto wires; the
// domain never loops (the recurse loop is chat's) and owns no tables. Chat consumes via injected ops
// on ChatContext, never a sideways import.

import type { ToolCallRecord } from "@orb/contracts/chat";
import type { Can } from "@orb/contracts/identity";
import type { AgentToolArea, IsToolDrivableByOp, ListDrivableToolNamesOp, PluginToolHandle, ResolveToolsOp } from "@orb/contracts/tool-use";
import type { ChatToolDefinition } from "@orb/inference";
import type { Clock } from "@orb/kit/time";
import type { AgentToolDefinition, PluginToolSpec, ToolCallBatch, ToolDefinition, ToolExecutionContext } from "./params.ts";
import type { AgentToolSet, DrivableToolSet, ResolvedToolSet } from "./results.ts";

export interface ToolUseContext {
  readonly can: Can;
  readonly clock: Clock;
}

export interface ToolUseService {
  /** Compose-time only: insert one definition. Duplicate name throws (boot-fatal, never last-write-wins). */
  readonly register: <A>(def: ToolDefinition<A>) => void;
  /** RUNTIME registrar (PL-A; D48 source (b)): insert a plugin-sourced tool at ACTIVATION and
   *  return a deregistration handle (plugin deactivation/uninstall calls it — no ghost tools). The guest args
   *  arrive as raw JSON Schema (lifted to zod host-side — PL-B) and the ceiling runs as the INSTALLING
   *  principal (PL-C). A collision is activation-fatal (`ToolNameCollisionError`), never boot-fatal. */
  readonly registerPluginTool: (spec: PluginToolSpec) => PluginToolHandle;
  /** DIRECT-DRIVE reachability, the TEST half (`substrate/reachability.ts` is the predicate): may `userId`
   *  point at `name` themselves — in an automation `run_tool` arm, or by attaching it to a turn they host?
   *  A DIFFERENT question from "may this call run" (that is the `can()` ceiling + the PL-C installer gate at
   *  invocation): this one asks WHOSE contributor the tool is, and answers `true` only for a plugin the user
   *  installed themselves. Consumed by automation's mint gate and its per-fire D146-d pause check. */
  readonly isToolDrivableBy: IsToolDrivableByOp;
  /** DIRECT-DRIVE reachability, the ENUMERATION half: every contributor tool `userId` may drive right now.
   *  Read-through — a deactivated plugin's tools have already left the registry, so a name that stops being
   *  drivable stops appearing, and the per-turn attach seam can never hand `resolveTools` a ghost. */
  readonly listDrivableToolNames: ListDrivableToolNamesOp;
  /** Resolve caller-supplied names against `driverUserId`'s view of the registry — their own contributor tools
   *  plus the first-party ones, never another user's (`substrate/partition.ts`). The driver is the turn
   *  HOST for a chat attach (the identity `listDrivableToolNames` enumerated from). Unknown name throws (our
   *  wiring bug). */
  readonly resolveTools: ResolveToolsOp<ResolvedToolSet>;
  /** The off-turn resolve: the rule AUTHOR's own contributor tools, for the `run_tool` arm and its listing. A name
   *  that resolves to anything else throws as unknown, so no first-party entry reaches a non-chat execution. */
  readonly resolveDrivableTools: ResolveToolsOp<DrivableToolSet>;
  /** Run model-emitted calls sequentially, in array order; never throws for a per-call failure. A first-party set
   *  demands a chat-turn `exec`; only a {@link DrivableToolSet} runs under a nullable one. */
  readonly executeToolCalls: <E extends ToolExecutionContext>(set: ResolvedToolSet<E>, calls: ToolCallBatch, exec: E) => Promise<readonly ToolCallRecord[]>;
  /** The resolved set as backend-neutral definitions (the cached JSON schema + the zod shape it came from).
   *  `@orb/inference` projects them onto whichever wire the turn rides — an array wire's `tools[]`, or the Agent
   *  SDK's in-process MCP server whose every invocation still funnels back through `executeToolCalls` (via the
   *  caller's execute callback) — so this domain has ONE projection and never learns a backend. */
  readonly toToolDefinitions: <E extends ToolExecutionContext>(set: ResolvedToolSet<E>) => readonly ChatToolDefinition[];
  /** Compose-time only: insert one agent tool into its area's partition (D366). Duplicate name in the area throws. */
  readonly registerAgentTool: <A, Area extends AgentToolArea>(def: AgentToolDefinition<A, Area>) => void;
  /** The agent's resolve: names in that area's partition only, so no chat or plugin tool, and no tool of the other
   *  area, ever resolves here. Unknown name throws. */
  readonly resolveAgentTools: <Area extends AgentToolArea>(area: Area, names: readonly string[]) => AgentToolSet<Area>;
  /** Every tool name registered in one area, in registration order: the buddy's chat turn offers its whole area. */
  readonly listAgentToolNames: (area: AgentToolArea) => readonly string[];
}
