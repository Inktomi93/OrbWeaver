// @subject packages/inference/src/resolve/resolve-task.ts
// A warm that changes the server facts held for a row tells its owner, once, on the user bus; a read that finds what it
// already holds, or re-fetches the same answer, tells no one, so a turn never wakes every roles readout it touches. A
// restarted process counts the stored list as what it held.
import type { UserBusEvent } from "@orb/contracts/user-bus";
import { MS_PER_WEEK } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshDb } from "@orb/testkit/node/composed";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const PROVIDER = "nanogpt";
const MODEL = "vendor/captioner";
const FACTS_CHANGED: UserBusEvent["type"] = "connectionFactsChanged";

/** NanoGPT's lists: the detailed list states the model's input as `input` reads it now, the side lists are empty. */
function nanoGpt(input: { current: readonly string[] }): typeof fetch {
  return (request, init) => {
    const { pathname } = new URL(new Request(request, init).url);
    const data = pathname.endsWith("/models")
      ? [{ id: MODEL, ["context_length"]: 32_000, architecture: { ["input_modalities"]: input.current, ["output_modalities"]: ["text"] } }]
      : [];
    return Promise.resolve(Response.json({ data }));
  };
}

/** Every user-bus event type the owner hears, in order, until the returned stop is called. */
function heard(root: ServerTestHarness): { readonly types: UserBusEvent["type"][]; readonly stop: () => Promise<void> } {
  const stop = new AbortController();
  const types: UserBusEvent["type"][] = [];
  const loop = (async (): Promise<void> => {
    for await (const event of root.app.liveBuses.user.subscribeUserEvents(root.ownerId, stop.signal)) {
      types.push(event.type);
    }
  })();
  return {
    types,
    // The subscription ends on the abort, as every bus listener in a test does; the loop is joined before the root closes.
    stop: async (): Promise<void> => {
      stop.abort();
      await Promise.allSettled([loop]);
    },
  };
}

test("a warm tells the owner when it changes the held facts, and never when it finds or re-fetches the same answer", async () => {
  const input: { current: readonly string[] } = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: nanoGpt(input) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: PROVIDER, credentialId: credential.id, baseUrl: null, model: MODEL });
  const read = (): Promise<unknown> =>
    root.services.connection.capabilities({ principal, connectionId: created.id, signal: new AbortController().signal, listFacts: true });
  await read();

  const listener = heard(root);
  const factsEvents = (): number => listener.types.filter((type) => type === FACTS_CHANGED).length;
  try {
    // Held and fresh: nothing is fetched, nothing moves.
    await read();
    // Past the mirror's ceiling the list is fetched again, and it answers what is held.
    root.clock.advance(MS_PER_WEEK);
    await read();
    expect(factsEvents()).toBe(0);

    // The control: the same re-fetch that reads a new answer tells the owner once.
    input.current = ["text", "image"];
    root.clock.advance(MS_PER_WEEK);
    await read();
    await expect.poll(factsEvents).toBe(1);
  } finally {
    await listener.stop();
  }
});

test("after a restart, the stored list is what the process held, so re-fetching the same answer tells no one", async () => {
  using held = await freshDb();
  const input: { current: readonly string[] } = { current: ["text"] };
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let connectionId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input) });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    const principal = await first.principalFor(first.ownerId);
    const credential = await first.services.credentials.add({ principal, provider: PROVIDER, key: RUNTIME_KEY });
    const created = await first.services.connection.create({ principal, providerId: PROVIDER, credentialId: credential.id, baseUrl: null, model: MODEL });
    connectionId = created.id;
    await first.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, listFacts: true });
  }
  await using second = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input), ...lineage });
  const principal = await second.principalFor(second.ownerId);
  const read = (): Promise<unknown> =>
    second.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, listFacts: true });
  const listener = heard(second);
  const factsEvents = (): number => listener.types.filter((type) => type === FACTS_CHANGED).length;
  try {
    // The restarted process loads the stored list, then past its ceiling fetches the same answer again.
    await read();
    second.clock.advance(MS_PER_WEEK);
    await read();
    expect(factsEvents()).toBe(0);

    // The control: a new answer past the next ceiling tells the owner once.
    input.current = ["text", "image"];
    second.clock.advance(MS_PER_WEEK);
    await read();
    await expect.poll(factsEvents).toBe(1);
  } finally {
    await listener.stop();
  }
});
