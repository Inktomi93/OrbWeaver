// domain/tool-use/contract/results — the resolved-set surface. A registry stores many ToolDefinition<A>s;
// the handler's contravariance makes ToolDefinition<unknown> unassignable from a typed def, so register<A>
// erases each into a RegisteredTool whose run closes over the typed pair (schema + handler) — zero casts,
// variance-sound by construction.

import type { ToolCallRecord } from "@orb/contracts/chat";
import type { ToolCapability, ToolSource } from "@orb/contracts/tool-use";
import type { UserId } from "@orb/kit/ids";
import type { ObjectRootSchema } from "@orb/kit/json-schema";
import type { ZodRawShape } from "zod";
import type { AgentToolArea } from "#src/ports/tool-use.ts";
import type { AgentToolExecutionContext, ChatToolExecutionContext, ToolExecutionContext } from "./params.ts";

/** A call whose handler has run: the wire record, with the result the one execute pipeline always writes. A caller
 *  that reads `result` after `executeToolCalls` never re-checks it for null. */
export type ExecutedToolCall = Omit<ToolCallRecord, "result"> & { readonly result: string };

/** One erased call's terminal shape. */
export type RunOutcome =
  | { readonly kind: "invalid"; readonly issues: string }
  | { readonly kind: "denied" }
  | { readonly kind: "result"; readonly ok: boolean; readonly value: string }
  | { readonly kind: "threw"; readonly message: string };

/** One erased registry entry: identity/ceiling columns + the cached JSON-schema projection + the fused
 *  parse→gate→invoke closure. `E` is the execution context `run` requires: an entry that accepts any context also
 *  runs on a chat turn, never the reverse. */
export interface RegisteredTool<E extends ToolExecutionContext = ChatToolExecutionContext> {
  readonly name: string;
  readonly displayName?: string;
  readonly replayHistory?: boolean;
  readonly description: string;
  readonly capability: ToolCapability | null;
  readonly source: ToolSource;
  /** WHO this entry belongs to. `null` for a `builtin` — a first-party tool is a build artifact with no
   *  owner; the INSTALLER's `UserId` for a `plugin` entry.
   *
   *  It is retained (rather than closed over in `run` like the rest of the PL-C ceiling) because reachability
   *  is a question asked about an entry WITHOUT invoking it: "which contributor tools may THIS user point at
   *  by name" — the automation `run_tool` mint gate, its per-fire pause check, and the per-turn attach
   *  contribution all ask exactly that, and none of them is in a position to invoke first and see.
   *  `substrate/reachability.ts::isDirectDrivableBy` is the ONE predicate over it. It is ALSO the owner half of
   *  the entry's {@link ToolRegistryKey} — the same fact, stored once, read two ways: the key decides
   *  WHERE the entry lives, the predicate decides who may point at it. */
  readonly owner: UserId | null;
  readonly parameters: ObjectRootSchema;
  /** The zod raw shape (the registered object schema's `.shape`) the MCP projection hands the agent-sdk
   *  factory — the SDK's `tool()` requires a shape, not the cached JSON-schema `parameters`. Computed once
   *  at registration. */
  readonly argShape: ZodRawShape;
  /** Parse the args, call gate (deny maps to "denied"), invoke the handler. Never rejects. */
  readonly run: (parsedJson: unknown, exec: E, gate: () => void) => Promise<RunOutcome>;
}

/** A first-party entry: its handler needs a chat turn, and `owner: null` keeps it off every direct-drive shelf. */
export interface BuiltinRegisteredTool extends RegisteredTool {
  readonly source: "builtin";
  readonly owner: null;
}

/** A contributor entry: it runs on a chat turn or off one, resolving its own invocation-chat scope. */
export interface PluginRegisteredTool extends RegisteredTool<ToolExecutionContext> {
  readonly source: "plugin";
  readonly owner: UserId;
}

/** An agent's entry in one area: it runs only under that area's context, and `owner: null` keeps it off every user's
 *  shelf. */
export interface AgentRegisteredTool<Area extends AgentToolArea = AgentToolArea> extends RegisteredTool<AgentToolExecutionContext<Area>> {
  readonly source: "agent";
  readonly owner: null;
}

/** An entry a chat turn or a rule may name: a first-party or a contributor tool, never an agent loop's. */
export type ShelfRegisteredTool = BuiltinRegisteredTool | PluginRegisteredTool;

/** The five fields every partition's entry shares, derived once by `substrate/register-tool.ts`: a partition spreads them
 *  into its own entry with the columns its set carries (a source, a capability, an owner). */
export type ErasedTool<E extends ToolExecutionContext = ChatToolExecutionContext> = Pick<
  RegisteredTool<E>,
  "name" | "description" | "parameters" | "argShape" | "run"
>;

declare const toolRegistryKeyBrand: unique symbol;

/** The registry's key: an entry's `(owner, name)` pair, flattened by the ONE derivation in
 *  `substrate/partition.ts`. Branded so nothing else can mint one — a `registry.get(name)` keyed on a bare tool
 *  name is a TYPE ERROR, which is what keeps the per-installer partition from silently collapsing back
 *  into a global name shelf the first time someone adds a lookup. */
export type ToolRegistryKey = string & { readonly [toolRegistryKeyBrand]: true };

/** The registry's mutable state — created once per service. Compose-time `register` never removes (boot-
 *  fatal collision, v1); the RUNTIME plugin registrar (PL-A) adds + removes at activation/deactivation via
 *  {@link PluginToolHandle} — the ONE registry, two write paths (D48), never a parallel plugin-tool map.
 *
 *  `shelves` is keyed by {@link ToolRegistryKey}, NOT by name: the same namespaced plugin tool name legitimately
 *  exists once per installing user (`substrate/partition.ts` carries the why). Iteration order stays insertion
 *  order, so `listDrivableToolNames` still reports registration order within an owner.
 *
 *  `agent` holds an agent's own tools (D366), one map per area, keyed by name. It is a partition of its own TYPE, not of
 *  its key: every chat and rule read takes `shelves`, whose entry type cannot hold an agent entry, so no driver-scoped
 *  lookup can return one and none needs to refuse one. The areas are separate maps whose entries need different
 *  contexts, so the agent's chat area cannot resolve or run a workspace tool. */
export interface ToolRegistry {
  readonly shelves: Map<ToolRegistryKey, ShelfRegisteredTool>;
  readonly agent: { readonly [Area in AgentToolArea]: Map<string, AgentRegisteredTool<Area>> };
}

/** The opaque ordered set resolveTools returns and both projections + executeToolCalls accept — resolving
 *  once per turn guarantees the tools the model saw are exactly the tools that can run. `E` ties a set to the
 *  context that may execute it, so an off-turn driver cannot hand a first-party entry a null chat. */
export interface ResolvedToolSet<E extends ToolExecutionContext = ChatToolExecutionContext> {
  readonly entries: readonly RegisteredTool<E>[];
}

/** The set an off-turn driver holds: contributor entries only, runnable under any execution context. */
export type DrivableToolSet = ResolvedToolSet<ToolExecutionContext>;

/** The set an agent holds in one area: that area's entries only, runnable only under that area's context. */
export type AgentToolSet<Area extends AgentToolArea = AgentToolArea> = ResolvedToolSet<AgentToolExecutionContext<Area>>;
