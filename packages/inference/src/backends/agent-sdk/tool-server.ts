// The SDK-free tool-server seam: a domain hands tool specs and gets an opaque server back without importing the SDK.

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { AgentToolServer } from "#contract";
import type { AgentToolSpec } from "#src/contract/agent-sdk-backend.ts";

/** Build an opaque {@link AgentToolServer} from domain-supplied tool specs WITHOUT the domain importing the SDK. */
export function createAgentToolServer(opts: { readonly name: string; readonly version: string; readonly tools: readonly AgentToolSpec[] }): AgentToolServer {
  const sdkTools = opts.tools.map((spec) =>
    tool(spec.name, spec.description, spec.inputSchema, async (args: Record<string, unknown>) => {
      const result = await spec.handler(args);
      return {
        content: result.content.map((c) => ({ type: c.type, text: c.text })),
        ...(result.isError !== undefined ? { isError: result.isError } : {}),
      };
    }),
  );
  return createSdkMcpServer({ name: opts.name, version: opts.version, tools: sdkTools });
}
