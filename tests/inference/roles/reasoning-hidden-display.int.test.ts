// @subject packages/inference/src/roles/executor.ts
// A turn whose reasoning display is the hide mode shows and stores no reasoning text, whatever the route streams back:
// OpenRouter's `reasoning.exclude` is ignored by several upstream models, so the executor drops what still arrives.

import type { Capability, ModelDelta } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatResult } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import type { SseEvent } from "../conformance/transport.fixtures.ts";
import { eventResponse, scriptedResponses } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const CAPABILITY = generationCapability({
  reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], displayModes: ["summarized", "omitted"] },
});
const USER_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Hello." }] };

function chunk(delta: Record<string, unknown>, finish: string | null, usage?: Record<string, unknown>): SseEvent {
  return {
    event: "",
    data: {
      id: "chatcmpl-fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{ index: 0, delta, ["finish_reason"]: finish }],
      ...(usage === undefined ? {} : { usage }),
    },
  };
}

// The probe's shape: the upstream ignores `exclude` and streams its reasoning, then the reply.
function reasoningThenReply(): Response {
  const usage = { ["prompt_tokens"]: 5, ["completion_tokens"]: 7, ["total_tokens"]: 12 };
  return eventResponse([
    chunk({ role: "assistant", reasoning: "Weighing it." }, null),
    chunk({ reasoning: " Checking." }, null),
    chunk({ content: "Done." }, null),
    chunk({}, "stop", usage),
  ]);
}

async function turn(
  params: Pick<UserIntent, "thinkingDisplay">,
  route: { readonly providerId: string; readonly capability: Capability } = { providerId: OPENROUTER_PROVIDER_ID, capability: CAPABILITY },
): Promise<{
  readonly recorded: readonly RecordedRequest[];
  readonly deltas: readonly ModelDelta[];
  readonly result: ChatResult;
}> {
  const recorded: RecordedRequest[] = [];
  using server = scriptedResponses([reasoningThenReply], recorded);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: route.providerId,
    model: "vendor/chat-model",
    api: "chat-completions",
    capability: route.capability,
  });
  const deltas: ModelDelta[] = [];
  const result = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    chatId: await seedRecallRoom(await root.internalCallerFor(root.ownerId)),
    params: { effort: "high", ...params },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    onDelta: (event) => {
      deltas.push(event);
    },
  });
  return { recorded, deltas, result };
}

test("a hidden display still sends exclude, and drops the reasoning the route streams back", async () => {
  const { recorded, deltas, result } = await turn({ thinkingDisplay: "omitted" });
  expect(recorded[0]?.body["reasoning"]).toEqual({ effort: "high", exclude: true });
  expect(nonEmpty(deltas).filter((delta) => delta.kind === "reasoning")).toEqual([]);
  expect(deltas.some((delta) => delta.kind === "text")).toBe(true);
  expect(result.reply).toBe("Done.");
  expect(result.reasoning).toBe("");
  expect((result.reasoningParts ?? []).map((part) => part.text)).toEqual([]);
});

test("a shown display keeps the reasoning the route streams back", async () => {
  const { deltas, result } = await turn({ thinkingDisplay: "summarized" });
  expect(deltas.filter((delta) => delta.kind === "reasoning").map((delta) => delta.text)).toEqual(["Weighing it.", " Checking."]);
  expect(result.reasoning).toBe("Weighing it. Checking.");
});

// NanoGPT's route offers no hide, so the stated mode never reaches the wire; the hide still holds, and nothing reports
// it as ignored, because the drop is what honours it.
test("a route that offers no hide still shows no reasoning, and says nothing was ignored", async () => {
  const noHide = generationCapability({ reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } });
  const { deltas, result } = await turn({ thinkingDisplay: "omitted" }, { providerId: NANOGPT_PROVIDER_ID, capability: noHide });
  expect(nonEmpty(deltas).filter((delta) => delta.kind === "reasoning")).toEqual([]);
  expect(result.reasoning).toBe("");
  expect(result.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.displayDropped }));
});
