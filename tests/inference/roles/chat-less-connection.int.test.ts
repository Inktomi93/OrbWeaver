// A connection whose model is no generation model carries no chat api, and resolve never hands it to a chat-shaped task:
// it refuses the task by name, so the request projection and the side-generation item never see an api-less chat
// connection. The structured gate reads a connection of any task and answers an embedder with no vehicle; the preset screen
// refuses it as no generation model, so it never reads a route's controls on one.
// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/plan/target.ts
// @subject packages/inference/src/plan/preset-carriage.ts
import type { Capability, Task } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { cachePolicyContextOf, carriesStructured, presetCarriageOf } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const BOX = "http://box.local:8080/v1";
const EMBEDDER: Capability = {
  kind: "embedding",
  embedding: { dims: 3, maxInputTokens: 2048, mrl: false, instructionAware: false, input: ["text"], output: ["vector"] },
};

test("an embedder is refused every chat-shaped task by name at resolve, so no chat turn is built on a connection without a chat api", async () => {
  await using root = await createRuntimeRoot();
  const embedder = await wireConnection(root, { task: "embed", providerId: VLLM_PROVIDER_ID, model: "embedder", baseUrl: BOX, capability: EMBEDDER });
  expect(embedder.api).toBeNull();
  for (const task of ["chat", "summarize", "structured"] as const satisfies readonly Task[]) {
    await expect(wireConnection(root, { task, providerId: VLLM_PROVIDER_ID, model: "embedder", baseUrl: BOX, capability: EMBEDDER })).rejects.toMatchObject({
      kind: "forbidden",
      retryable: false,
      message: expect.stringMatching(new RegExp(`^connection "vLLM · embedder[^"]*" \\(vllm, embedding\\) cannot serve "${task}"$`, "u")),
    });
  }
});

test("a generation model is refused every vector task by name at resolve, so a role client never holds one for embed", async () => {
  await using root = await createRuntimeRoot();
  for (const task of ["embed", "rerank", "imageEmbed"] as const satisfies readonly Task[]) {
    await expect(
      wireConnection(root, { task, providerId: VLLM_PROVIDER_ID, model: "chat-model", baseUrl: BOX, capability: generationCapability() }),
    ).rejects.toMatchObject({
      kind: "forbidden",
      retryable: false,
      message: expect.stringMatching(new RegExp(`^connection "vLLM · chat-model[^"]*" \\(vllm, generation\\) cannot serve "${task}"$`, "u")),
    });
  }
});

test("a structured gate reads no vehicle on an embedder, and the preset screen refuses it as no generation model", async () => {
  await using root = await createRuntimeRoot();
  const embedder = await wireConnection(root, { task: "embed", providerId: VLLM_PROVIDER_ID, model: "embedder", baseUrl: BOX, capability: EMBEDDER });
  expect(carriesStructured(embedder)).toBe(false);
  expect(() => presetCarriageOf(embedder, {}, cachePolicyContextOf(embedder, false), new Set())).toThrow(
    expect.objectContaining({
      kind: "invalid",
      retryable: false,
      message: `connection ${embedder.connectionId}: the connection's model is a embedding model, not a generation model`,
    }),
  );
});
