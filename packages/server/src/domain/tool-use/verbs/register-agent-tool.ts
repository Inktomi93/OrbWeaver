// verbs: registerAgentTool and resolveAgentTools — an agent loop's own tools (D366: the buddy's `bash`, `write` and
// `edit`). Compose-time only, like `register`, and boot-fatal on a bad or duplicate name. They live on the agent
// partition (`substrate/partition.ts`), which no driver-scoped lookup reaches, so a chat turn or a rule can never
// resolve one, and the agent resolve reads only that partition, so the loop can never resolve a chat or plugin tool.
// The entry has no `can()` gate: the loop's agent gate (`canAgent`, D60) decides what each act may do.

import { errorMessage } from "@orb/kit/error-message";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { z } from "zod";
import { ToolNameCollisionError, ToolNotFoundError } from "../contract/errors.ts";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../contract/params.ts";
import { TOOL_NAME_RE } from "../contract/params.ts";
import type { AgentRegisteredTool, AgentToolSet, RunOutcome, ToolRegistry } from "../contract/results.ts";
import { agentToolRegistryKey } from "../substrate/partition.ts";

function eraseAgentDefinition<A>(def: AgentToolDefinition<A>): AgentRegisteredTool {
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
    run: async (parsedJson: unknown, exec: AgentToolExecutionContext): Promise<RunOutcome> => {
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

export function createRegisterAgentTool(registry: ToolRegistry): <A>(def: AgentToolDefinition<A>) => void {
  return <A>(def: AgentToolDefinition<A>): void => {
    if (!TOOL_NAME_RE.test(def.name)) {
      throw new ToolNameCollisionError(`${def.name} (invalid — must match OpenAI∩MCP name charset ${TOOL_NAME_RE.source})`);
    }
    const key = agentToolRegistryKey(def.name);
    if (registry.has(key)) {
      throw new ToolNameCollisionError(def.name);
    }
    registry.set(key, eraseAgentDefinition(def));
  };
}

export function createResolveAgentTools(registry: ToolRegistry): (names: readonly string[]) => AgentToolSet {
  return (names: readonly string[]): AgentToolSet => {
    const entries: AgentRegisteredTool[] = [];
    for (const name of names) {
      const entry = registry.get(agentToolRegistryKey(name));
      if (entry?.source !== "agent") {
        throw new ToolNotFoundError(name);
      }
      entries.push(entry);
    }
    return { entries };
  };
}
