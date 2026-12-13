// @subject packages/server/src/domain/refinery/verbs/schema-plan.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { NoConnectionError, ownText } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { createPlanSchema, createResolveStructuredBinding } from "@orb/server/domain/refinery";
import { testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeResolvedSecret } from "@orb/testkit/node/composed";
import { makeResolved, principal, TEST_OWNER_ID } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { z } from "zod";

const SCHEMA = projectJsonSchema(z.object({ answer: z.string() }));

test("cached resolution carries the row-derived Principal and only NoConnection degrades to unbound", async ({ harness }) => {
  const { id: ownerId } = await harness.actor();
  const actor = await principal(harness, ownerId);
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
  expect(await binding(castId<AdmittedFunder>(ownerId), signal)).toBe(resolved);
  expect(principalOf).toHaveBeenCalledWith(ownerId);
  expect(resolve).toHaveBeenLastCalledWith({ task: "structured", principal: actor, reach: "held", signal });
  resolve.mockRejectedValueOnce(new NoConnectionError(ownText`no binding`));
  expect(await binding(castId<AdmittedFunder>(ownerId), new AbortController().signal)).toBeNull();
  const failure = new Error("stored resolver failed");
  resolve.mockRejectedValueOnce(failure);
  await expect(binding(castId<AdmittedFunder>(ownerId), new AbortController().signal)).rejects.toBe(failure);
});

test("unbound and background refusal precede preset reads, while a funded vehicle-less model remains a model refusal", async ({ harness }) => {
  const credential = await makeResolvedSecret(harness, {
    ownerId: TEST_OWNER_ID,
    credentialId: null,
    providerId: testProviderId(CUSTOM_OPENAI_PROVIDER_ID),
  });
  const params = vi.fn<Parameters<typeof createPlanSchema>[0]["resolveUtilityPresetParams"]>().mockResolvedValue(undefined);
  const resolveStructuredBinding = vi.fn<Parameters<typeof createPlanSchema>[0]["resolveStructuredBinding"]>().mockResolvedValue(null);
  const plan = createPlanSchema({ resolveStructuredBinding, resolveUtilityPresetParams: params, wordedIntent: harness.app.runtime.wordedIntent });
  expect(await plan(castId<AdmittedFunder>(TEST_OWNER_ID), SCHEMA, new AbortController().signal)).toEqual({ outcome: "unbound" });
  const connection = makeResolved({ task: "structured", allowBackground: false, credential });
  resolveStructuredBinding.mockResolvedValue(connection);
  expect(await plan(castId<AdmittedFunder>(TEST_OWNER_ID), SCHEMA, new AbortController().signal)).toEqual({
    outcome: "background-refused",
    model: connection.model,
  });
  expect(params).not.toHaveBeenCalled();
  resolveStructuredBinding.mockResolvedValue(makeResolved({ task: "structured", allowBackground: true, credential }));
  expect(await plan(castId<AdmittedFunder>(TEST_OWNER_ID), SCHEMA, new AbortController().signal)).toEqual({
    outcome: "no-structured",
    model: connection.model,
  });
  expect(params).toHaveBeenCalledWith(TEST_OWNER_ID);
  resolveStructuredBinding.mockResolvedValue(
    makeResolved({
      credential,
      task: "structured",
      allowBackground: true,
      generation: { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] } },
    }),
  );
  expect(await plan(castId<AdmittedFunder>(TEST_OWNER_ID), SCHEMA, new AbortController().signal)).toEqual({
    outcome: "sends",
    model: connection.model,
    carrier: "native",
  });
});
