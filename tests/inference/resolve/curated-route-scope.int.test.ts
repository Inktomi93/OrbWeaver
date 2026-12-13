// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// The anthropic rows that name `wire: "anthropic-messages"` state facts MEASURED on Anthropic's own Messages route:
// the direct wire's sampling pair, its prefix-edit guarantee, its system-row behaviours and prefill. A second
// provider row speaking the same wire is a different deployment, so it must not inherit them; every one of those
// rows names `provider: "anthropic"` beside its wire.

import type { GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { providerIdSchema, WIRE } from "@orb/contracts/inference";
import { makeProviderRowInput } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_ENDPOINT } from "../roles/runtime.fixtures.ts";

const ANTHROPIC: ProviderId = providerIdSchema.parse("anthropic");
const SECOND: ProviderId = providerIdSchema.parse("acme-claude");
const MODEL = "claude-sonnet-5-5";

/** One connection over `providerId`, declared only as generation, read back through the real capability fold. */
async function generationOf(root: ServerTestHarness, providerId: ProviderId, baseUrl: string | null): Promise<GenerationCapability> {
  const principal = await root.principalFor(root.ownerId);
  const created = await root.services.connection.create({
    principal,
    providerId,
    credentialId: null,
    baseUrl,
    model: MODEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  const { capability } = capabilityReadOf(
    await root.services.connection.capabilities({
      reach: "full",
      principal,
      connectionId: created.id,
      signal: new AbortController().signal,
    }),
  );
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("anthropic's route facts stay on its own row and never cross to a second anthropic-messages provider", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({
    provider: makeProviderRowInput(SECOND, {
      label: "Acme Claude",
      wire: WIRE.anthropicMessages,
      dialect: undefined,
      apis: ["anthropic-messages"],
      auth: "endpoint",
    }),
  });

  // Positive control: the rows measured on the direct route do apply there.
  const anthropic = await generationOf(root, ANTHROPIC, null);
  expect(anthropic.reasoning.prefixEditSafe).toBe(true);

  // Same wire, same model id, different deployment: the Anthropic-measured fact does not follow the wire.
  const second = await generationOf(root, SECOND, RUNTIME_ENDPOINT);
  expect(second.reasoning.prefixEditSafe).toBeUndefined();
});
