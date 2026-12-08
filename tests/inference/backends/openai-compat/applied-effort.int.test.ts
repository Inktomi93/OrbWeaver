// @subject packages/inference/src/backends/openai-compat/chat.ts
// The effort a chat turn reports applying is the effort its body carried. The OpenAI SDK holds its own table of models
// whose Chat Completions route refuses function tools beside reasoning, and sends `none` on such a turn whatever the
// connection's facts state. The facts here are a constructed declaration that states no "tools only with reasoning off"
// restriction, so the planner asks for the set effort and the SDK rewrites it on the tools turn alone.
import { OPENAI_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import type { ChatToolDefinition } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const TOOL: ChatToolDefinition = {
  type: "function",
  name: "get_weather",
  description: "The current weather for a city.",
  inputSchema: projectJsonSchema(z.object({ city: z.string() })),
  inputShape: { city: z.string() },
};

const EFFORT_WITH_TOOLS = generationCapability({
  reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  tools: { parallel: true, requiresReasoningOff: false },
});

interface Sent {
  readonly sentEffort: unknown;
  readonly stampedEffort: unknown;
}

/** One low-effort turn on an OpenAI chat route, with or without the function tool, and the effort its body and its result state. */
async function lowEffortTurn(withTools: boolean): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID),
    model: "gpt-6-luna",
    api: "chat-completions",
    capability: EFFORT_WITH_TOOLS,
  });
  const turn = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection,
      params: { effort: "low" },
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "What is the weather in Oslo?" }] }],
      signal: new AbortController().signal,
      ...(withTools ? { tools: { offer: { definitions: [TOOL], turnLimit: 1, execute: () => Promise.resolve({ text: "Sunny.", isError: false }) } } } : {}),
    }),
  );
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { sentEffort: first.body["reasoning_effort"], stampedEffort: turn.appliedEffort };
}

test("a tools turn the SDK sends at none stamps none, not the effort the planner asked for", async () => {
  expect(await lowEffortTurn(true)).toEqual({ sentEffort: "none", stampedEffort: "none" });
});

test("a turn with no tools sends and stamps the effort it asked for", async () => {
  expect(await lowEffortTurn(false)).toEqual({ sentEffort: "low", stampedEffort: "low" });
});
