// A chat turn on an OpenAI-compatible row that has no reasoning field splits the reasoning the model wrote inline: by the
// pair the caller's request names (a preset's), unless the model states its own pair, which wins.
// @subject packages/inference/src/roles/chat-request.ts
// @subject packages/inference/src/backends/openai-compat/chat.ts
import type { GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { SseEvent } from "../conformance/transport.fixtures.ts";
import { eventResponse, scriptedResponses } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const USER_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Hello." }] };

function chunk(delta: Record<string, unknown>, finish: string | null): SseEvent {
  return {
    event: "",
    data: { id: "chatcmpl-fixture", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, ["finish_reason"]: finish }] },
  };
}

/** One turn whose reply text is `content`, on a row declaring no reasoning field, with the model's capability and the request's tag pair as stated. */
async function turnOf(
  content: string,
  requestTags: { readonly prefix: string; readonly suffix: string } | undefined,
  inlineTags?: { prefix: string; suffix: string },
): Promise<{ readonly reply: string; readonly reasoning: string }> {
  using server = scriptedResponses([(): Response => eventResponse([chunk({ role: "assistant", content }, null), chunk({}, "stop")])], []);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const reasoning: GenerationCapability["reasoning"] = {
    mode: "adaptive",
    enabled: true,
    effortLevels: ["low", "medium", "high"],
    ...(inlineTags === undefined ? {} : { inlineTags }),
  };
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "tag-model",
    capability: generationCapability({ reasoning }),
  });
  const turn = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection,
      signal: new AbortController().signal,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
      ...(requestTags === undefined ? {} : { reasoningTags: requestTags }),
    }),
  );
  return { reply: turn.reply, reasoning: turn.reasoning };
}

test("a request's tag pair splits the inline reasoning out of the reply, and a reply with no pair is left whole", async () => {
  const pair = { prefix: "<ponder>", suffix: "</ponder>" };
  expect(await turnOf("<ponder>weighing it</ponder>The answer.", pair)).toEqual({ reply: "The answer.", reasoning: "weighing it" });
  // Control: with no pair the tags are the model's own text.
  expect(await turnOf("<ponder>weighing it</ponder>The answer.", undefined)).toEqual({ reply: "<ponder>weighing it</ponder>The answer.", reasoning: "" });
});

test("the model's own stated pair wins over the request's", async () => {
  const own = { prefix: "<scratch>", suffix: "</scratch>" };
  const requested = { prefix: "<think>", suffix: "</think>" };
  expect(await turnOf("<scratch>own words</scratch>Done.", requested, own)).toEqual({ reply: "Done.", reasoning: "own words" });
  expect(await turnOf("<think>requested words</think>Done.", requested, own)).toEqual({ reply: "<think>requested words</think>Done.", reasoning: "" });
});
