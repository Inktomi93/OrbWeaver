// verbs: registerAgentTool, resolveAgentTools and listAgentToolNames — an agent's own tools, one partition per area (D366). The
// workspace area's members are the buddy's own registrations in `packages/server/src/domain/buddy/verbs/agent-tools.ts`, and its
// chat area the expert tools. Registration is compose-time only,
// through the shared wrapper in `substrate/register-tool.ts`, and boot-fatal on a bad or duplicate name. They live in the
// registry's `agent` maps, which no driver-scoped lookup reads (their entry type is not a shelf entry), so a chat turn
// or a rule can never resolve one. The agent resolve reads only the named area's map, so an agent can never resolve a
// chat or plugin tool, and its chat area can never resolve a workspace tool. The entry has no `can()` gate: the agent
// gate (`canAgent`, D60) and the registrant decide what each act may do.

import type { AgentToolArea } from "@orb/contracts/tool-use";
import { ToolNameCollisionError, ToolNotFoundError } from "../contract/errors.ts";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../contract/params.ts";
import { TOOL_NAME_RE } from "../contract/params.ts";
import type { AgentRegisteredTool, AgentToolSet, ToolRegistry } from "../contract/results.ts";
import { registerTool } from "../substrate/register-tool.ts";

export function createRegisterAgentTool(registry: ToolRegistry): <A, Area extends AgentToolArea>(def: AgentToolDefinition<A, Area>) => void {
  return <A, Area extends AgentToolArea>(def: AgentToolDefinition<A, Area>): void => {
    const area: Map<string, AgentRegisteredTool<Area>> = registry.agent[def.area];
    registerTool<A, AgentToolExecutionContext<Area>, undefined>(
      {
        invalidName: `invalid — must match OpenAI∩MCP name charset ${TOOL_NAME_RE.source}`,
        result: "json",
        taken: (name) => (area.has(name) ? new ToolNameCollisionError(name) : null),
        land: (tool) => area.set(tool.name, { ...tool, capability: null, source: "agent", owner: null }),
      },
      {
        name: def.name,
        description: def.description,
        argsSchema: () => def.argsSchema,
        // An agent entry carries no `can()` ceiling of the registry's: the registrant and `canAgent` decide each act.
        ceiling: () => ({ admitted: undefined }),
        handler: (args, exec) => def.handler(args, exec),
      },
    );
  };
}

export function createResolveAgentTools(registry: ToolRegistry): <Area extends AgentToolArea>(area: Area, names: readonly string[]) => AgentToolSet<Area> {
  return <Area extends AgentToolArea>(area: Area, names: readonly string[]): AgentToolSet<Area> => {
    const shelf: Map<string, AgentRegisteredTool<Area>> = registry.agent[area];
    const entries: AgentRegisteredTool<Area>[] = [];
    for (const name of names) {
      const entry = shelf.get(name);
      if (entry === undefined) {
        throw new ToolNotFoundError(name);
      }
      entries.push(entry);
    }
    return { entries };
  };
}

export function createListAgentToolNames(registry: ToolRegistry): (area: AgentToolArea) => readonly string[] {
  return (area) => [...registry.agent[area].keys()];
}
