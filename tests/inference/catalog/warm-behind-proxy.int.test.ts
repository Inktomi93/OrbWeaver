// @subject packages/inference/src/roles/catalog-warms.ts
// A resolve warms the model's list on its own server. Behind llama-swap that server is the proxy's pass-through, so the
// warm asks the proxy first and reads only what it already holds while the model is stopped. A lane the proxy's card
// leaves without a window takes the one the engine's own lane list states; a lane list that does not answer says so on a
// warn line and leaves the window unstated; a model server that does not answer fails its detect read and still resolves.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { GENERATION_FLOOR, providerDefSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_ENDPOINT } from "../roles/runtime.fixtures.ts";

const SERVER_ROOT = new URL(RUNTIME_ENDPOINT).origin;
// llama-swap ids carry a slash and a tag; each segment must survive into the upstream path.
const MODEL = "org/qwen3.8-flash-next:bf16";
const UPSTREAM = "/upstream/org/qwen3.8-flash-next%3Abf16";
const LANE_WINDOW = 65_536;
const LOG_SCAN_LIMIT = 200;

type Route = () => Response;

const PROXY_LIST = { object: "list", data: [{ id: "other-lane", object: "model", ["owned_by"]: "llama-swap" }] };
/** The model's own card with no window stated. */
const CARD_WITHOUT_WINDOW = {
  object: "list",
  data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: "/models/quantized/flash", parent: null, ["max_model_len"]: null, permission: [] }],
};
const RUNNING_READY = { running: [{ model: MODEL, state: "ready", cmd: "docker start -a llm", proxy: "http://llm:8902", ttl: 10_800 }] };

function laneList(window: number): unknown {
  return { data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap", ["context_length"]: window, ["context_window"]: window }] };
}

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`resolved as ${capability.kind}`);
  }
  return capability.generation;
}

/** A resolve of one vLLM connection on a ready proxy, `routes` answering over the proxy's defaults, anything else 404:
 *  the capability it read, the paths asked, and the warn lines. */
async function resolveBehindProxy(
  routes: Readonly<Record<string, Route>>,
): Promise<{ readonly capability: Capability; readonly asked: readonly string[]; readonly log: string }> {
  const asked: string[] = [];
  const answers: Readonly<Record<string, Route>> = {
    "/v1/models": () => Response.json(PROXY_LIST),
    "/running": () => Response.json(RUNNING_READY),
    [`${UPSTREAM}/v1/models`]: () => Response.json(CARD_WITHOUT_WINDOW),
    ...routes,
  };
  await using root = await createRuntimeRoot({
    logLevel: "warn",
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      asked.push(path);
      return Promise.resolve(answers[path]?.() ?? new Response("404 page not found\n", { status: 404 }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: `${SERVER_ROOT}/v1`,
    model: MODEL,
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  return { capability: resolved.capability, asked, log: root.observability.logLines(LOG_SCAN_LIMIT).join("\n") };
}

test("a model whose card states no window takes the window the engine's lane list states for it", async () => {
  const { capability, asked } = await resolveBehindProxy({ "/models": () => Response.json(laneList(LANE_WINDOW)) });

  expect(generation(capability).context.window).toBe(LANE_WINDOW);
  expect(asked).toContain("/models");
});

test("a lane list that does not answer is named on a warn line and leaves the window unstated", async () => {
  const { capability, log } = await resolveBehindProxy({
    "/models": () => {
      throw new TypeError("fetch failed");
    },
  });

  // The control above states 65536 from the same card, so the floor here is the lane list's silence.
  expect(generation(capability).context.window).toBe(GENERATION_FLOOR.context.window);
  expect(log).toContain("the engine's lane list did not answer: fetch failed");
});

test("a model server that does not answer its detect read is warned about and the connection still resolves", async () => {
  const { capability, log } = await resolveBehindProxy({
    "/": () => {
      throw new TypeError("fetch failed");
    },
    [`${UPSTREAM}/api/extra/version`]: () => {
      throw new TypeError("fetch failed");
    },
  });

  expect(capability.kind).toBe("generation");
  expect(log).toContain("catalog cold-warm failed");
});

test("an admin row that names no server is refused at resolve with no dial at all", async () => {
  const asked: string[] = [];
  await using root = await createRuntimeRoot({
    logLevel: "warn",
    providerFetch: (input) => {
      asked.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
      return Promise.resolve(new Response("404 page not found\n", { status: 404 }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = providerDefSchema.parse({
    id: "acme-nowhere",
    label: "Acme Nowhere",
    auth: "none",
    catalog: "url",
    metered: false,
    routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }],
  });
  await root.services.connection.createAdminProvider({ principal, provider: row });
  const created = await root.services.connection.create({ principal, providerId: row.id, credentialId: null, baseUrl: null, model: "any-model" });
  // An HTTP route dials its server URL, so a route with none can carry no request.
  await expect(
    root.services.connection.resolve({
      reach: "full",
      signal: new AbortController().signal,
      principal,
      task: "chat",
      connectionId: created.id,
    }),
  ).rejects.toMatchObject({ kind: "invalid", retryable: false });
  expect(asked).toStrictEqual([]);
  // No list was tried, so none failed: the warm has nothing to warn about.
  expect(root.observability.logLines(LOG_SCAN_LIMIT)).toStrictEqual([]);
});
