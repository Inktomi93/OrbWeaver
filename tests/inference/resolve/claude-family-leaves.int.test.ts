// @subject packages/inference/src/capability/synthesize.ts
// The curated Claude row states tools, schema output and image input for every Claude id, so a Claude id no row names
// still reads as capable, and what a user declares for one stands over that row: nothing ORs a leaf back in afterwards.

import type { DeclaredCapability, GenerationCapability } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const PROVIDER = "anthropic";
const UNCURATED_CLAUDE = "claude-opus-9-future";

async function claudeCapability(declared: DeclaredCapability): Promise<GenerationCapability> {
  await using root = await createServerHarness({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: UNCURATED_CLAUDE,
    declared,
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  if (resolved.capability.kind !== "generation") {
    throw new Error("the connection resolved no generation capability");
  }
  return resolved.capability.generation;
}

test("a Claude id no curated row names reads tools, schema output and image input from the family row", async () => {
  const generation = await claudeCapability({ kind: "generation", features: { detectServer: false } });
  expect(generation.tools).toMatchObject({ parallel: true });
  expect(generation.output.structured).toEqual(["schema"]);
  expect(generation.input).toContain("image");
});

test("a Claude connection that declares text-only input and no tools keeps exactly that", async () => {
  const generation = await claudeCapability({ kind: "generation", features: { detectServer: false }, generation: { input: ["text"], tools: null } });
  expect(generation.input).toEqual(["text"]);
  expect(generation.tools).toBeUndefined();
});
