// A local model the engine's proxy list leaves out still hatches when the model's own `/v1/models` card states its
// window: the hatch reads the model's server the way a list read does, and behind a proxy it only does so while the
// proxy reports the model loaded. A card that states no window keeps the refusal; a listed model keeps hatching.
// A lane the engine is configured to serve but has not loaded is not in that card at all: it hatches on the window the
// engine's own lane list (`/models`) states for it, a listing read that starts no model, and a lane no source states a
// window for keeps the refusal.
import { BUDDY_TASK, CONNECTION_OP_CODES, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { FAILED_WARM_HOLD_MS } from "#inference/catalog/mirror.ts";

// A public address, so the endpoint admission lets the dial out; the scripted edge answers it.
const ROOT = `http://${PUBLIC_PEER_ADDRESS}:9999`;
const BASE_URL = `${ROOT}/v1`;
const PROXY_LISTED = "qwen3.8-27b";
// llama-swap ids carry a slash and a tag; each segment must survive into the upstream path.
const PINNED = "org/qwen3.8-flash-next:bf16";
const UPSTREAM = "/upstream/org/qwen3.8-flash-next%3Abf16";
const WINDOW = 262_144;

const TOOLS_DECLARED = { generation: { tools: { parallel: false } } } as const;

/** The proxy's own list: one configured lane, never necessarily the one a connection names. */
function proxyModels(ids: readonly string[]): unknown {
  return { object: "list", data: ids.map((id) => ({ id, object: "model", ["owned_by"]: "llama-swap" })) };
}
/** The card the model's own server answers with: the window it runs. `null` states none. */
function upstreamCard(window: number | null): unknown {
  return {
    object: "list",
    data: [
      {
        id: PINNED,
        object: "model",
        created: 1_796_230_977,
        ["owned_by"]: "vllm",
        root: "/models/quantized/Orca-Qwen3.8-Flash-Next-W4A16-Merlin",
        parent: null,
        ["max_model_len"]: window,
        permission: [{ id: "modelperm-8f4f8ddd55ea5a4b", object: "model_permission", created: 1_796_230_977, organization: "*", group: null }],
      },
    ],
  };
}
/** The engine's own lane list (`/models`): every lane it is configured to serve, with the window it states for that
 *  lane and the extra names (aliases) it routes to it. A lane it has never loaded states no window. */
function laneList(lanes: readonly { readonly id: string; readonly window: number | null; readonly aliases?: readonly string[] }[]): unknown {
  return {
    data: lanes.map((lane) => ({
      id: lane.id,
      object: "model",
      created: 1_796_234_490,
      ["owned_by"]: "llama-swap",
      description: "a configured lane",
      ...(lane.window === null ? {} : { ["context_length"]: lane.window, ["context_window"]: lane.window }),
      ...(lane.aliases === undefined ? {} : { meta: { llamaswap: { aliases: lane.aliases } } }),
    })),
  };
}
function running(state: string): unknown {
  return {
    running: [{ model: PINNED, state, cmd: "docker start -a llm-flashnext", proxy: "http://llm-flashnext:8902", ttl: 10_800, name: "", description: "" }],
  };
}

type Route = () => Response;
type Routes = Readonly<Record<string, Route>>;

/** The scripted edge: each path's answer, 404 for any other, and every path asked, in order. */
function edge(routes: Routes): { readonly fetch: typeof fetch; readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    fetch: (input): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      asked.push(url.pathname);
      return Promise.resolve(routes[url.pathname]?.() ?? new Response(null, { status: 404 }));
    },
  };
}

type Scripted = ReturnType<typeof edge>;

/** The composed root's seams: the scripted edge answers both the scoped egress and provider execution, and the
 *  resolver answers the one public literal the base URL names. */
function scriptedEdge(scripted: Scripted): Parameters<typeof createServerHarness>[0] {
  return {
    startJobs: false,
    providerFetch: scripted.fetch,
    networkExecution: { fetch: scripted.fetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  };
}

async function switchedOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

/** A row created while the proxy has not loaded the model: the create's list read caches the proxy's own list only. */
async function rowOnColdEngine(root: ServerTestHarness): Promise<UserConnectionId> {
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: BASE_URL,
    model: PINNED,
    allowBackground: true,
    declared: TOOLS_DECLARED,
  });
  return row.id;
}

async function hatched(root: ServerTestHarness, connectionId: UserConnectionId): Promise<{ readonly hatched: boolean; readonly buddyBinding: string | null }> {
  const caller = await root.internalCallerFor(root.ownerId);
  const ok = await caller.buddy
    .hatch({ grants: [], connectionId })
    .then(() => true)
    .catch(() => false);
  const binding = (await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK);
  return { hatched: ok, buddyBinding: binding?.binding?.connectionId ?? null };
}

/** The model finishes loading in the engine. The cold probe's failure is shared for the failed-warm hold, so the wait the
 *  user takes before a hatch is the clock one millisecond past it. */
function becomeReady(root: ServerTestHarness, routes: Record<string, Route>): void {
  routes["/running"] = (): Response => Response.json(running("ready"));
  root.clock.advance(FAILED_WARM_HOLD_MS + 1);
}

test("a model the proxy's own list leaves out hatches on the window its card states, once the proxy reports it loaded", async () => {
  const routes: Record<string, Route> = {
    "/v1/models": () => Response.json(proxyModels([PROXY_LISTED])),
    "/running": () => Response.json(running("starting")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(upstreamCard(WINDOW)),
  };
  const scripted = edge(routes);
  await using root = await createServerHarness(scriptedEdge(scripted));
  await switchedOn(root);
  const connectionId = await rowOnColdEngine(root);

  // The user loads the model in the engine, then hatches: the hatch must read the card the engine now states.
  becomeReady(root, routes);
  const afterCreate = scripted.asked.length;
  const { hatched: ok, buddyBinding } = await hatched(root, connectionId);

  expect(ok).toBe(true);
  expect(buddyBinding).toBe(connectionId);
  // Positive control beside the hatch: the hatch dialled the proxy's load state and the model's own card.
  expect(scripted.asked.slice(afterCreate)).toContain("/running");
  expect(scripted.asked.slice(afterCreate)).toContain(`${UPSTREAM}/v1/models`);
});

test("the same row on a card that states no window keeps the refusal, naming the guess", async () => {
  const routes: Record<string, Route> = {
    "/v1/models": () => Response.json(proxyModels([PROXY_LISTED])),
    "/running": () => Response.json(running("starting")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(upstreamCard(null)),
  };
  const scripted = edge(routes);
  await using root = await createServerHarness(scriptedEdge(scripted));
  await switchedOn(root);
  const connectionId = await rowOnColdEngine(root);

  becomeReady(root, routes);
  const afterCreate = scripted.asked.length;
  const caller = await root.internalCallerFor(root.ownerId);

  await expect(caller.buddy.hatch({ grants: [], connectionId })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.windowGuessed },
  });
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
  // Positive control beside the refusal: the card was read and stated no window, so the refusal is about its content.
  expect(scripted.asked.slice(afterCreate)).toContain(`${UPSTREAM}/v1/models`);
});

test("a model the proxy's own list carries still hatches on the window its card states", async () => {
  const routes: Record<string, Route> = {
    "/v1/models": () => Response.json(proxyModels([PROXY_LISTED, PINNED])),
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(upstreamCard(WINDOW)),
  };
  const scripted = edge(routes);
  await using root = await createServerHarness(scriptedEdge(scripted));
  await switchedOn(root);
  const connectionId = await rowOnColdEngine(root);

  const { hatched: ok, buddyBinding } = await hatched(root, connectionId);

  expect(ok).toBe(true);
  expect(buddyBinding).toBe(connectionId);
});

test("a configured lane the OpenAI card leaves out hatches on the window the engine's own lane list states", async () => {
  const routes: Record<string, Route> = {
    "/v1/models": () => Response.json(proxyModels([PROXY_LISTED])),
    "/running": () => Response.json(running("starting")),
    "/models": () => Response.json(laneList([{ id: PINNED, window: WINDOW }])),
  };
  const scripted = edge(routes);
  await using root = await createServerHarness(scriptedEdge(scripted));
  await switchedOn(root);
  const connectionId = await rowOnColdEngine(root);

  const { hatched: ok, buddyBinding } = await hatched(root, connectionId);

  expect(ok).toBe(true);
  expect(buddyBinding).toBe(connectionId);
  // The role runs at the lane's stated window, not merely at some stated one.
  const explanation = await root.services.connection.explain({
    principal: await root.principalFor(root.ownerId),
    connectionId,
    task: BUDDY_TASK,
    signal: new AbortController().signal,
  });
  expect(explanation.capability).toMatchObject({ kind: "generation", generation: { context: { window: WINDOW } } });
  // Positive control beside the hatch: the window came from the engine's lane list, and the lane was never started.
  expect(scripted.asked).toContain("/models");
  expect(nonEmpty(scripted.asked).some((path) => path.startsWith("/upstream/"))).toBe(false);
});

test("a lane the engine routes under an alias hatches on the window it states for that lane", async () => {
  const routes: Record<string, Route> = {
    "/v1/models": () => Response.json(proxyModels([PROXY_LISTED])),
    "/running": () => Response.json(running("starting")),
    "/models": () => Response.json(laneList([{ id: "qwen3.8-flash-next", window: WINDOW, aliases: [PINNED] }])),
  };
  const scripted = edge(routes);
  await using root = await createServerHarness(scriptedEdge(scripted));
  await switchedOn(root);
  const connectionId = await rowOnColdEngine(root);

  const { hatched: ok, buddyBinding } = await hatched(root, connectionId);

  expect(ok).toBe(true);
  expect(buddyBinding).toBe(connectionId);
  // Positive control beside the hatch: the lane was named only through the alias the list carries.
  expect(scripted.asked).toContain("/models");
});

test("a configured lane no lane list states a window for keeps the refusal, naming the guess", async () => {
  const routes: Record<string, Route> = {
    "/v1/models": () => Response.json(proxyModels([PROXY_LISTED])),
    "/running": () => Response.json(running("starting")),
    "/models": () => Response.json(laneList([{ id: PINNED, window: null }])),
  };
  const scripted = edge(routes);
  await using root = await createServerHarness(scriptedEdge(scripted));
  await switchedOn(root);
  const connectionId = await rowOnColdEngine(root);
  const caller = await root.internalCallerFor(root.ownerId);

  await expect(caller.buddy.hatch({ grants: [], connectionId })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.windowGuessed },
  });
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
  // Positive control beside the refusal: the lane list was read and stated no window, so the refusal is about its content.
  expect(scripted.asked).toContain("/models");
  expect(nonEmpty(scripted.asked).some((path) => path.startsWith("/upstream/"))).toBe(false);
});
