// The old package's column of the agent-sdk tool-mount case: the same turn the rebuilt package's fixture runs
// (`tests/inference-next/backends/agent-sdk/tool-input-examples.fixtures.ts` owns the tools and the scripted frames), run
// through this package's own `toChatRequest` and executor. Read by the parity register's case, which states what old does.
import { toChatRequest } from "@orb/inference";
import {
  descriptionsOf,
  FRAMES,
  MODEL,
  OFFERED,
  TERMINAL_PLAIN,
  TERMINAL_WITH_EXAMPLES,
  USER_LINE,
} from "../../../inference-next/backends/agent-sdk/tool-input-examples.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";
import { physicalSdkScenario } from "./regression-edge.fixtures.ts";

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
