// What a resolved connection says about running its operation: the in-process model a warm-up loads (with a reranker's
// ONNX export from its curated row), the embedding probe's timeout and seed-vector reach, and the managed-compaction and
// hub-id facts of the route. Each reads the route's wire, never the provider id.
// @subject packages/inference/src/resolve/operation-capabilities.ts
import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { localLightTargetOf, requiresHubModelId, supportsManagedCompaction } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const RERANKER = "cross-encoder/ettin-reranker-32m-v1";
const ENCODER = "jinaai/jina-clip-v2";

test("a built-in reranker's warm-up target carries its curated ONNX export, an encoder's carries none, and a hosted route has no target", async () => {
  await using root = await createRuntimeRoot();
  const reranker = await wireConnection(root, { task: "rerank", providerId: "local-light", model: RERANKER });
  const target = localLightTargetOf(reranker, "rerank");
  expect(target).toMatchObject({ slot: "rerank", modelId: RERANKER, onnx: { head: expect.any(String), dtype: expect.any(String) } });
  const encoder = await wireConnection(root, {
    task: "embed",
    providerId: "local-light",
    model: ENCODER,
    capability: {
      kind: "embedding",
      embedding: { dims: 1024, maxInputTokens: 8192, mrl: false, instructionAware: false, input: ["text"], output: ["vector"] },
    },
  });
  const encoderTarget = localLightTargetOf(encoder, "embed");
  expect(encoderTarget).toEqual({ slot: "embed", modelId: ENCODER });
  const hosted = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "hosted-model", capability: generationCapability() });
  expect(localLightTargetOf(hosted, "embed")).toBeNull();
});

test("an in-process route probes its width on the local ceiling and seeds vectors; a hosted one probes on its own timeout and seeds none", async () => {
  await using root = await createRuntimeRoot();
  const local = await wireConnection(root, { task: "rerank", providerId: "local-light", model: RERANKER });
  const hosted = await wireConnection(root, {
    task: "embed",
    providerId: VLLM_PROVIDER_ID,
    model: "embedder",
    baseUrl: "http://box.local:8080/v1",
    capability: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: false, instructionAware: false, input: ["text"], output: ["vector"] } },
  });
  expect(root.app.runtime.embeddingExecution(local).seedVectors).toBe(true);
  expect(root.app.runtime.embeddingExecution(hosted).seedVectors).toBe(false);
  expect(root.app.runtime.embeddingExecution(local).widthProbeTimeoutMs).not.toBe(root.app.runtime.embeddingExecution(hosted).widthProbeTimeoutMs);
});

test("only an in-process provider needs a hub model id, and only the agent runtime's wire owns compaction", async () => {
  await using root = await createRuntimeRoot();
  const local = await wireConnection(root, { task: "rerank", providerId: "local-light", model: RERANKER });
  expect(requiresHubModelId(local.provider)).toBe(true);
  const subscription = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: "claude-opus-5-5" });
  const compat = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "plain-model", capability: generationCapability() });
  expect(supportsManagedCompaction(subscription)).toBe(true);
  expect(supportsManagedCompaction(compat)).toBe(false);
  expect(requiresHubModelId(compat.provider)).toBe(false);
});
