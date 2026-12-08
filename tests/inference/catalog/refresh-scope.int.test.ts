// A forced catalog refresh forgets what its provider's URL held and nothing else: a fixed-URL provider drops the lists
// read at its own URL and leaves an endpoint on another host held, while an endpoint provider (no URL of its own) drops
// every endpoint's list. Each case counts the list requests each host answers across resolves.
// @subject packages/inference/src/roles/catalog-mirrors.ts
import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const BOX = "http://box.local:8080/v1";
const HOSTED_HOST = "api.openai.com";
const BOX_HOST = "box.local";

type Counts = Record<string, number>;

function listing(counts: Counts): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET" && new URL(request.url).pathname.endsWith("/models")) {
      const { hostname } = new URL(request.url);
      counts[hostname] = (counts[hostname] ?? 0) + 1;
    }
    return Promise.resolve(Response.json({ object: "list", data: [{ id: "listed-model", object: "model" }] }));
  };
}

async function resolveBoth(root: ServerTestHarness, ids: readonly UserConnectionId[]): Promise<void> {
  const principal = await root.principalFor(root.ownerId);
  for (const connectionId of ids) {
    await root.app.runtime.resolve({ signal: new AbortController().signal, principal, task: "chat", connectionId, reach: "full" });
  }
}

test("refreshing a fixed-URL provider re-reads its own list and leaves an endpoint on another host held; an endpoint provider drops every endpoint", async () => {
  const counts: Counts = {};
  await using root = await createRuntimeRoot({ providerFetch: listing(counts) });
  const hosted = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "listed-model", key: "hosted-key" });
  const box = await wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: "listed-model", baseUrl: BOX });
  const ids = [hosted.connectionId, box.connectionId];

  await resolveBoth(root, ids);
  const warm = { ...counts };
  expect(warm[HOSTED_HOST]).toBeGreaterThan(0);
  expect(warm[BOX_HOST]).toBeGreaterThan(0);
  // Control: with nothing refreshed, a second pair of resolves reads no list again.
  await resolveBoth(root, ids);
  expect(counts).toEqual(warm);

  await root.app.runtime.catalogs.refresh(hosted.providerId);
  await resolveBoth(root, ids);
  expect(counts[HOSTED_HOST]).toBeGreaterThan(warm[HOSTED_HOST] ?? 0);
  expect(counts[BOX_HOST]).toBe(warm[BOX_HOST]);

  const afterHosted = { ...counts };
  await root.app.runtime.catalogs.refresh(box.providerId);
  await resolveBoth(root, ids);
  expect(counts[BOX_HOST]).toBeGreaterThan(afterHosted[BOX_HOST] ?? 0);
});
