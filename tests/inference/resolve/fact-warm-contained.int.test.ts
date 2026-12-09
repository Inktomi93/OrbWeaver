// @subject packages/inference/src/resolve/fact-warm.ts
// A kind read warms the row's facts first and survives a warm that fails by its own reach: a connection whose key is gone
// leaves the read on the facts held and logs the warm, instead of failing the read.
import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { vi } from "vitest";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const CHAT_MODEL = "gpt-5-mini";
const WARM_FAILED_LINE = "inference: a facts warm failed; the kind read stays on the facts held";

test("a connection whose key is gone reads its tasks on the facts held, and the failed warm is logged", async () => {
  await using root = await createRuntimeRoot({
    providerFetch: () => Promise.resolve(Response.json({ object: "list", data: [{ id: CHAT_MODEL, object: "model" }] })),
  });
  const warn = vi.spyOn(root.logger, "warn");
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENAI_PROVIDER_ID, key: RUNTIME_KEY });
  const created = await root.services.connection.create({
    principal,
    providerId: OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: CHAT_MODEL,
  });
  await root.services.credentials.remove({ principal, credentialId: credential.id });
  const tasks = await root.app.runtime.modelTasks(created, { reach: "list" });
  expect(tasks).toContain("chat");
  expect(warn).toHaveBeenCalledWith(expect.objectContaining({ providerId: OPENAI_PROVIDER_ID }), WARM_FAILED_LINE);
});
