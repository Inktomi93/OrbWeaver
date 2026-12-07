// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// Claude facts the model matrix measured (docs/law/model-matrix-anthropic.md): a forced choice OpenRouter's Anthropic
// upstream serves for Haiku 5.5 over the list's refusal, PDF input on the direct Messages wire and nowhere else, and
// Mythos Preview's own limits.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, requireGenerationRead } from "@orb/contracts/inference";
import { attachmentVerdictOf } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { routerHost, SONNET_5_5 } from "../../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };
const PDF = "application/pdf";

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("Haiku 5.5 on OpenRouter takes a forced and a named choice over a list that refuses both", async () => {
  // The recorded Sonnet 5.5 answer refuses `required` and a named function on every upstream, as the list does for Haiku 5.5.
  const haiku = { ...SONNET_5_5, row: { ...SONNET_5_5.row, id: "anthropic/claude-haiku-5.5" } };
  const host = routerHost([haiku, SONNET_5_5]);
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const toolsOf = async (model: string): Promise<GenerationCapability["tools"]> => {
    const created = await root.services.connection.create({ principal, providerId: OPENROUTER_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model });
    const read = requireGenerationRead(
      await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal }),
    );
    return read.generation.tools;
  };
  const haikuTools = await toolsOf(haiku.row.id);
  expect(haikuTools).toMatchObject({ requiredChoice: true, namedChoice: true });
  // Control: the list's refusal stands for Sonnet 5.5, whose upstream 400s both.
  const sonnetTools = await toolsOf(SONNET_5_5.row.id);
  expect(sonnetTools).toMatchObject({ requiredChoice: false, namedChoice: false });
  // The probe measured the choices only: the parallel fact stays the list's, as on the sibling.
  expect(haikuTools?.parallel).toBe(sonnetTools?.parallel);
});

test("a PDF rides the direct Messages wire, and Mythos Preview and the OpenRouter route state no file input", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const direct = await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-opus-5-5" });
  expect(generation(direct.capability).input).toEqual(["text", "image", "file"]);
  expect(attachmentVerdictOf(direct, PDF)).toBe("carried");
  const preview = await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-mythos-preview" });
  expect(generation(preview.capability).input).toEqual(["text", "image"]);
  expect(attachmentVerdictOf(preview, PDF)).toBe("withheld");
  const relayed = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-opus-5.5" });
  expect(generation(relayed.capability).input).not.toContain("file");
});

test("Mythos Preview states its own window, output ceiling, thinking and cache minimum", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const preview = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-mythos-preview" })).capability);
  expect({ window: preview.context.window, output: preview.output.maxTokens.max, cacheMinTokens: preview.turns?.cacheMinTokens }).toEqual({
    window: 1_000_000,
    output: 128_000,
    cacheMinTokens: 2048,
  });
  expect(preview.reasoning).toMatchObject({ mode: "adaptive", enabled: true, mandatory: true, effortLevels: ["max"] });
});
