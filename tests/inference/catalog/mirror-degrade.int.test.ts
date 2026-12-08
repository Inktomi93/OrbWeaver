// A catalog that cannot be read when a connection resolves degrades the capability to the marked-estimated fallback and
// says so through the runtime's logger. The warning is written from inside the mirror's failure path, so a logger
// method that did not survive being passed by reference would turn an ordinary outage into an unmapped error.
// @subject packages/inference/src/roles/catalog-mirrors.ts

import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const COLD_WARM_FAILED = "inference: catalog cold-warm failed — capability degrades to the marked-estimated fallback";

test("an OpenRouter connection resolves while its catalog is down, and the degrade is warned through the runtime logger", async () => {
  const down: typeof fetch = () => Promise.resolve(new Response("upstream down", { status: 503 }));
  await using root = await createRuntimeRoot({ providerFetch: down, logLevel: "warn" });
  const connection = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "vendor/uncatalogued-model" });
  // A full-reach resolve is the read that warms the catalog.
  const resolved = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    task: "chat",
    connectionId: connection.connectionId,
    reach: "full",
  });
  expect(resolved.resolved.model).toBe("vendor/uncatalogued-model");
  expect(root.observability.logLines(200).some((line) => line.includes(COLD_WARM_FAILED))).toBe(true);
});
