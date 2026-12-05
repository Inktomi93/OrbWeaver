// @subject packages/inference/src/capability/sources/sibling-route/openrouter.ts
// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/capability/explain.ts
// The sibling-route tier through the real door: one process reads the router's catalog and persists it, and a restarted
// process resolves a direct route that never dials the router. A window only the router states resolves there from the
// stored snapshot; the router's own route keeps its advertised value and never reads a relative's row; a curated cite
// outranks the router; an own-server row takes nothing from it; and an embedding connection's capability, the input its generation id hashes, is the same with
// the snapshot warm, cold or edited.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { GENERATION_FLOOR, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshDb } from "@orb/testkit/node/composed";
import { createServerHarness, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../../../roles/runtime.fixtures.ts";

const ROUTER_HOST = "openrouter.ai";
const DIRECT_MODEL = "deepseek-v9-pro";
const TEXT_MODEL = "deepseek-v9-lite";
const CURATED_MODEL = "deepseek-v4-pro";
/** The window `packages/inference/src/capability/sources/curated/deepseek.ts` cites for the direct API's own ids. */
const CURATED_WINDOW = 1_048_576;
const EMBED_MODEL = "text-embedding-3-small";
const ROUTER_WINDOW = 640_000;
const ROUTER_CAP = 100_000;

/** A router catalog row in the vendor's own wire shape. */
function routerRow(id: string, contextLength: number | null, inputModalities: readonly string[] = ["text"]): Record<string, unknown> {
  return {
    id,
    name: id,
    ["context_length"]: contextLength,
    architecture: { ["input_modalities"]: inputModalities, ["output_modalities"]: ["text"] },
    ["top_provider"]: { ["max_completion_tokens"]: ROUTER_CAP },
    ["supported_parameters"]: ["tools"],
  };
}

const ROUTER_ROWS = [
  routerRow(`deepseek/${DIRECT_MODEL}`, ROUTER_WINDOW, ["text", "image"]),
  routerRow(`deepseek/${TEXT_MODEL}`, ROUTER_WINDOW),
  routerRow(`deepseek/${CURATED_MODEL}`, 163_840),
  routerRow(`openai/${EMBED_MODEL}`, 2048),
];

/** The edge two processes share: the router answers `routerRows` on its chat list, a direct vendor lists its ids with no
 *  window, and every host asked is kept so a case can say the router was never dialed. */
function edge(routerRows: readonly Record<string, unknown>[]): { readonly fetch: typeof fetch; readonly hosts: string[] } {
  const hosts: string[] = [];
  return {
    hosts,
    fetch: (input, init): Promise<Response> => {
      const url = new URL(new Request(input, init).url);
      hosts.push(url.hostname);
      if (url.hostname === ROUTER_HOST) {
        return Promise.resolve(Response.json({ data: url.searchParams.has("output_modalities") ? [] : routerRows }));
      }
      return Promise.resolve(
        Response.json({ object: "list", data: [DIRECT_MODEL, TEXT_MODEL, CURATED_MODEL, EMBED_MODEL].map((id) => ({ id, object: "model" })) }),
      );
    },
  };
}

type Lineage = Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;

type ConnectionId = Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];

/** A first process that reads the router's catalog through a router connection, which persists the snapshot, and saves
 *  a direct DeepSeek connection per model in `direct`, for a restarted process to resolve. */
async function warmRouter(
  held: Awaited<ReturnType<typeof freshDb>>,
  routerRows: readonly Record<string, unknown>[],
  direct: readonly string[] = [],
): Promise<Lineage & { readonly connections: ReadonlyMap<string, ConnectionId> }> {
  await using first = await createServerHarness({ db: held.db, providerFetch: edge(routerRows).fetch });
  const principal = await first.principalFor(first.ownerId);
  const credential = await first.services.credentials.add({ principal, provider: "openrouter", key: RUNTIME_KEY });
  const row = await first.services.connection.create({
    principal,
    providerId: "openrouter",
    credentialId: credential.id,
    baseUrl: null,
    model: `deepseek/${DIRECT_MODEL}`,
  });
  await first.services.connection.capabilities({ principal, connectionId: row.id, signal: new AbortController().signal });
  const deepseek = await first.services.credentials.add({ principal, provider: "deepseek", key: RUNTIME_KEY });
  const connections = new Map<string, ConnectionId>();
  for (const model of direct) {
    const saved = await first.services.connection.create({ principal, providerId: "deepseek", credentialId: deepseek.id, baseUrl: null, model });
    connections.set(model, saved.id);
  }
  return { ownerId: first.ownerId, clock: first.clock, ids: first.ids, connections };
}

/** The generation a saved connection resolves to on a restarted `root`, reading only held facts or warming in full. */
async function resolvedGeneration(root: ServerTestHarness, connectionId: ConnectionId | undefined, reach: "held" | "full"): Promise<GenerationCapability> {
  if (connectionId === undefined) {
    throw new Error("the first process saved no such connection");
  }
  const principal = await root.principalFor(root.ownerId);
  const { resolved } = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId,
    cachedFacts: reach === "held",
  });
  return generationOf(resolved.capability);
}

/** The capability a direct connection resolves to on `root`. */
async function directCapability(root: ServerTestHarness, providerId: "deepseek" | "openai", model: string): Promise<Capability> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model });
  return (await root.services.connection.capabilities({ principal, connectionId: row.id, signal: new AbortController().signal })).capability;
}

function generationOf(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`expected a generation capability, got ${capability.kind}`);
  }
  return capability.generation;
}

// A held read loads only what is stored and a full read warms the route's own list, so each reach loads the router's
// snapshot on its own path, and each is a restarted process's first read.
test.each(["full", "held"] as const)(
  "after a restart with a cold mirror, a %s read resolves a window only the router states on a direct route, and a curated cite outranks it",
  async (reach) => {
    using held = await freshDb();
    const { connections, ...lineage } = await warmRouter(held, ROUTER_ROWS, [DIRECT_MODEL, TEXT_MODEL, CURATED_MODEL]);
    const restarted = edge(ROUTER_ROWS);
    await using second = await createServerHarness({ db: held.db, providerFetch: restarted.fetch, ...lineage });

    const direct = await resolvedGeneration(second, connections.get(DIRECT_MODEL), reach);
    expect(direct.context.window).toBe(ROUTER_WINDOW);
    expect(direct.context.windowEstimated).toBeUndefined();
    expect(direct.input).toEqual(["text", "image"]);
    // The router's upstream cap is never this route's: the reply cap stays the floor's marked guess.
    expect(direct.output.maxTokens).toEqual(GENERATION_FLOOR.output.maxTokens);
    expect(direct.output.maxTokensEstimated).toBe(true);
    // A text-only statement is the router's own, so the hosted posture does not mark it a guess.
    const textOnly = await resolvedGeneration(second, connections.get(TEXT_MODEL), reach);
    expect(textOnly.input).toEqual(["text"]);
    expect(textOnly.modalitiesEstimated).toBeUndefined();
    // The vendor's own cite outranks the router's different figure.
    expect((await resolvedGeneration(second, connections.get(CURATED_MODEL), reach)).context.window).toBe(CURATED_WINDOW);
    // The restarted process read the stored snapshot and never dialed the router.
    expect(restarted.hosts).not.toContain(ROUTER_HOST);

    // The control: a process with no stored snapshot has nothing to copy, so the window is the floor's guess.
    using cold = await freshDb();
    await using fresh = await createServerHarness({ db: cold.db, providerFetch: edge([]).fetch });
    expect(generationOf(await directCapability(fresh, "deepseek", DIRECT_MODEL)).context).toEqual({
      window: GENERATION_FLOOR.context.window,
      windowEstimated: true,
    });
  },
);

test("a direct route's explanation never crowns the kind floor over the router's stored window", async () => {
  using held = await freshDb();
  const { connections, ...lineage } = await warmRouter(held, ROUTER_ROWS, [DIRECT_MODEL]);
  await using second = await createServerHarness({ db: held.db, providerFetch: edge(ROUTER_ROWS).fetch, ...lineage });
  const connectionId = connections.get(DIRECT_MODEL);
  if (connectionId === undefined) {
    throw new Error("the first process saved no such connection");
  }
  const principal = await second.principalFor(second.ownerId);
  const explanation = await second.services.connection.explain({ principal, connectionId, task: "chat", signal: new AbortController().signal });
  const window = present(explanation.facts.find((fact) => fact.fact === "window"));
  expect(window.value).toMatchObject({ window: ROUTER_WINDOW, estimated: false });
  expect(window.attempts.map(({ source, value, won }) => ({ source, value, won }))).toEqual([
    { source: "kind-floor", value: GENERATION_FLOOR.context.window, won: false },
    { source: "sibling-route", value: ROUTER_WINDOW, won: true },
  ]);
});

test("the router's own route keeps its advertised window and never reads a relative's row for an unlisted id", async () => {
  await using root = await createServerHarness({ providerFetch: edge(ROUTER_ROWS).fetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: RUNTIME_KEY });
  const signal = new AbortController().signal;
  const listed = await root.services.connection.create({
    principal,
    providerId: "openrouter",
    credentialId: credential.id,
    baseUrl: null,
    model: `deepseek/${DIRECT_MODEL}`,
  });
  const explanation = await root.services.connection.explain({ principal, connectionId: listed.id, task: "chat", signal });
  const window = explanation.facts.find((fact) => fact.fact === "window");
  expect(window?.attempts.at(-1)).toMatchObject({ source: "advertised", value: ROUTER_WINDOW, won: true });

  // A dated id the list does not carry shares its key with the listed row, and the router still states nothing for it.
  const dated = await root.services.connection.create({
    principal,
    providerId: "openrouter",
    credentialId: credential.id,
    baseUrl: null,
    model: `deepseek/${DIRECT_MODEL}-20261201`,
    declared: { kind: "generation" },
  });
  const { capability } = await root.services.connection.capabilities({ principal, connectionId: dated.id, signal });
  expect(generationOf(capability).context).toEqual({ window: GENERATION_FLOOR.context.window, windowEstimated: true });
});

test("an embedding connection's capability is the same with the router's snapshot warm, cold and mark-edited", async () => {
  const capabilityWith = async (routerRows: readonly Record<string, unknown>[] | null): Promise<Capability> => {
    using held = await freshDb();
    const lineage = routerRows === null ? {} : await warmRouter(held, routerRows);
    await using root = await createServerHarness({ db: held.db, providerFetch: edge(routerRows ?? []).fetch, ...lineage });
    return await directCapability(root, "openai", EMBED_MODEL);
  };
  const cold = await capabilityWith(null);
  expect(cold.kind).toBe("embedding");
  expect(await capabilityWith(ROUTER_ROWS)).toStrictEqual(cold);
  // The edit a mark follows: the router stops stating the window.
  expect(await capabilityWith(ROUTER_ROWS.map((row) => (row["id"] === `openai/${EMBED_MODEL}` ? { ...row, ["context_length"]: null } : row)))).toStrictEqual(
    cold,
  );
  // The control: the same warm snapshot does reach a generation connection on the same restart.
  using held = await freshDb();
  const lineage = await warmRouter(held, ROUTER_ROWS);
  await using root = await createServerHarness({ db: held.db, providerFetch: edge(ROUTER_ROWS).fetch, ...lineage });
  expect(generationOf(await directCapability(root, "deepseek", DIRECT_MODEL)).context.window).toBe(ROUTER_WINDOW);
});

test("an own-server row keeps its guessed window and input while the router's snapshot states the same model", async () => {
  using held = await freshDb();
  const lineage = await warmRouter(held, ROUTER_ROWS);
  await using root = await createServerHarness({ db: held.db, providerFetch: edge(ROUTER_ROWS).fetch, ...lineage });
  // The control: the same warm snapshot reaches a hosted direct route on this restart.
  expect(generationOf(await directCapability(root, "deepseek", DIRECT_MODEL)).context.window).toBe(ROUTER_WINDOW);
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: VLLM_PROVIDER_ID, key: RUNTIME_KEY });
  const own = await root.services.connection.create({
    principal,
    providerId: VLLM_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: RUNTIME_ENDPOINT,
    model: DIRECT_MODEL,
    declared: { kind: "generation", features: { detectServer: false } },
  });
  const { capability } = await root.services.connection.capabilities({ principal, connectionId: own.id, signal: new AbortController().signal });
  const generation = generationOf(capability);
  expect(generation.context).toEqual({ window: GENERATION_FLOOR.context.window, windowEstimated: true });
  // The router states text and image for the model; a row nobody described keeps the permissive posture instead.
  expect(generation.input).not.toEqual(["text", "image"]);
});
