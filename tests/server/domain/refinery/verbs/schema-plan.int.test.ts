// @subject packages/server/src/domain/refinery/verbs/schema-plan.ts

import { ownFunderOf } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { NoConnectionError, ownText } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { createPlanSchema, createResolveStructuredBinding } from "@orb/server/domain/refinery";
import { testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeResolvedSecret } from "@orb/testkit/node/composed";
import { makeResolved } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { z } from "zod";

const SCHEMA = projectJsonSchema(z.object({ answer: z.string() }));

test("cached resolution carries the row-derived Principal and only NoConnection degrades to unbound", async ({ harness }) => {
  const { id: ownerId } = await harness.actor();
  const actor = await harness.requestPrincipalFor(ownerId);
  const credential = await makeResolvedSecret(harness, {
    ownerId,
    credentialId: null,
    providerId: testProviderId(CUSTOM_OPENAI_PROVIDER_ID),
  });
  const resolved = makeResolved({ task: "structured", allowBackground: false, credential });
  const resolve = vi.fn<Parameters<typeof createResolveStructuredBinding>[0]["resolve"]>().mockResolvedValue({ resolved, warnings: [] });
  const principalOf = vi.fn(async () => actor);
  const binding = createResolveStructuredBinding({ resolve, principalOf });
  const { signal } = new AbortController();
  expect(await binding(ownFunderOf(actor), signal)).toBe(resolved);
  expect(principalOf).toHaveBeenCalledWith(ownerId);
  expect(resolve).toHaveBeenLastCalledWith({ task: "structured", principal: actor, reach: "held", signal });
  resolve.mockRejectedValueOnce(new NoConnectionError(ownText`no binding`));
  expect(await binding(ownFunderOf(actor), new AbortController().signal)).toBeNull();
  const failure = new Error("stored resolver failed");
  resolve.mockRejectedValueOnce(failure);
  await expect(binding(ownFunderOf(actor), new AbortController().signal)).rejects.toBe(failure);
});

test("unbound and background refusal precede preset reads, while a funded vehicle-less model remains a model refusal", async ({ harness }) => {
  // The funder is a real account: only an admitted request Principal funds its own call.
  const { id: ownerId } = await harness.actor();
  const credential = await makeResolvedSecret(harness, {
    ownerId,
    credentialId: null,
    providerId: testProviderId(CUSTOM_OPENAI_PROVIDER_ID),
  });
  const params = vi.fn<Parameters<typeof createPlanSchema>[0]["resolveUtilityPresetParams"]>().mockResolvedValue(undefined);
  const resolveStructuredBinding = vi.fn<Parameters<typeof createPlanSchema>[0]["resolveStructuredBinding"]>().mockResolvedValue(null);
  const plan = createPlanSchema({ resolveStructuredBinding, resolveUtilityPresetParams: params, wordedIntent: harness.app.runtime.wordedIntent });
  const funder = ownFunderOf(await harness.requestPrincipalFor(ownerId));
  expect(await plan(funder, SCHEMA, new AbortController().signal)).toEqual({ outcome: "unbound" });
  const connection = makeResolved({ task: "structured", allowBackground: false, credential });
  resolveStructuredBinding.mockResolvedValue(connection);
  expect(await plan(funder, SCHEMA, new AbortController().signal)).toEqual({
    outcome: "background-refused",
    model: connection.model,
  });
  expect(params).not.toHaveBeenCalled();
  resolveStructuredBinding.mockResolvedValue(makeResolved({ task: "structured", allowBackground: true, credential }));
  expect(await plan(funder, SCHEMA, new AbortController().signal)).toEqual({
    outcome: "no-structured",
    model: connection.model,
  });
  expect(params).toHaveBeenCalledWith(ownerId);
  resolveStructuredBinding.mockResolvedValue(
    makeResolved({
      credential,
      task: "structured",
      allowBackground: true,
      generation: { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] } },
    }),
  );
  expect(await plan(funder, SCHEMA, new AbortController().signal)).toEqual({
    outcome: "sends",
    model: connection.model,
    carrier: "native",
  });
});
