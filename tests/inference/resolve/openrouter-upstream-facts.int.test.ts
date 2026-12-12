// @subject packages/inference/src/roles/catalog-warms.ts
// @subject packages/inference/src/roles/shared-catalog-reads.ts
// A full read of an OpenRouter connection also reads which upstreams serve its model, once per catalog row, amends that
// row and no other, and the capability folds what every upstream states. A list that fails, names no upstream or does not
// answer within the read deadline leaves the model row's union, with a warn line naming the model; the same row's list is
// not asked again. Only the facts a provider list decided carry its cite. A caller's abort releases its own wait.
import type { GenerationRead } from "@orb/contracts/inference";
import { leafAt, OPENROUTER_PROVIDER_ID, requireGenerationRead, winnerOf } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { SERVER_READ_TIMEOUT_MS } from "#inference/backends/http/fetch-json.ts";
import { RESOLUTION_ABORTED_MESSAGE } from "#inference/contract/abort-wait.ts";
import { upstreamListEmptyLine, upstreamListUnansweredLine } from "#inference/roles/shared-catalog-reads.ts";
import type { RecordedModel, UpstreamFault } from "../catalog/openrouter-upstreams.fixtures.ts";
import { DEEPSEEK_V3_2, MYTHOS_5, routerHost, SONNET_5_5 } from "../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, observeRuntimeTimers, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const LOG_SCAN_LIMIT = 200;

/** A runtime root over a router that lists `models`, and a full capability read of a connection on any of them. */
async function routerRoot(
  models: readonly RecordedModel[],
  fault?: UpstreamFault,
  timers?: ReturnType<typeof observeRuntimeTimers>["timers"],
): Promise<
  AsyncDisposable & {
    readonly root: ServerTestHarness;
    readonly asked: readonly string[];
    readonly dialed: readonly string[];
    readonly read: (model: string, signal?: AbortSignal) => Promise<GenerationRead>;
  }
> {
  const host = routerHost(models, fault);
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createRuntimeRoot({ providerFetch: host.fetch, logLevel: "warn", ...(timers === undefined ? {} : { timers }) }));
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const read = async (model: string, signal = new AbortController().signal): Promise<GenerationRead> => {
    const created = await root.services.connection.create({ principal, providerId: OPENROUTER_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model });
    return requireGenerationRead(capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal })));
  };
  const owned = construction.move();
  return { root, asked: host.asked, dialed: host.dialed, read, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

function samplingCite(leaves: GenerationRead["leaves"]): string | undefined {
  return winnerOf(leafAt(leaves, ["sampling"]))?.cite?.cite;
}

/** Each leaf an advertised attempt with a cite sits on, as its keys joined. */
function citedAdvertisedLeaves(leaves: GenerationRead["leaves"]): readonly string[] {
  const attempts: readonly { readonly keys: readonly string[]; readonly attempts: readonly { readonly source: string; readonly cite?: unknown }[] }[] = leaves;
  return attempts
    .filter((leaf) => leaf.attempts.some((attempt) => attempt.source === "advertised" && attempt.cite !== undefined))
    .map((leaf) => leaf.keys.join(" "));
}

function logOf(root: ServerTestHarness): string {
  return root.observability.logLines(LOG_SCAN_LIMIT).join("\n");
}

test("a full read folds the knobs every upstream takes, amends only its own row, and asks for each list once", async () => {
  // DeepSeek is listed second, so a read that amends the first row, or every row, loses Sonnet's row or DeepSeek's facts.
  await using router = await routerRoot([SONNET_5_5, DEEPSEEK_V3_2, MYTHOS_5]);
  const first = await router.read(DEEPSEEK_V3_2.row.id);
  const second = await router.read(DEEPSEEK_V3_2.row.id);
  const sonnet = await router.read(SONNET_5_5.row.id);
  expect(Object.keys(first.generation.sampling).toSorted()).toEqual(["temperature", "topP"]);
  // The cite names the list at the URL the read dialed, resolved for this model.
  expect(router.dialed[0]).toContain(DEEPSEEK_V3_2.row.id);
  expect(samplingCite(first.leaves)).toContain(router.dialed[0]);
  // The cite sits on the leaves the provider list decided, and on no other.
  expect(citedAdvertisedLeaves(first.leaves).toSorted()).toEqual(["sampling", "tools", "turns providerImplicitPromptCache"]);
  expect(second.generation.sampling).toEqual(first.generation.sampling);
  expect(router.dialed[1]).toContain(SONNET_5_5.row.id);
  expect(samplingCite(sonnet.leaves)).toContain(router.dialed[1]);
  expect(router.asked).toEqual([DEEPSEEK_V3_2.row.id, SONNET_5_5.row.id]);
  // Lists that name upstreams raise no warn line, and the same root's log does take one for a list that names none.
  const warned = (model: string): boolean =>
    [upstreamListEmptyLine(model), upstreamListUnansweredLine(model)].some((line) => logOf(router.root).includes(line));
  expect([DEEPSEEK_V3_2.row.id, SONNET_5_5.row.id].map(warned)).toEqual([false, false]);
  await router.read(MYTHOS_5.row.id);
  expect(warned(MYTHOS_5.row.id)).toBe(true);
});

test("an upstream list that fails leaves the model row's union, named on a warn line, cited on no fact, and not asked again", async () => {
  await using router = await routerRoot([DEEPSEEK_V3_2], 503);
  const first = await router.read(DEEPSEEK_V3_2.row.id);
  const second = await router.read(DEEPSEEK_V3_2.row.id);
  expect(first.generation.sampling).toMatchObject({ topK: expect.any(Object), minP: expect.any(Object), seed: true, stop: true });
  // No provider list was read, so no fact names one.
  expect(citedAdvertisedLeaves(first.leaves)).toEqual([]);
  const failureLine = logOf(router.root)
    .split("\n")
    .find((line) => line.includes(upstreamListUnansweredLine(DEEPSEEK_V3_2.row.id)));
  expect(failureLine).toContain("HTTP 503");
  expect(second.generation.sampling).toEqual(first.generation.sampling);
  expect(router.asked).toEqual([DEEPSEEK_V3_2.row.id]);
});

test("a list that names no upstream leaves the model row's union and says so on a warn line", async () => {
  await using router = await routerRoot([MYTHOS_5]);
  const read = await router.read(MYTHOS_5.row.id);
  expect(read.generation.sampling).toEqual({ stop: true });
  // The list decided only the knobs, so its cite sits on them and on no other fact.
  expect(citedAdvertisedLeaves(read.leaves)).toEqual(["sampling"]);
  expect(samplingCite(read.leaves)).toContain(router.dialed[0]);
  expect(logOf(router.root)).toContain(upstreamListEmptyLine(MYTHOS_5.row.id));
  expect(router.asked).toEqual([MYTHOS_5.row.id]);
});

test("a list that does not answer ends at the read deadline, and the read resolves on the model row's union", async () => {
  const timer = observeRuntimeTimers();
  await using router = await routerRoot([DEEPSEEK_V3_2], "stall", timer.timers);
  const pending = router.read(DEEPSEEK_V3_2.row.id);
  const cancel = new AbortController();
  const deadline = await timer.next((window) => window.ms === SERVER_READ_TIMEOUT_MS, cancel.signal);
  deadline.fire();
  const read = await pending;
  expect(read.generation.sampling).toMatchObject({ topK: expect.any(Object), seed: true });
  expect(logOf(router.root)).toContain(upstreamListUnansweredLine(DEEPSEEK_V3_2.row.id));
});

test("a caller's abort releases its wait on a list that does not answer", async () => {
  const timer = observeRuntimeTimers();
  await using router = await routerRoot([DEEPSEEK_V3_2], "stall", timer.timers);
  const stop = new AbortController();
  const pending = router.read(DEEPSEEK_V3_2.row.id, stop.signal);
  await expect.poll(() => router.asked.length).toBe(1);
  stop.abort();
  await expect(pending).rejects.toThrow(RESOLUTION_ABORTED_MESSAGE);
});
