// A detecting Custom connection names its server only by a field that server alone sends. A model proxy is named as
// itself, never as the server it imitates, and the server behind it is a per-model fact read only from a model the
// proxy reports loaded. Bodies are the ones llama-swap v269 and the vLLM upstream behind it answered on a live box,
// and Ollama's from its `server/routes.go`.
// @subject packages/inference/src/catalog/detect.ts
// @subject packages/inference/src/resolve/behave-as.ts
import { BUILTIN_PROVIDERS, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const ROOT = "http://8.8.8.8:9999";
const BASE_URL = `${ROOT}/v1`;
const DETECT_SNAPSHOT_KEY = `catalog:endpoint:${BASE_URL}#detect`;
// llama-swap ids often carry a slash and a tag; each must survive into the upstream path and its cache key.
const MODEL = "org/qwen3.8-27b:int8";
const UPSTREAM = "/upstream/org/qwen3.8-27b%3Aint8";

const LLAMA_SWAP_MODELS = { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap" }] };
const LLAMA_SWAP_VERSION = { ["build_date"]: "2026-11-01T00:58:35Z", commit: "9fbc47c", version: "v269" };
function running(state: string): unknown {
  return { running: [{ model: MODEL, state, cmd: "docker start -a llm-27b", proxy: "http://llm-27b:8901", ttl: 10_800, name: "", description: "" }] };
}
const VLLM_MODELS = {
  object: "list",
  data: [
    {
      id: MODEL,
      object: "model",
      created: 1_796_058_391,
      ["owned_by"]: "vllm",
      root: "/models/quantized/Qwen3.8-27B-Orca-Uncensored-INT8",
      parent: null,
      ["max_model_len"]: 262_144,
      permission: [{ id: "modelperm-87e3b34dfa6e6be4", object: "model_permission", created: 1_796_058_391, organization: "*", group: null }],
    },
  ],
};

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

const LLAMA_SWAP_ROOT: Routes = {
  "/v1/models": () => Response.json(LLAMA_SWAP_MODELS),
  "/api/version": () => Response.json(LLAMA_SWAP_VERSION),
};

interface Resolution {
  readonly asked: readonly string[];
  readonly features: Readonly<Record<string, unknown>> | undefined;
  readonly snapshot: unknown;
  /** The resolved context window, and whether it is only the kind's floor estimate because no source stated one. */
  readonly window: { readonly size: number; readonly estimated: boolean } | undefined;
}

/** Resolve one detecting Custom row for chat against `routes`, and read what it asked, its folded features and window
 *  (or none when the resolve refused) and the detect answer it stored for the URL. The row declares its kind only, so
 *  any window comes from the server. */
async function resolveAt(routes: Routes): Promise<Resolution> {
  const scripted = edge(routes);
  await using root = await createServerHarness({ providerFetch: scripted.fetch });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: BASE_URL,
    model: MODEL,
    declared: { kind: "generation" },
  });
  const outcome = await root.services.connection
    .resolve({ signal: new AbortController().signal, principal, task: "chat", connectionId: row.id })
    .catch(() => undefined);
  const stored = (await root.services.settings.getGlobalSetting(DETECT_SNAPSHOT_KEY))?.value;
  const capability = outcome?.resolved.capability;
  return {
    asked: scripted.asked,
    features: outcome?.resolved.features,
    // The mirror stores its snapshot as JSON text.
    snapshot: typeof stored === "string" ? JSON.parse(stored) : null,
    window:
      capability?.kind === "generation"
        ? { size: capability.generation.context.window, estimated: capability.generation.context.windowEstimated === true }
        : undefined,
  };
}

test("a llama-swap root is named as the proxy, and a model it has not loaded is never asked for, so it resolves on its own row", async () => {
  const { asked, features, snapshot } = await resolveAt({ ...LLAMA_SWAP_ROOT, "/running": () => Response.json(running("starting")) });

  expect(snapshot).toMatchObject({ value: { server: null, proxy: "llama-swap" } });
  // Resolved (a refusal leaves no features) on the Custom row's own reader, not Ollama's.
  expect(features).toBeDefined();
  expect(features?.["modelInfoApi"]).toBeUndefined();
  // Positive control beside the absence: the proxy was asked which models are loaded.
  expect(asked).toContain("/running");
  expect(asked.filter((path) => path.startsWith("/upstream/"))).toStrictEqual([]);
});

test("behind llama-swap a loaded model's own server is read at its upstream, and the connection takes that server's facts", async () => {
  const vllm = BUILTIN_PROVIDERS.find((row) => row.id === VLLM_PROVIDER_ID);
  const { asked, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });

  expect(asked).toContain(`${UPSTREAM}/v1/models`);
  expect(vllm?.features?.strictJson).toBeDefined();
  expect(features?.["strictJson"]).toBe(vllm?.features?.strictJson);
});

test("behind llama-swap a loaded vLLM model states the window its own server runs, which the proxy's list leaves out", async () => {
  const { asked, window } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });

  expect(window).toStrictEqual({ size: VLLM_MODELS.data[0]?.["max_model_len"], estimated: false });
  // Read twice from the model's own server: once to name it, once for its list.
  expect(asked.filter((path) => path === `${UPSTREAM}/v1/models`)).toHaveLength(2);
});

test("behind llama-swap a model that stops after it was named is never asked for its list, and its window stays unstated", async () => {
  const states = ["ready", "stopping"];
  const { asked, window, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running(states.shift() ?? "stopped")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });

  expect(features).toBeDefined();
  expect(window?.estimated).toBe(true);
  // Positive control beside the absence: the model was named at its upstream, then the proxy was asked again.
  expect(asked.filter((path) => path === "/running")).toHaveLength(2);
  expect(asked.filter((path) => path === `${UPSTREAM}/v1/models`)).toHaveLength(1);
});

test("behind llama-swap a loaded model whose server names none of the known ones resolves on the Custom row's own reader", async () => {
  const { asked, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "organization_owner" }] }),
  });

  expect(asked).toContain(`${UPSTREAM}/v1/models`);
  expect(features).toBeDefined();
  expect(features?.["modelInfoApi"]).toBeUndefined();
});

test("Ollama is named by its root's own line, and a bare version body alone names no server", async () => {
  const ollama = await resolveAt({
    "/": () => new Response("Ollama is running", { headers: { "content-type": "text/plain; charset=utf-8" } }),
    "/api/version": () => Response.json({ version: "0.5.1" }),
  });
  expect(ollama.snapshot).toMatchObject({ value: { server: "ollama" } });

  // A gateway that relabels its model list and answers a `{version}` of its own, as llama-swap's did.
  const gateway = await resolveAt({
    "/v1/models": () => Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "openai" }] }),
    "/api/version": () => Response.json(LLAMA_SWAP_VERSION),
  });
  expect(gateway.snapshot).toMatchObject({ value: { server: null } });
  expect(gateway.snapshot).not.toMatchObject({ value: { proxy: expect.anything() } });
});
