// verbs: registerAgentTool, resolveAgentTools and listAgentToolNames — an agent's own tools, one partition per area (D366): the buddy's
// workspace area holds `bash`, `write` and `edit`, and its chat area the expert tools. Compose-time only, like
// `register`, and boot-fatal on a bad or duplicate name. They live in the registry's `agent` maps, which no
// driver-scoped lookup reads (their entry type is not a shelf entry), so a chat turn or a rule can never resolve one.
// The agent resolve reads only the named area's map, so an agent can never resolve a chat or plugin tool, and its chat
// area can never resolve a workspace tool. The entry has no `can()` gate: the agent gate (`canAgent`, D60) and the
// registrant decide what each act may do.

import type { AgentToolArea } from "@orb/contracts/tool-use";
import { errorMessage } from "@orb/kit/error-message";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { z } from "zod";
import { ToolNameCollisionError, ToolNotFoundError } from "../contract/errors.ts";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../contract/params.ts";
import { TOOL_NAME_RE } from "../contract/params.ts";
import type { AgentRegisteredTool, AgentToolSet, RunOutcome, ToolRegistry } from "../contract/results.ts";

function eraseAgentDefinition<A, Area extends AgentToolArea>(def: AgentToolDefinition<A, Area>): AgentRegisteredTool<Area> {
  if (!(def.argsSchema instanceof z.ZodObject)) {
    throw new ToolNameCollisionError(`${def.name} (invalid — argsSchema must be a z.object for the MCP projection)`);
  }
  return {
    name: def.name,
    description: def.description,
    capability: null,
    source: "agent",
    owner: null,
    parameters: projectJsonSchema(def.argsSchema),
    argShape: def.argsSchema.shape,
    run: async (parsedJson: unknown, exec: AgentToolExecutionContext<Area>): Promise<RunOutcome> => {
      const parsed = def.argsSchema.safeParse(parsedJson);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
        return { kind: "invalid", issues };
      }
      try {
        const result = await def.handler(parsed.data, exec);
        return result.ok ? { kind: "result", ok: true, value: JSON.stringify(result.value) } : { kind: "result", ok: false, value: result.error };
      } catch (err) {
        return { kind: "threw", message: errorMessage(err) };
      }
    },
  };
}

export function createRegisterAgentTool(registry: ToolRegistry): <A, Area extends AgentToolArea>(def: AgentToolDefinition<A, Area>) => void {
  return <A, Area extends AgentToolArea>(def: AgentToolDefinition<A, Area>): void => {
    if (!TOOL_NAME_RE.test(def.name)) {
      throw new ToolNameCollisionError(`${def.name} (invalid — must match OpenAI∩MCP name charset ${TOOL_NAME_RE.source})`);
    }
    const area: Map<string, AgentRegisteredTool<Area>> = registry.agent[def.area];
    if (area.has(def.name)) {
      throw new ToolNameCollisionError(def.name);
    }
    area.set(def.name, eraseAgentDefinition(def));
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
