// The agent-sdk wire's TERMINAL-TOOL channel (D112): DECLARE + CAPTURE,
// never EXECUTE. The declaration rides the ONE channel the SDK reads — an in-process MCP server — under its
// OWN namespace, and the call is stopped dead at the permission seam (a `PreToolUse` hook returning
// `continue:false` + a hook-sourced DENY: the loop returns `hook_stopped`, no tool_result is fed back, no second
// completion is billed, the result frame is still `success`). The CAPTURE reads the assistant frame's own
// `tool_use` blocks BEFORE any permission decision — the complete, ordered set.

import type { HookInput, HookJSONOutput, McpSdkServerConfigWithInstance, Options } from "@anthropic-ai/claude-agent-sdk";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { toolCallIdSchema } from "@orb/contracts/chat";
import type { InferenceTurnId } from "@orb/kit/ids";
import { JsonSchemaLiftError, liftJsonSchema } from "@orb/kit/json-schema";
import type { ZodRawShape } from "zod";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import type { ChatTool, ScrubbedText, ToolCallInput } from "#contract";
import { ownText, ProviderError } from "#contract";
import { withExamplesInDescription } from "#src/plan/structured.ts";
import type { AgentSdkLog } from "./contract.ts";
import { mcpToolPrefix, TERMINAL_MCP_NAMESPACE } from "./translate.ts";

const TERMINAL_TOOL_PREFIX = mcpToolPrefix(TERMINAL_MCP_NAMESPACE);
const TERMINAL_DENY_REASON = "orbweaver recorded this state call off the completion; the turn ends here (no tool round is run).";
const TERMINAL_ACK = { content: [{ type: "text" as const, text: "recorded" }] };

function terminalToolName(sdkName: string): string | null {
  return sdkName.startsWith(TERMINAL_TOOL_PREFIX) ? sdkName.slice(TERMINAL_TOOL_PREFIX.length) : null;
}

/** Is this model-emitted call one of ours? (The capture filter + the permission-denial tripwire's exemption.) */
export function isTerminalToolCall(sdkName: string): boolean {
  return terminalToolName(sdkName) !== null;
}

interface UnliftableTool {
  readonly tool: string;
  readonly construct: string;
  readonly path: string;
}

// Lift every wire declaration into its zod raw shape, or name the first tool that would not lift.
// All-or-nothing: a half-mounted state surface silently loses a plane the model can no longer write.
function liftShapes(
  tools: readonly ChatTool[],
): { readonly lifted: { readonly wire: ChatTool; readonly shape: ZodRawShape }[] } | { readonly unliftable: UnliftableTool } {
  const lifted: { wire: ChatTool; shape: ZodRawShape }[] = [];
  for (const wire of tools) {
    try {
      lifted.push({ wire, shape: liftJsonSchema(wire.inputSchema).shape });
    } catch (err) {
      // Only the lifter's own refusal names an unmountable construct; any other error is a fault that must fail the turn.
      if (!(err instanceof JsonSchemaLiftError)) {
        throw err;
      }
      return { unliftable: { tool: wire.name, construct: err.construct, path: err.path } };
    }
  }
  return { lifted };
}

// The PreToolUse deny-and-stop hook. Anything that is not a terminal call passes through untouched.
function terminalStopHook(input: HookInput): Promise<HookJSONOutput> {
  if (input.hook_event_name !== "PreToolUse" || !isTerminalToolCall(input.tool_name)) {
    return Promise.resolve({});
  }
  return Promise.resolve({
    continue: false,
    stopReason: TERMINAL_DENY_REASON,
    reason: TERMINAL_DENY_REASON,
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: TERMINAL_DENY_REASON },
  });
}

/** A terminal tool the lifter refuses. Terminal tools come only from the host's own state tools, projected from zod, so a
 *  refusal is a defect in that projection, never a turn outcome: mounting nothing would leave the turn without its tool
 *  channel, which every reader takes as tools that never rode. */
export class TerminalToolUnliftableError extends ProviderError {
  constructor(toolName: ScrubbedText, construct: ScrubbedText, path: ScrubbedText) {
    super({ kind: "invalid", retryable: false, message: ownText`agent-sdk: terminal tool ${toolName} would not lift (${construct} at ${path})` });
    this.name = "TerminalToolUnliftableError";
  }
}

/** The SDK options the terminal channel contributes: its own MCP mount + the stop hook. `null` ⇒ nothing requested.
 *  Deliberately NOT added to `allowedTools`.
 *  @throws {@link TerminalToolUnliftableError} when a requested tool would not lift. */
export function terminalToolOptions(tools: readonly ChatTool[], turnId: InferenceTurnId, log: AgentSdkLog): Pick<Options, "mcpServers" | "hooks"> | null {
  if (tools.length === 0) {
    return null;
  }
  // The caller's own tool names and the lifter's own words, quoted back for the log line.
  const quoted = (text: string): ScrubbedText => quotedText(text, NO_PROVIDER_SECRETS);
  const toolNames = tools.map((t) => quoted(t.name));
  const shapes = liftShapes(tools);
  if ("unliftable" in shapes) {
    const unliftable = { tool: quoted(shapes.unliftable.tool), construct: quoted(shapes.unliftable.construct), path: quoted(shapes.unliftable.path) };
    log.terminalTools({ turnId, mounted: false, toolNames, unliftable });
    throw new TerminalToolUnliftableError(unliftable.tool, unliftable.construct, unliftable.path);
  }
  log.terminalTools({ turnId, mounted: true, toolNames });
  const server: McpSdkServerConfigWithInstance = createSdkMcpServer({
    name: TERMINAL_MCP_NAMESPACE,
    tools: shapes.lifted.map(({ wire, shape }) =>
      // The MCP tool has no examples slot, so a tool's `inputExamples` ride its description.
      tool(wire.name, withExamplesInDescription(wire).description ?? "", shape, (_args: Record<string, unknown>) => Promise.resolve(TERMINAL_ACK)),
    ),
  });
  return { mcpServers: { [TERMINAL_MCP_NAMESPACE]: server }, hooks: { PreToolUse: [{ hooks: [terminalStopHook] }] } };
}

/** One assistant `tool_use` block → the cross-backend {@link ToolCallInput}. */
export function toTerminalCall(block: { readonly id: string; readonly name: string; readonly input: unknown }): ToolCallInput | null {
  const name = terminalToolName(block.name);
  if (name === null) {
    return null;
  }
  return { toolCallId: toolCallIdSchema.parse(block.id), name, arguments: JSON.stringify(block.input ?? {}) };
}
