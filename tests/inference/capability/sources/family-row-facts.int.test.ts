// @subject packages/inference/src/capability/sources/curated/qwen.ts
// @subject packages/inference/src/capability/sources/curated/xai.ts
// @subject packages/inference/src/capability/sources/curated/open-weights.ts
// @subject packages/inference/src/capability/sources/curated/meta.ts
// @subject packages/inference/src/capability/sources/curated/mistral.ts
// @subject packages/inference/src/capability/sources/curated/embedders.ts
// The model-family rows as a Custom endpoint resolves them, where no list speaks over them: each family's tools,
// thinking, window and output cap, and each open embedder's width, input cap and query handling, stated as the vendor
// documents them.
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, EmbeddingCapability, GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, NANOGPT_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };

async function chatFacts(root: ServerTestHarness, model: string, providerId = CUSTOM_OPENAI_PROVIDER_ID): Promise<GenerationCapability> {
  const { capability } = await wireConnection(root, { task: "chat", providerId, model });
  if (capability.kind !== "generation") {
    throw new Error(`${model} resolved as ${capability.kind}`);
  }
  return capability.generation;
}

async function embedFacts(root: ServerTestHarness, model: string, providerId = CUSTOM_OPENAI_PROVIDER_ID): Promise<EmbeddingCapability> {
  const { capability }: { readonly capability: Capability } = await wireConnection(root, { task: "embed", providerId, model });
  if (capability.kind !== "embedding") {
    throw new Error(`${model} resolved as ${capability.kind}`);
  }
  return capability.embedding;
}

/** Each model's cell, read in turn: a connection's wiring adds a credential, so two cannot wire at once. */
async function cellsOf<T>(models: readonly string[], read: (model: string) => Promise<T>): Promise<Record<string, T>> {
  const cells: Record<string, T> = {};
  for (const model of models) {
    cells[model] = await read(model);
  }
  return cells;
}

test("Qwen calls tools in parallel and returns schema output, and its vision checkpoints take images and video", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const qwen = await chatFacts(root, "qwen3-32b");
  expect({ parallel: qwen.tools?.parallel, structured: qwen.output.structured, modalities: qwen.output.modalities }).toEqual({
    parallel: true,
    structured: ["schema"],
    modalities: ["text"],
  });
  expect((await chatFacts(root, "qwen2.5-vl-72b-instruct")).input).toEqual(["text", "image", "video"]);
});

test("each Grok id states its own thinking and window, and every Grok id the 1000-tool cap", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const cells = await cellsOf(["grok-4.7", "grok-4.3", "grok-4.20-0309-reasoning", "grok-code-fast-1"], async (model) => {
    const facts = await chatFacts(root, model);
    return {
      levels: facts.reasoning.effortLevels,
      mandatory: facts.reasoning.mandatory,
      window: facts.context.window,
      tools: facts.maxToolDefinitions,
    };
  });
  const levels = ["low", "medium", "high", "xhigh"];
  expect(cells).toEqual({
    ["grok-4.7"]: { levels, mandatory: true, window: 500_000, tools: 1000 },
    ["grok-4.3"]: { levels, mandatory: undefined, window: 1_000_000, tools: 1000 },
    // The 4.20 data lists no efforts, so it keeps the family's no-thinking cell.
    ["grok-4.20-0309-reasoning"]: { levels: undefined, mandatory: undefined, window: 1_000_000, tools: 1000 },
    ["grok-code-fast-1"]: { levels: undefined, mandatory: undefined, window: 256_000, tools: 1000 },
  });
});

test("the open-weight families state the tool forms their templates take", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const cells = await cellsOf(["kimi-k2.7-code", "kimi-k3", "glm-5.4", "glm-4.6", "minimax-m4", "hermes-4-405b"], async (model) => {
    const { tools, maxToolDefinitions } = await chatFacts(root, model);
    return { ...tools, cap: maxToolDefinitions };
  });
  const prose = { silencesProse: true };
  const zai = { ...prose, parallel: false, requiredChoice: false, namedChoice: false, noneChoice: false, cap: 128 };
  expect(cells).toEqual({
    ["kimi-k2.7-code"]: { ...prose, parallel: false, requiredChoice: false, namedChoice: false, cap: undefined },
    ["kimi-k3"]: { ...prose, parallel: false, namedChoice: false, cap: undefined },
    ["glm-5.4"]: zai,
    ["glm-4.6"]: zai,
    ["minimax-m4"]: { ...prose, parallel: false, cap: undefined },
    ["hermes-4-405b"]: { ...prose, parallel: true, cap: undefined },
  });
  expect((await chatFacts(root, "kimi-k3")).output.maxTokens.max).toBe(1_048_576);
});

test("Llama, Muse and Mistral state their tools, output caps and no thinking", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const cells = await cellsOf(
    ["llama-3.1-70b-instruct", "llama-3.3-70b-instruct", "muse-spark-1.3", "muse-ember", "mistralai/mistral-large-4-0"],
    async (model) => {
      const facts = await chatFacts(root, model);
      return { parallel: facts.tools?.parallel, required: facts.tools?.requiredChoice, cap: facts.maxToolDefinitions, output: facts.output.maxTokens.max };
    },
  );
  expect(cells).toEqual({
    ["llama-3.1-70b-instruct"]: { parallel: false, required: undefined, cap: undefined, output: 4096 },
    ["llama-3.3-70b-instruct"]: { parallel: true, required: undefined, cap: undefined, output: 4096 },
    ["muse-spark-1.3"]: { parallel: true, required: false, cap: undefined, output: 1_048_576 },
    ["muse-ember"]: { parallel: true, required: false, cap: undefined, output: 524_288 },
    ["mistralai/mistral-large-4-0"]: { parallel: true, required: undefined, cap: 128, output: 4096 },
  });
  const reasons = await cellsOf(["llama-3.3-70b-instruct", "mistralai/mistral-large-4-0", "grok-4.20-0309-reasoning"], async (model) => {
    const { reasoning } = await chatFacts(root, model);
    return [reasoning.mode, reasoning.enabled];
  });
  expect(Object.values(reasons)).toEqual([
    ["none", false],
    ["none", false],
    ["none", false],
  ]);
});

test("each open embedder states its native width, input cap and whether it truncates", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const cells = await cellsOf(
    ["nomic-embed-text", "embeddinggemma", "all-minilm", "mxbai-embed-large", "qwen3-vl-embedding-8b", "qwen3-embedding:4b", "qwen3-embedding:8b"],
    async (model) => {
      const facts = await embedFacts(root, model);
      return { dims: facts.dims, mrl: facts.mrl, maxInput: facts.maxInputTokens, instructed: facts.instructionAware };
    },
  );
  expect(cells).toEqual({
    ["nomic-embed-text"]: { dims: 768, mrl: true, maxInput: 8192, instructed: false },
    embeddinggemma: { dims: 768, mrl: true, maxInput: 2048, instructed: false },
    ["all-minilm"]: { dims: 384, mrl: false, maxInput: 512, instructed: false },
    ["mxbai-embed-large"]: { dims: 1024, mrl: true, maxInput: 512, instructed: false },
    ["qwen3-vl-embedding-8b"]: { dims: 1024, mrl: true, maxInput: 8192, instructed: true },
    ["qwen3-embedding:4b"]: { dims: 2560, mrl: true, maxInput: 32_768, instructed: true },
    ["qwen3-embedding:8b"]: { dims: 4096, mrl: true, maxInput: 32_768, instructed: true },
  });
  expect((await embedFacts(root, "qwen3-vl-embedding-8b")).promptScaffold).toBe("chatml");
});

test("the hosted embedders that take a query kind state its spelling and how an image rides", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  expect((await embedFacts(root, "perplexity/pplx-embed-v2")).takesInputType).toBe(true);
  const cohere = await embedFacts(root, "cohere/embed-5", NANOGPT_PROVIDER_ID);
  const nemotron = await embedFacts(root, "nvidia/nemotron-3.5-embed", NANOGPT_PROVIDER_ID);
  expect([cohere.input, cohere.inputTypes, cohere.imageItem]).toEqual([
    ["text", "image"],
    { query: "search_query", document: "search_document", image: "image" },
    "content-object",
  ]);
  expect([nemotron.input, nemotron.inputTypes, nemotron.imageItem]).toEqual([["text", "image"], { query: "query", document: "document" }, "part-array"]);
});
