// @subject packages/inference/src/capability/sources/rows.ts
// A capability cell's model pattern is read against the model key, through the real resolve: a dated snapshot reads
// its generation's cells with no date in any row, and a dashed spelling reads the dotted cell. The key never becomes
// the id a request sends or the embedding space tag, so a fold can never move a vector space (`docs/law/inference-model-facts-detail.md`, "Decisions").
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { embedDtypeOf, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { embedSpaceOf } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

function chatOn(root: ServerTestHarness, model: string): Promise<Resolved<"chat">> {
  return wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model });
}

test("a dated snapshot reads its generation's explicit prompt-cache cell, and the request still sends the dated id", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const generationId = await chatOn(root, "gpt-6.2-sol");
  const dated = await chatOn(root, "gpt-6.2-sol-2026-11-20");
  const preview = await chatOn(root, "gpt-6.2-sol-preview");

  // The control: the undated generation states the explicit cache, which the dated snapshot inherits.
  expect(present(generation(generationId.capability).turns).explicitPromptCache).toBe(true);
  expect(present(generation(dated.capability).turns).explicitPromptCache).toBe(true);
  expect(present(generation(dated.capability).turns).promptCacheFormat).toBe("openai-breakpoint");
  expect(dated.factsModel).toBe("gpt-6.2-sol");
  expect(dated.model).toBe("gpt-6.2-sol-2026-11-20");
  // A preview is a different model: the fold never reaches it, so the generation's cell does not either.
  expect(preview.factsModel).toBe("gpt-6.2-sol-preview");
  expect(present(generation(preview.capability).turns).explicitPromptCache).not.toBe(true);
});

test("a dashed version spelling reads the cell its dotted spelling names", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const dotted = await chatOn(root, "gpt-5.5");
  const dashed = await chatOn(root, "gpt-5-5");
  const pro = await chatOn(root, "gpt-5-5-pro");

  expect(present(generation(dotted.capability).turns).promptCacheRetentions).toEqual(["24h"]);
  expect(present(generation(dashed.capability).turns).promptCacheRetentions).toEqual(["24h"]);
  expect(dashed.model).toBe("gpt-5-5");
  // The 24h-only cell names the exact generation: a pro model folds to `gpt-5.5-pro` and keeps its own retentions.
  expect(present(generation(pro.capability).turns).promptCacheRetentions).not.toEqual(["24h"]);
});

test("the embedding space tag keeps the connection's own spelling while the facts read the folded key", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const dated = await wireConnection(root, { task: "embed", providerId: OPENAI_PROVIDER_ID, model: "text-embedding-3-large-2025-01-01" });
  const undated = await wireConnection(root, { task: "embed", providerId: OPENAI_PROVIDER_ID, model: "text-embedding-3-large" });

  // The control: the fold ran, so the dated id reads the undated model's curated width.
  expect(dated.factsModel).toBe("text-embedding-3-large");
  expect(dated.capability.kind === "embedding" ? dated.capability.embedding.dims : undefined).toBe(3072);
  // The space tag is derived from the id the request sends, which the fold never touches: two spellings of one model
  // are two spaces, exactly as before the key existed.
  expect(embedSpaceOf(dated.model, embedDtypeOf(dated.capability))).toBe("text-embedding-3-large-2025-01-01");
  expect(embedSpaceOf(dated.model, embedDtypeOf(dated.capability))).not.toBe(embedSpaceOf(undated.model, embedDtypeOf(undated.capability)));
});

test("an Ollama embedder listed under its `:latest` tag reads the untagged model's curated width", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const tagged = await wireConnection(root, { task: "embed", providerId: "ollama", model: "qwen3-embedding:latest" });
  const untagged = await wireConnection(root, { task: "embed", providerId: "ollama", model: "qwen3-embedding" });
  const small = await wireConnection(root, { task: "embed", providerId: "ollama", model: "qwen3-embedding:4b" });

  expect(tagged.factsModel).toBe("qwen3-embedding");
  expect(tagged.capability.kind === "embedding" ? tagged.capability.embedding.dims : undefined).toBe(4096);
  expect(untagged.capability.kind === "embedding" ? untagged.capability.embedding.dims : undefined).toBe(4096);
  // The control: another size keeps its own width, so the match reads the key and not a loose prefix.
  expect(small.capability.kind === "embedding" ? small.capability.embedding.dims : undefined).toBe(2560);
});
