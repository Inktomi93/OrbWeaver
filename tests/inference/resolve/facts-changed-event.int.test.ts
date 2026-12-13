// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/catalog/mirror.ts
// A new answer in a fact source tells every owner whose rows read it, once, on the user bus, whichever read brought it:
// the owner's own warm, another owner's warm of a shared catalog, a model-list read or the admin refresh. A read that
// finds what it already holds, or re-fetches the same answer, tells no one, so a turn never wakes every roles readout it
// touches. A restarted process counts the stored list as what it held. A row hears only the mirrors it reads now: a
// row that moved to another list, or was saved onto another server, hears nothing more of the one it left, and a
// removed row's owner is told nothing more, even when a read of the row was still waiting on its host.
import type { ConnectionView, ProviderId } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, CUSTOM_OPENAI_PROVIDER_ID, DIALECT, NANOGPT_PROVIDER_ID, providerDialect, providerIdSchema } from "@orb/contracts/inference";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import type { Resolved } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import { MS_PER_WEEK } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshDb, hearUserBus } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, createServerHarness, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const NANOGPT = providerIdSchema.parse(NANOGPT_PROVIDER_ID);
const OWN_SERVER = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const MODEL = "vendor/captioner";
const FACTS_CHANGED: UserBusEvent = { type: "connectionFactsChanged" };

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
  const row = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === DIALECT.openrouter);
  if (row === undefined) {
    throw new Error("the built-in providers carry no OpenRouter row");
  }
  return row.id;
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
}> {
  const principal = await root.principalFor(ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model: MODEL });
  return {
    id: created.id,
    read: async (): Promise<readonly string[]> => {
      const { capability } = capabilityReadOf(
        await root.services.connection.capabilities({
          principal,
          connectionId: created.id,
          signal: new AbortController().signal,
          reach: "list",
        }),
      );
      return capability.kind === "generation" ? capability.generation.input : [];
    },
    list: () => root.services.connection.draftCatalogModels({ signal: new AbortController().signal, principal, providerId }),
  };
}

/** Every row the owner has goes: an owner is seeded with rows of its own beside the one a case adds, and each of them reads
 *  the router's catalog, so an owner with one row left is still rightly told. */
async function removeEveryRow(root: ServerTestHarness, ownerId: UserId): Promise<void> {
  const principal = await root.principalFor(ownerId);
  for (const { id } of await root.services.connection.list({ principal })) {
    await root.services.connection.remove({ principal, connectionId: id });
  }
}

test("a warm tells the owner when it changes the held facts, and never when it finds or re-fetches the same answer", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: nanoGpt(input) });
  const row = await rowFor(root, root.ownerId, NANOGPT);
  await row.read();
  using owner = hearUserBus(root, root.ownerId);
  // Held and fresh: nothing is fetched, nothing moves.
  await row.read();
  // Past the mirror's ceiling the list is fetched again, and it answers what is held.
  root.clock.advance(MS_PER_WEEK);
  await row.read();
  expect(await owner.heard()).toEqual([]);

  // The control: the same re-fetch that reads a new answer tells the owner once.
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  expect(await row.read()).toEqual(["text", "image"]);
  expect(await owner.heard()).toEqual([FACTS_CHANGED]);
});

test("a new row's first warm tells its owner the facts it found", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGpt({ current: ["text"] }) });
  using owner = hearUserBus(root, root.ownerId);
  const row = await rowFor(root, root.ownerId, NANOGPT);
  expect(await owner.heard()).toContainEqual(FACTS_CHANGED);
  // Held now: the next read finds what the first warm brought and tells no one.
  await row.read();
  expect(await owner.heard()).toEqual([]);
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
    capabilityReadOf(await first.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, reach: "list" }));
  }
  await using second = await createRuntimeRoot({ db: held.db, providerFetch: nanoGpt(input), ...lineage });
  const principal = await second.principalFor(second.ownerId);
  const read = (): Promise<unknown> =>
    second.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, reach: "list" });
  using owner = hearUserBus(second, second.ownerId);
  // The restarted process loads the stored list, then past its ceiling fetches the same answer again.
  await read();
  second.clock.advance(MS_PER_WEEK);
  await read();
  expect(await owner.heard()).toEqual([]);

  // The control: a new answer past the next ceiling tells the owner once.
  input.current = ["text", "image"];
  second.clock.advance(MS_PER_WEEK);
  await read();
  expect(await owner.heard()).toEqual([FACTS_CHANGED]);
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
  using owner = hearUserBus(second, second.ownerId);
  capabilityReadOf(await second.services.connection.capabilities({ principal, connectionId, signal: new AbortController().signal, reach: "list" }));
  expect(await owner.heard()).toEqual([FACTS_CHANGED]);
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
  using b = hearUserBus(second, ownerB);
  input.current = ["text", "image"];
  second.clock.advance(MS_PER_WEEK);
  capabilityReadOf(
    await second.services.connection.capabilities({
      principal: await second.principalFor(second.ownerId),
      connectionId: rowA,
      signal: new AbortController().signal,
      reach: "list",
    }),
  );
  expect(await b.heard()).toEqual([FACTS_CHANGED]);
});

test("one owner's warm of the shared router catalog tells every owner whose row reads it, and the later read tells no one", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const ownerB = (await root.actor()).id;
  const rowA = await rowFor(root, root.ownerId, openRouterId());
  const rowB = await rowFor(root, ownerB, openRouterId());
  await rowA.read();
  await rowB.read();
  using a = hearUserBus(root, root.ownerId);
  using b = hearUserBus(root, ownerB);
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  await rowA.read();
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [FACTS_CHANGED], b: [FACTS_CHANGED] });

  // B's own read finds the answer A's warm brought: its facts moved already, and it is told nothing again.
  expect(await rowB.read()).toEqual(["text", "image"]);
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [], b: [] });
});

test("the add dialog's model-list read that brings a new catalog tells the owner whose row reads it", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const row = await rowFor(root, root.ownerId, openRouterId());
  await row.read();
  using owner = hearUserBus(root, root.ownerId);
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  await row.list();
  expect(await owner.heard()).toEqual([FACTS_CHANGED]);
  // The control: the facts the list read brought are the ones the row reads now.
  expect(await row.read()).toEqual(["text", "image"]);
  expect(await owner.heard()).toEqual([]);
});

test("the admin refresh that brings a new catalog tells the owner whose row reads it", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const row = await rowFor(root, root.ownerId, openRouterId());
  await row.read();
  using owner = hearUserBus(root, root.ownerId);
  input.current = ["text", "image"];
  expect(await root.services.connection.refreshCatalog({ providerId: openRouterId() })).toEqual({ state: "complete", models: 1 });
  expect(await owner.heard()).toEqual([FACTS_CHANGED]);
  expect(await row.read()).toEqual(["text", "image"]);
});

test("an owner whose row is removed is told nothing more about the catalog it read", async () => {
  const input: StatedInput = { current: ["text"] };
  await using root = await createRuntimeRoot({ providerFetch: openRouterHost(input) });
  const ownerB = (await root.actor()).id;
  const rowA = await rowFor(root, root.ownerId, openRouterId());
  const rowB = await rowFor(root, ownerB, openRouterId());
  await rowA.read();
  await rowB.read();
  await removeEveryRow(root, ownerB);
  using a = hearUserBus(root, root.ownerId);
  using b = hearUserBus(root, ownerB);
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  await rowA.read();
  // The control: the owner whose row still reads the catalog is told.
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [FACTS_CHANGED], b: [] });
});

test("a row removed while its read waits on the host is told nothing more once that read ends", async () => {
  const input: StatedInput = { current: ["text"] };
  const host = openRouterHost(input);
  let hold: { readonly reached: PromiseWithResolvers<void>; readonly release: Promise<void> } | null = null;
  const held: typeof fetch = async (request, init) => {
    if (hold !== null) {
      hold.reached.resolve();
      await hold.release;
    }
    return await host(request, init);
  };
  await using root = await createRuntimeRoot({ providerFetch: held });
  const ownerB = (await root.actor()).id;
  const rowA = await rowFor(root, root.ownerId, openRouterId());
  const rowB = await rowFor(root, ownerB, openRouterId());
  await rowA.read();
  await rowB.read();

  // B's read starts a warm that waits on the host, and B's row is removed while it waits.
  const release = Promise.withResolvers<void>();
  hold = { reached: Promise.withResolvers<void>(), release: release.promise };
  root.clock.advance(MS_PER_WEEK);
  const reading = rowB.read().catch(() => undefined);
  await hold.reached.promise;
  await removeEveryRow(root, ownerB);
  hold = null;
  release.resolve();
  await reading;

  using a = hearUserBus(root, root.ownerId);
  using b = hearUserBus(root, ownerB);
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  await rowA.read();
  // The control: the owner whose row still reads the catalog is told.
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [FACTS_CHANGED], b: [] });
});

test("a row whose first read joins another owner's fetch of the shared catalog is told what it brought, once that fetch ends", async () => {
  const input: StatedInput = { current: ["text"] };
  const host = openRouterHost(input);
  let hold: { readonly reached: PromiseWithResolvers<void>; readonly release: Promise<void> } | null = null;
  const held: typeof fetch = async (request, init) => {
    if (hold !== null) {
      hold.reached.resolve();
      await hold.release;
    }
    return await host(request, init);
  };
  await using root = await createRuntimeRoot({ providerFetch: held });
  const ownerB = (await root.actor()).id;
  const rowA = await rowFor(root, root.ownerId, openRouterId());
  await rowA.read();
  // B's row exists and has read nothing yet, so no warm has noted it a reader of the catalog.
  const rowB = await rowFor(root, ownerB, openRouterId());
  using a = hearUserBus(root, root.ownerId);
  using b = hearUserBus(root, ownerB);

  // A's read starts the fetch of the new answer and waits on the host; B's first read joins that fetch.
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  const release = Promise.withResolvers<void>();
  hold = { reached: Promise.withResolvers<void>(), release: release.promise };
  const readingA = rowA.read();
  await hold.reached.promise;
  const readingB = rowB.read();
  hold = null;
  release.resolve();
  expect(await readingB).toEqual(["text", "image"]);
  await readingA;
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [FACTS_CHANGED], b: [FACTS_CHANGED] });
});

const SERVER_URL = "http://8.8.8.8:9999/v1";
const OTHER_SERVER_URL = "http://8.8.4.4:9999/v1";
const SERVER_MODEL = "org/qwen3.8-27b:int8";

/** Own servers by host: each answers as `kind` and lists the model with the window `windows` holds for its host. */
function ownServers(state: { kind: "vllm" | "ollama"; readonly windows: Map<string, number> }): typeof fetch {
  return (request, init) => {
    const url = new URL(new Request(request, init).url);
    if (url.pathname === "/" && state.kind === "ollama") {
      return Promise.resolve(new Response("Ollama is running", { headers: { "content-type": "text/plain; charset=utf-8" } }));
    }
    const window = state.windows.get(url.host);
    if (url.pathname === "/v1/models" && window !== undefined) {
      return Promise.resolve(
        Response.json({
          object: "list",
          data: [
            {
              id: SERVER_MODEL,
              object: "model",
              ["owned_by"]: state.kind === "vllm" ? "vllm" : "library",
              ["max_model_len"]: window,
              ["context_length"]: window,
            },
          ],
        }),
      );
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  };
}

/** One owner's own-server row at `baseUrl`, its full resolve, and its save of another URL. */
async function ownServerRow(
  root: ServerTestHarness,
  ownerId: UserId,
  baseUrl: string,
  detectServer: boolean,
): Promise<{ readonly resolve: () => Promise<Resolved["features"]>; readonly moveTo: (url: string) => Promise<ConnectionView> }> {
  const principal = await root.principalFor(ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: OWN_SERVER,
    credentialId: null,
    baseUrl,
    model: SERVER_MODEL,
    declared: { kind: "generation", server: { detectServer } },
  });
  return {
    resolve: async () =>
      (await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id })).resolved
        .features,
    moveTo: (url) => root.services.connection.update({ principal, connectionId: row.id, patch: { baseUrl: url } }),
  };
}

test("a warm that brings a new answer to more than one source the row reads tells its owner once", async () => {
  // The server's list names no server at first; then it carries vLLM's model card and a new window, which changes both
  // the detect answer and the list the row reads at the URL.
  let card = false;
  const fetchImpl: typeof fetch = (request, init) => {
    const url = new URL(new Request(request, init).url);
    if (url.pathname !== "/v1/models") {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    const model = { id: SERVER_MODEL, object: "model", ["max_model_len"]: card ? 16_384 : 32_768 };
    return Promise.resolve(
      Response.json({
        object: "list",
        data: [card ? { ...model, ["owned_by"]: "vllm", root: SERVER_MODEL, permission: [] } : { ...model, ["owned_by"]: "library" }],
      }),
    );
  };
  await using root = await createServerHarness({ providerFetch: fetchImpl });
  const row = await ownServerRow(root, root.ownerId, SERVER_URL, true);
  expect((await row.resolve()).modelInfoApi).toBeUndefined();
  using owner = hearUserBus(root, root.ownerId);
  card = true;
  root.clock.advance(MS_PER_WEEK);
  await row.resolve();
  expect(await owner.heard()).toEqual([FACTS_CHANGED]);
});

test("a row whose server turned out to be another kind reads another list, and hears nothing more of the list it left", async () => {
  const state = { kind: "vllm" as "vllm" | "ollama", windows: new Map([[new URL(SERVER_URL).host, 32_768]]) };
  await using root = await createServerHarness({ providerFetch: ownServers(state) });
  const ownerB = (await root.actor()).id;
  const rowA = await ownServerRow(root, root.ownerId, SERVER_URL, true);
  const rowB = await ownServerRow(root, ownerB, SERVER_URL, false);
  expect((await rowA.resolve()).modelInfoApi).toBeUndefined();
  await rowB.resolve();

  // A's warm finds Ollama, so A reads the Ollama reader's list on the URL, not the plain list B reads.
  state.kind = "ollama";
  root.clock.advance(MS_PER_WEEK);
  expect((await rowA.resolve()).modelInfoApi).toBe("ollama");
  using a = hearUserBus(root, root.ownerId);
  using b = hearUserBus(root, ownerB);
  state.windows.set(new URL(SERVER_URL).host, 16_384);
  root.clock.advance(MS_PER_WEEK);
  await rowB.resolve();
  // The control: B, whose row reads the plain list, is told.
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [], b: [FACTS_CHANGED] });
});

test("a row saved onto another server hears nothing more of the list at the URL it left", async () => {
  const state = {
    kind: "vllm" as const,
    windows: new Map([
      [new URL(SERVER_URL).host, 32_768],
      [new URL(OTHER_SERVER_URL).host, 32_768],
    ]),
  };
  await using root = await createServerHarness({ providerFetch: ownServers(state) });
  const ownerB = (await root.actor()).id;
  const rowA = await ownServerRow(root, root.ownerId, SERVER_URL, false);
  const rowB = await ownServerRow(root, ownerB, SERVER_URL, false);
  await rowA.resolve();
  await rowB.resolve();

  await rowA.moveTo(OTHER_SERVER_URL);
  using a = hearUserBus(root, root.ownerId);
  using b = hearUserBus(root, ownerB);
  state.windows.set(new URL(SERVER_URL).host, 16_384);
  root.clock.advance(MS_PER_WEEK);
  await rowB.resolve();
  // The control: B, whose row still reads the list at the URL A left, is told.
  expect({ a: await a.heard(), b: await b.heard() }).toEqual({ a: [], b: [FACTS_CHANGED] });
});
