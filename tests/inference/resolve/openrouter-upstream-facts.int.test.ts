// @subject packages/inference/src/roles/catalog-warms.ts
// A full read of an OpenRouter connection also reads which upstreams serve its model, once per catalog row, and the
// capability folds what every upstream states. When that list does not answer, the model row's union stands and the
// facts name the list they came from; the failed list is not asked again on the next read.
import type { GenerationRead } from "@orb/contracts/inference";
import { leafAt, requireGenerationRead, winnerOf } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { DEEPSEEK_V3_2, routerHost } from "../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = "openrouter";
const MODEL = DEEPSEEK_V3_2.row.id;

/** Two full capability reads of one OpenRouter connection, and every model whose upstream list the router was asked for. */
async function samplingReads(
  upstreamStatus?: number,
): Promise<{ readonly first: GenerationRead; readonly second: GenerationRead; readonly asked: readonly string[] }> {
  const host = routerHost([DEEPSEEK_V3_2], upstreamStatus);
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model: MODEL });
  const read = async (): Promise<GenerationRead> =>
    requireGenerationRead(
      await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal }),
    );
  const first = await read();
  const second = await read();
  return { first, second, asked: [...host.asked] };
}

function samplingCite(leaves: GenerationRead["leaves"]): string | undefined {
  return winnerOf(leafAt(leaves, ["sampling"]))?.cite?.cite;
}

test("a full read folds the knobs every upstream takes, and asks for the upstream list once", async () => {
  const { first, second, asked } = await samplingReads();
  expect(Object.keys(first.generation.sampling).toSorted()).toEqual(["temperature", "topP"]);
  expect(samplingCite(first.leaves)).toMatch(/\/endpoints: /u);
  expect(second.generation.sampling).toEqual(first.generation.sampling);
  expect(asked).toEqual([MODEL]);
});

test("an upstream list that fails leaves the model row's union, named as such, and is not asked again", async () => {
  const { first, second, asked } = await samplingReads(503);
  expect(first.generation.sampling).toMatchObject({ topK: expect.any(Object), minP: expect.any(Object), seed: true, stop: true });
  expect(samplingCite(first.leaves)).toMatch(/\/models: .*not read or named none$/u);
  expect(second.generation.sampling).toEqual(first.generation.sampling);
  expect(asked).toEqual([MODEL]);
});
