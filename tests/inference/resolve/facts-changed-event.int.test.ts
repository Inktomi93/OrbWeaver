// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/catalog/mirror.ts
// A new answer in a fact source tells every owner whose rows read it, once, on the user bus, whichever read brought it:
// the owner's own warm, another owner's warm of a shared catalog, a model-list read or the admin refresh. A read that
// finds what it already holds, or re-fetches the same answer, tells no one, so a turn never wakes every roles readout it
// touches. A restarted process counts the stored list as what it held. A removed row's owner is told nothing more.
import type { ProviderId } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, providerDialect, providerIdSchema } from "@orb/contracts/inference";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import type { UserId } from "@orb/kit/ids";
import { MS_PER_WEEK } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshDb } from "@orb/testkit/node/composed";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const NANOGPT = providerIdSchema.parse("nanogpt");
const MODEL = "vendor/captioner";
const FACTS_CHANGED: UserBusEvent["type"] = "connectionFactsChanged";
/** Published after an act so a listener knows where the act's own events end; the bus is live-only. */
const HEARD_END: UserBusEvent = { type: "charactersChanged" };

/** The model's input as a host states it now. */
interface StatedInput {
  current: readonly string[];
}

/** NanoGPT's lists: the detailed list states the model's input as `input` reads it now, the side lists are empty. */
function nanoGpt(input: StatedInput): typeof fetch {
  return (request, init) => {
    const { pathname } = new URL(new Request(request, init).url);
    const data = pathname.endsWith("/models")
      ? [{ id: MODEL, ["context_length"]: 32_000, architecture: { ["input_modalities"]: input.current, ["output_modalities"]: ["text"] } }]
      : [];
    return Promise.resolve(Response.json({ data }));
  };
}

/** OpenRouter's keyless catalog: the chat list states the model's input as `input` reads it now, the kind lists are empty. */
function openRouterHost(input: StatedInput): typeof fetch {
  return (request, init) => {
    const url = new URL(new Request(request, init).url);
    const data =
      url.searchParams.get("output_modalities") === null
        ? [{ id: MODEL, ["context_length"]: 32_000, architecture: { ["input_modalities"]: input.current, ["output_modalities"]: ["text"] } }]
        : [];
    return Promise.resolve(Response.json({ data }));
  };
}

function openRouterId(): ProviderId {
  const row = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === "openrouter");
  if (row === undefined) {
    throw new Error("the built-in providers carry no OpenRouter row");
  }
  return row.id;
}

/** What one owner hears on the user bus: `since()` answers the event types heard since its last call. */
function listen(root: ServerTestHarness, ownerId: UserId): { readonly since: () => Promise<UserBusEvent["type"][]>; readonly stop: () => void } {
  const stop = new AbortController();
  const events = root.app.liveBuses.user.subscribeUserEvents(ownerId, stop.signal)[Symbol.asyncIterator]();
  return {
    since: async (): Promise<UserBusEvent["type"][]> => {
      root.app.liveBuses.user.publishUserEvent(ownerId, HEARD_END);
      const types: UserBusEvent["type"][] = [];
      for (let next = await events.next(); !next.done && next.value !== HEARD_END; next = await events.next()) {
        types.push(next.value.type);
      }
      return types;
    },
    stop: (): void => {
      stop.abort();
    },
  };
}

/** One owner's row on `providerId`, with its facts read (the roles readout's read) and the add dialog's list read. */
async function rowFor(
  root: ServerTestHarness,
  ownerId: UserId,
  providerId: ProviderId,
): Promise<{
  readonly id: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  readonly read: () => Promise<readonly string[]>;
  readonly list: () => Promise<unknown>;
  readonly remove: () => Promise<void>;
}> {
  const principal = await root.principalFor(ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model: MODEL });
  return {
    id: created.id,
    read: async (): Promise<readonly string[]> => {
      const { capability } = await root.services.connection.capabilities({
        principal,
        connectionId: created.id,
        signal: new AbortController().signal,
        reach: "list",
      });
      return capability.kind === "generation" ? capability.generation.input : [];
    },
    list: () => root.services.connection.draftCatalogModels({ signal: new AbortController().signal, principal, providerId }),
    remove: () => root.services.connection.remove({ principal, connectionId: created.id }),
  };
}

test("a warm tells the owner when it changes the held facts, and never when it finds or re-fetches the same answer", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: nanoGpt(input) });
  const row = await rowFor(root, root.ownerId, NANOGPT);
  await row.read();
  const owner = listen(root, root.ownerId);
  try {
    // Held and fresh: nothing is fetched, nothing moves.
    await row.read();
    // Past the mirror's ceiling the list is fetched again, and it answers what is held.
    root.clock.advance(MS_PER_WEEK);
    await row.read();
    expect(await owner.since()).toEqual([]);

    // The control: the same re-fetch that reads a new answer tells the owner once.
    input.current = ["text", "image"];
    root.clock.advance(MS_PER_WEEK);
    expect(await row.read()).toEqual(["text", "image"]);
    expect(await owner.since()).toEqual([FACTS_CHANGED]);
  } finally {
    owner.stop();
  }
});

test("a new row's first warm tells its owner the facts it found", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGpt({ current: ["text"] }) });
  const owner = listen(root, root.ownerId);
  try {
    const row = await rowFor(root, root.ownerId, NANOGPT);
    expect(await owner.since()).toContain(FACTS_CHANGED);
    // Held now: the next read finds what the first warm brought and tells no one.
    await row.read();
    expect(await owner.since()).toEqual([]);
  } finally {
    owner.stop();
  }
});

test("after a restart, the stored list is what the process held, so re-fetching the same answer tells no one", async () => {
  using held = await freshDb();
  const input: StatedInput = { current: ["text"] };
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let connectionId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input) });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    const principal = await first.principalFor(first.ownerId);
    const credential = await first.services.credentials.add({ principal, provider: NANOGPT, key: RUNTIME_KEY });
    const created = await first.services.connection.create({ principal, providerId: NANOGPT, credentialId: credential.id, baseUrl: null, model: MODEL });
    connectionId = created.id;
    await first.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, reach: "list" });
  }
  await using second = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input), ...lineage });
  const principal = await second.principalFor(second.ownerId);
  const read = (): Promise<unknown> =>
    second.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, reach: "list" });
  const owner = listen(second, second.ownerId);
  try {
    // The restarted process loads the stored list, then past its ceiling fetches the same answer again.
    await read();
    second.clock.advance(MS_PER_WEEK);
    await read();
    expect(await owner.since()).toEqual([]);

    // The control: a new answer past the next ceiling tells the owner once.
    input.current = ["text", "image"];
    second.clock.advance(MS_PER_WEEK);
    await read();
    expect(await owner.since()).toEqual([FACTS_CHANGED]);
  } finally {
    owner.stop();
  }
});

test("after a restart, a row whose first read is a warm that brings a new answer tells its owner", async () => {
  using held = await freshDb();
  const input: StatedInput = { current: ["text"] };
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let connectionId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input) });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    const principal = await first.principalFor(first.ownerId);
    const credential = await first.services.credentials.add({ principal, provider: NANOGPT, key: RUNTIME_KEY });
    connectionId = (await first.services.connection.create({ principal, providerId: NANOGPT, credentialId: credential.id, baseUrl: null, model: MODEL })).id;
  }
  // While the process was down the stored list aged past its ceiling and the server's answer changed.
  input.current = ["text", "image"];
  lineage.clock.advance(MS_PER_WEEK);
  await using second = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input), ...lineage });
  const principal = await second.principalFor(second.ownerId);
  const owner = listen(second, second.ownerId);
  try {
    await second.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, reach: "list" });
    expect(await owner.since()).toEqual([FACTS_CHANGED]);
  } finally {
    owner.stop();
  }
});

test("after a restart, an owner whose rows were only shown from held facts is told when another owner's warm changes them", async () => {
  using held = await freshDb();
  const input: StatedInput = { current: ["text"] };
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let ownerB: UserId;
  let rowA: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createRuntimeRoot({ db: held.db, providerFetch: openRouterHost(input) });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    ownerB = (await first.actor()).id;
    rowA = (await rowFor(first, first.ownerId, openRouterId())).id;
    await rowFor(first, ownerB, openRouterId());
  }
  await using second = await createRuntimeRoot({ db: held.db, providerFetch: openRouterHost(input), ...lineage });
  // B's connection list judges its row from the held facts alone, with no dial.
  await second.services.connection.list({ principal: await second.principalFor(ownerB) });
  const b = listen(second, ownerB);
  try {
    input.current = ["text", "image"];
    second.clock.advance(MS_PER_WEEK);
    await second.services.connection.capabilities({
      principal: await second.principalFor(second.ownerId),
      connectionId: rowA,
      signal: new AbortController().signal,
      reach: "list",
    });
    expect(await b.since()).toEqual([FACTS_CHANGED]);
  } finally {
    b.stop();
  }
});

test("one owner's warm of the shared router catalog tells every owner whose row reads it, and the later read tells no one", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const ownerB = (await root.actor()).id;
  const rowA = await rowFor(root, root.ownerId, openRouterId());
  const rowB = await rowFor(root, ownerB, openRouterId());
  await rowA.read();
  await rowB.read();
  const a = listen(root, root.ownerId);
  const b = listen(root, ownerB);
  try {
    input.current = ["text", "image"];
    root.clock.advance(MS_PER_WEEK);
    await rowA.read();
    expect({ a: await a.since(), b: await b.since() }).toEqual({ a: [FACTS_CHANGED], b: [FACTS_CHANGED] });

    // B's own read finds the answer A's warm brought: its facts moved already, and it is told nothing again.
    expect(await rowB.read()).toEqual(["text", "image"]);
    expect({ a: await a.since(), b: await b.since() }).toEqual({ a: [], b: [] });
  } finally {
    a.stop();
    b.stop();
  }
});

test("the add dialog's model-list read that brings a new catalog tells the owner whose row reads it", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const row = await rowFor(root, root.ownerId, openRouterId());
  await row.read();
  const owner = listen(root, root.ownerId);
  try {
    input.current = ["text", "image"];
    root.clock.advance(MS_PER_WEEK);
    await row.list();
    expect(await owner.since()).toEqual([FACTS_CHANGED]);
    // The control: the facts the list read brought are the ones the row reads now.
    expect(await row.read()).toEqual(["text", "image"]);
    expect(await owner.since()).toEqual([]);
  } finally {
    owner.stop();
  }
});

test("the admin refresh that brings a new catalog tells the owner whose row reads it", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const row = await rowFor(root, root.ownerId, openRouterId());
  await row.read();
  const owner = listen(root, root.ownerId);
  try {
    input.current = ["text", "image"];
    expect(await root.services.connection.refreshCatalog({ providerId: openRouterId() })).toEqual({ state: "complete", models: 1 });
    expect(await owner.since()).toEqual([FACTS_CHANGED]);
    expect(await row.read()).toEqual(["text", "image"]);
  } finally {
    owner.stop();
  }
});

test("an owner whose row is removed is told nothing more about the catalog it read", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const ownerB = (await root.actor()).id;
  const rowA = await rowFor(root, root.ownerId, openRouterId());
  const rowB = await rowFor(root, ownerB, openRouterId());
  await rowA.read();
  await rowB.read();
  await rowB.remove();
  const a = listen(root, root.ownerId);
  const b = listen(root, ownerB);
  try {
    input.current = ["text", "image"];
    root.clock.advance(MS_PER_WEEK);
    await rowA.read();
    // The control: the owner whose row still reads the catalog is told.
    expect({ a: await a.since(), b: await b.since() }).toEqual({ a: [FACTS_CHANGED], b: [] });
  } finally {
    a.stop();
    b.stop();
  }
});
