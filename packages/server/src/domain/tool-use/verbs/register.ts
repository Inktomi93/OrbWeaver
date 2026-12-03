// verb: register — compose-time admission into the FIRST-PARTY shelf (owner `null`) of the ONE process-lifetime
// registry, through the shared wrapper in `substrate/register-tool.ts`. A collision or a bad name throws (boot-fatal, never
// last-write-wins); the entry belongs to the process, not to a user.

import { DomainForbiddenError } from "@orb/kit/errors";
import { ToolNameCollisionError } from "../contract/errors.ts";
import type { ChatToolExecutionContext, ToolDefinition } from "../contract/params.ts";
import { TOOL_NAME_RE } from "../contract/params.ts";
import type { ToolRegistry } from "../contract/results.ts";
import { toolRegistryKey } from "../substrate/partition.ts";
import { registerTool } from "../substrate/register-tool.ts";

export function createRegister(registry: ToolRegistry): <A>(def: ToolDefinition<A>) => void {
  return <A>(def: ToolDefinition<A>): void => {
    registerTool<A, ChatToolExecutionContext, undefined>(
      {
        invalidName: `invalid — must match OpenAI∩MCP name charset ${TOOL_NAME_RE.source}`,
        result: "json",
        // The FIRST-PARTY partition (owner `null`) — one shelf for the whole process, so this collision check is
        // still global over builtins. It cannot see a plugin entry, and does not need to: this verb is compose-time
        // only, which runs before any activation, and the runtime registrar refuses a name a builtin already holds
        // (`register-plugin-tool.ts`). The two partitions therefore never hold the same name.
        taken: (name) => (registry.shelves.has(toolRegistryKey(null, name)) ? new ToolNameCollisionError(name) : null),
        land: (tool) => registry.shelves.set(toolRegistryKey(null, tool.name), { ...tool, capability: def.capability, source: "builtin", owner: null }),
      },
      {
        name: def.name,
        description: def.description,
        argsSchema: () => def.argsSchema,
        // The declarative `can()` ceiling the execute path hands in as `gate`; a policy refusal is errors-as-data,
        // while a non-policy throw from the gate is an infrastructure bug and propagates.
        ceiling: (_exec, gate) => {
          try {
            gate();
            return { admitted: undefined };
          } catch (err) {
            if (err instanceof DomainForbiddenError) {
              return { refused: { kind: "denied" } };
            }
            throw err;
          }
        },
        handler: (args, exec) => def.handler(args, exec),
      },
    );
  };
}
