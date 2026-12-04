// One agent-sdk chat turn that offers an executable tool and two terminal tools, read through the SDK's own `tools/list` on
// every in-process MCP server the turn mounted. The turn runs `toChatRequest` and the real executor against the native SDK
// query; only the physical executable is scripted. Shared by the agent-sdk suite and the parity register's case.
import type { ChatHistoryMessage, ChatToolDefinition, WireTool } from "@orb/inference-next";
import { toChatRequest } from "@orb/inference-next";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";
import { physicalSdkScenario } from "./regression-edge.fixtures.ts";

const SESSION_ID = "a95fcd1f-a1ca-42db-ac6c-de6b1f01091d";
export const MODEL = "conformance-model-1";
export const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

export const OFFERED_EXAMPLE = "lantern-under-the-stairs";
export const TERMINAL_EXAMPLE = "the lantern goes out";

export const OFFERED: ChatToolDefinition = {
  name: "lookup",
  description: "Look one thing up.",
  parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  inputShape: { query: z.string() },
  inputExamples: [{ query: OFFERED_EXAMPLE }],
};
export const TERMINAL_WITH_EXAMPLES: WireTool = {
  name: "record_scene",
  description: "Record the scene.",
  parameters: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  inputExamples: [{ scene: TERMINAL_EXAMPLE }],
};
export const TERMINAL_PLAIN: WireTool = {
  name: "record_mood",
  description: "Record the mood.",
  parameters: { type: "object", properties: { mood: { type: "string" } }, required: ["mood"] },
};

const offeredTool = z.object({ name: z.string(), description: z.string() });
const offeredServers = z.array(z.object({ server: z.string(), tools: z.array(offeredTool) }));

/** The tools every probed server offered, by name, read off the turn's reply. */
export function descriptionsOf(reply: string): ReadonlyMap<string, string> {
  return new Map(offeredServers.parse(JSON.parse(reply)).flatMap(({ tools }) => tools.map(({ name, description }) => [name, description])));
}

export const FRAMES = [
  { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model: MODEL },
  { type: "assistant", ["session_id"]: SESSION_ID, message: { content: [{ type: "text", text: "" }], ["stop_reason"]: "end_turn" } },
  {
    type: "result",
    subtype: "success",
    ["session_id"]: SESSION_ID,
    ["is_error"]: false,
    ["num_turns"]: 1,
    ["duration_api_ms"]: 5,
    ["terminal_reason"]: "completed",
    errors: [],
    ["permission_denials"]: [],
    ["total_cost_usd"]: 0,
    usage: { ["input_tokens"]: 1, ["output_tokens"]: 1 },
    modelUsage: {},
  },
];

/** What every MCP server the turn mounted offers, by tool name, as the SDK's own `tools/list` reports it. */
export async function mountedDescriptions(): Promise<ReadonlyMap<string, string>> {
  await using scenario = physicalSdkScenario({ frames: FRAMES, probeMcp: true });
  await using root = await createRuntimeRoot({ sdkSpawn: scenario.spawn });
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" });
  const request = toChatRequest({
    connection,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    chatId: undefined,
    signal: new AbortController().signal,
    history: [USER_LINE],
    tools: {
      offer: { definitions: [OFFERED], execute: () => Promise.resolve({ text: "", isError: false }), turnLimit: 1 },
      terminal: [TERMINAL_WITH_EXAMPLES, TERMINAL_PLAIN],
    },
  });
  const turn = await root.app.runtime.executor.runChatTurn(request);
  return descriptionsOf(turn.reply);
}
