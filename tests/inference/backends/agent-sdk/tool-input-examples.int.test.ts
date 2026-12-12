// @subject packages/inference/src/backends/agent-sdk/turn-input.ts
// @subject packages/inference/src/backends/agent-sdk/terminal-tools.ts
// A tool's `inputExamples` reach the model on the agent-sdk wire. The wire mounts its tools as in-process MCP servers,
// which have no examples slot, so the examples ride the tool's description: the executable tools the caller offers and the
// terminal tools the runner declares alike.

import type { ChatHistoryMessage, ChatTool, ChatToolDefinition } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

// One agent-sdk chat turn that offers an executable tool and two terminal tools, read through the SDK's own `tools/list` on
// every in-process MCP server the turn mounted. The turn runs `toChatRequest` and the real executor against the native SDK
// query; only the physical executable is scripted.

const SESSION_ID = "a95fcd1f-a1ca-42db-ac6c-de6b1f01091d";
const MODEL = "conformance-model-1";
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

const OFFERED_EXAMPLE = "lantern-under-the-stairs";
const TERMINAL_EXAMPLE = "the lantern goes out";

const OFFERED: ChatToolDefinition = {
  type: "function",
  name: "lookup",
  description: "Look one thing up.",
  inputSchema: present(toolInputOf({ type: "object", properties: { query: { type: "string" } }, required: ["query"] })),
  inputShape: { query: z.string() },
  inputExamples: [{ input: { query: OFFERED_EXAMPLE } }],
};
const TERMINAL_WITH_EXAMPLES: ChatTool = {
  type: "function",
  name: "record_scene",
  description: "Record the scene.",
  inputSchema: present(toolInputOf({ type: "object", properties: { scene: { type: "string" } }, required: ["scene"] })),
  inputExamples: [{ input: { scene: TERMINAL_EXAMPLE } }],
};
const TERMINAL_PLAIN: ChatTool = {
  type: "function",
  name: "record_mood",
  description: "Record the mood.",
  inputSchema: present(toolInputOf({ type: "object", properties: { mood: { type: "string" } }, required: ["mood"] })),
};

const offeredTool = z.object({ name: z.string(), description: z.string() });
const offeredServers = z.array(z.object({ server: z.string(), tools: z.array(offeredTool) }));

/** The tools every probed server offered, by name, read off the turn's reply. */
function descriptionsOf(reply: string): ReadonlyMap<string, string> {
  return new Map(offeredServers.parse(JSON.parse(reply)).flatMap(({ tools }) => tools.map(({ name, description }) => [name, description])));
}

const FRAMES = [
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
async function mountedDescriptions(): Promise<ReadonlyMap<string, string>> {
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

test("an offered tool and a terminal tool both carry their input examples in the description the model reads", async () => {
  const described = await mountedDescriptions();
  expect(described.get(OFFERED.name), "the executable tool keeps its own words and carries the example").toMatch(
    new RegExp(`^${OFFERED.description}\\n\\nInput Examples:\\n.*${OFFERED_EXAMPLE}`, "u"),
  );
  expect(described.get(TERMINAL_WITH_EXAMPLES.name), "the terminal tool carries the example").toMatch(
    new RegExp(`^${TERMINAL_WITH_EXAMPLES.description}\\n\\nInput Examples:\\n.*${TERMINAL_EXAMPLE}`, "u"),
  );
  // Positive control: the probe really lists the mounted tools, and a tool that states no examples is left as written.
  expect(described.get(TERMINAL_PLAIN.name)).toBe(TERMINAL_PLAIN.description);
});
