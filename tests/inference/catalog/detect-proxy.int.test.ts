// A detecting Custom connection names its server only by a field that server alone sends. A model proxy is named as
// itself, never as the server it imitates, and the server behind it is a per-model fact read only from a model the
// proxy reports loaded. Bodies are the ones llama-swap v269 and the vLLM upstream behind it answered on a live box,
// and Ollama's from its `server/routes.go`.
// @subject packages/inference/src/catalog/detect.ts
// @subject packages/inference/src/resolve/behave-as.ts
import type { Capability, ProviderRoute } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, contextLimitSource, primaryRoute, requireGenerationRead, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import type { ChatHistoryMessage, Resolved } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import { MS_PER_MINUTE, MS_PER_WEEK } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshDb, plantForeignCatalogSnapshot } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { endpointDetectKey } from "#inference/contract/catalog-keys.ts";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const ROOT = "http://8.8.8.8:9999";
const BASE_URL = `${ROOT}/v1`;
// llama-swap ids often carry a slash and a tag; each must survive into the upstream path and its cache key.
const MODEL = "org/qwen3.8-27b:int8";
const UPSTREAM = "/upstream/org/qwen3.8-27b%3Aint8";
/** A window only the upstream list of a server nothing names states. */
const UNKNOWN_SERVER_WINDOW = 12_288;
/** Published after an act so a listener knows where the act's own events end; the bus is live-only. */
const HEARD_END: UserBusEvent = { type: "charactersChanged" };

const LLAMA_SWAP_MODELS = { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap" }] };
const LLAMA_SWAP_VERSION = { ["build_date"]: "2026-11-01T00:58:35Z", commit: "9fbc47c", version: "v269" };
function runningEntry(model: string, state: string): unknown {
  return { model, state, cmd: "docker start -a llm-27b", proxy: "http://llm-27b:8901", ttl: 10_800, name: "", description: "" };
}
function running(state: string): unknown {
  return { running: [runningEntry(MODEL, state)] };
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

/** What llama.cpp states about itself at `/props`: a build past the structured-output floor, the window its loaded
 *  model runs, and a template that renders a tool call. */
const LLAMA_CPP_PROPS = {
  ["build_info"]: "b6543-5f2c8e1",
  ["default_generation_settings"]: { ["n_ctx"]: 16_384, params: { ["temperature"]: 0.7 } },
  ["chat_template_caps"]: { ["supports_tools"]: true, ["supports_tool_calls"]: true, ["supports_parallel_tool_calls"]: true },
};
/** llama.cpp's own list carries no proxy stamp, so the server behind llama-swap is read as itself. */
const LLAMA_CPP_MODELS = { object: "list", data: [{ id: MODEL, object: "model" }] };

/** KoboldCpp's identity route, with the window its `/props` states and the reply cap its config route names. */
const KOBOLDCPP_VERSION = { result: "KoboldCpp", version: "1.96.2", llm: true, jinja: true };
const KOBOLDCPP_PROPS = { ["n_ctx"]: 8192, ["chat_template"]: "{% for message in messages %}" };
const KOBOLDCPP_MAX_LENGTH = { value: 512 };

/** Ollama's root text is its identity; its `/api/show` pins the Modelfile's `num_ctx`, which is the window it runs. */
const OLLAMA_ROOT_TEXT = "Ollama is running";
const OLLAMA_SHOW = {
  parameters: "num_ctx 32768",
  ["model_info"]: { ["qwen3.context_length"]: 262_144, ["qwen3.embedding_length"]: 4096 },
  capabilities: ["completion", "tools"],
};
const OLLAMA_RENDER = { ["_debug_info"]: { ["rendered_template"]: "{% for message in messages %}<|im_start|>" } };

/** LM Studio's v0 REST list, as lmstudio.ai documents it: every row names its own object, load state and runtime
 *  format, the window the model supports, and — while loaded — the window this instance runs, which is routinely
 *  below the maximum. Its `vlm` type is the image input an OpenAI-shaped list never states. */
const LM_STUDIO_MODELS = {
  object: "list",
  data: [
    {
      id: MODEL,
      object: "model",
      type: "vlm",
      publisher: "lmstudio-community",
      arch: "qwen2_vl",
      ["compatibility_type"]: "gguf",
      quantization: "Q4_K_M",
      state: "loaded",
      ["max_context_length"]: 262_144,
      ["loaded_context_length"]: 32_768,
    },
  ],
};

type Route = () => Response;
type Routes = Readonly<Record<string, Route>>;

/** A shipped row's api-level block: the request-body quirks its FIRST route declares (server-level ones stay on
 *  the row, and are read there). */
function apiBlockOf(id: string): ProviderRoute["features"] {
  const row = BUILTIN_PROVIDERS.find((candidate) => candidate.id === id);
  if (row === undefined) {
    throw new Error(`the shipped rows carry ${id}`);
  }
  return primaryRoute(row).features;
}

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
  /** The resolved capability, so a case reads the facts the server stated (its window, tools, structured output). */
  readonly capability: Capability | undefined;
  readonly snapshot: unknown;
  /** The resolved context window, and whether it is only the kind's floor estimate because no source stated one. */
  readonly window: { readonly size: number; readonly estimated: boolean } | undefined;
}

interface ResolveOptions {
  readonly model?: string;
  /** The registered row the connection is authored under; a local server's own row detects too. */
  readonly providerId?: "custom-openai" | "llama-cpp" | "koboldcpp" | "lm-studio" | "ollama" | typeof VLLM_PROVIDER_ID;
}

/** Resolve one detecting endpoint row for chat against `routes`, and read what it asked, its folded features and window
 *  (or none when the resolve refused) and the detect answer it stored for the URL. The row declares its kind only, so
 *  any window comes from the server. */
async function resolveAt(routes: Routes, { model = MODEL, providerId = "custom-openai" }: ResolveOptions = {}): Promise<Resolution> {
  const scripted = edge(routes);
  await using root = await createServerHarness({ providerFetch: scripted.fetch });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId,
    credentialId: null,
    baseUrl: BASE_URL,
    model,
    declared: { kind: "generation" },
  });
  const outcome = await root.services.connection
    .resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id })
    .catch(() => undefined);
  const stored = (await root.services.settings.getGlobalSetting(endpointDetectKey(BASE_URL)))?.value;
  return {
    asked: scripted.asked,
    features: outcome?.resolved.features,
    capability: outcome?.resolved.capability,
    // The mirror stores its snapshot as JSON text.
    snapshot: typeof stored === "string" ? JSON.parse(stored) : null,
    window: outcome === undefined ? undefined : windowOf(outcome.resolved),
  };
}

/** A resolved generation route's window and whether it stands on a guess; another kind has none. */
function windowOf(resolved: Resolved): { readonly size: number; readonly estimated: boolean } | undefined {
  if (resolved.capability.kind !== "generation") {
    return;
  }
  const read = requireGenerationRead(resolved);
  return { size: read.generation.context.window, estimated: contextLimitSource(read) === "guessed" };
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
  const vllm = apiBlockOf(VLLM_PROVIDER_ID);
  const { asked, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });

  expect(asked).toContain(`${UPSTREAM}/v1/models`);
  expect(vllm?.strictJson).toBeDefined();
  expect(features?.["strictJson"]).toBe(vllm?.strictJson);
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

test("a vllm row behind llama-swap names the proxy and takes the server's window and structured facts", async () => {
  const vllm = apiBlockOf(VLLM_PROVIDER_ID);
  const { asked, window, features } = await resolveAt(
    {
      ...LLAMA_SWAP_ROOT,
      "/running": () => Response.json(running("ready")),
      [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
    },
    { providerId: VLLM_PROVIDER_ID },
  );

  expect(asked).toContain("/running");
  expect(window).toStrictEqual({ size: VLLM_MODELS.data[0]?.["max_model_len"], estimated: false });
  // The server's own abilities, not the row's guess: the structured decoding and strict tools it really serves.
  expect(features?.["strictJson"]).toBe(vllm?.strictJson);
  expect(features?.["structuredMode"]).toBe(vllm?.structuredMode);
  expect(features?.["prefill"]).toBe(vllm?.prefill);
});

test("a llama-cpp row behind llama-swap names the proxy and takes the window and features its own server states", async () => {
  const llamaCpp = BUILTIN_PROVIDERS.find((row) => row.id === "llama-cpp");
  const api = apiBlockOf("llama-cpp");
  const { asked, capability, features, window } = await resolveAt(
    {
      ...LLAMA_SWAP_ROOT,
      "/running": () => Response.json(running("ready")),
      [`${UPSTREAM}/props`]: () => Response.json(LLAMA_CPP_PROPS),
      [`${UPSTREAM}/v1/models`]: () => Response.json(LLAMA_CPP_MODELS),
    },
    { providerId: "llama-cpp" },
  );

  expect(asked).toContain("/running");
  expect(asked).toContain(`${UPSTREAM}/props`);
  expect(window).toStrictEqual({ size: LLAMA_CPP_PROPS["default_generation_settings"]["n_ctx"], estimated: false });
  // The server's own row, not the proxy's relabel: its structured decoding and its prefill arm.
  expect(features?.["modelInfoApi"]).toBe(llamaCpp?.features?.modelInfoApi);
  expect(features?.["structuredMode"]).toBe(api?.structuredMode);
  expect(features?.["prefill"]).toBe(api?.prefill);
  // The facts only its `/props` states: grammar-constrained output and the template's tool support.
  expect(capability?.kind === "generation" ? capability.generation.output.structured : undefined).toEqual(["schema"]);
  expect(capability?.kind === "generation" ? capability.generation.tools : undefined).toMatchObject({ parallel: true });
});

test("a koboldcpp row behind llama-swap names the proxy and takes the window and features its own server states", async () => {
  const koboldCpp = BUILTIN_PROVIDERS.find((row) => row.id === "koboldcpp");
  const api = apiBlockOf("koboldcpp");
  const { asked, capability, features, window } = await resolveAt(
    {
      ...LLAMA_SWAP_ROOT,
      "/running": () => Response.json(running("ready")),
      [`${UPSTREAM}/api/extra/version`]: () => Response.json(KOBOLDCPP_VERSION),
      [`${UPSTREAM}/props`]: () => Response.json(KOBOLDCPP_PROPS),
      [`${UPSTREAM}/api/v1/config/max_length`]: () => Response.json(KOBOLDCPP_MAX_LENGTH),
      [`${UPSTREAM}/v1/models`]: () => Response.json(LLAMA_CPP_MODELS),
    },
    { providerId: "koboldcpp" },
  );

  expect(asked).toContain("/running");
  expect(asked).toContain(`${UPSTREAM}/api/extra/version`);
  expect(window).toStrictEqual({ size: KOBOLDCPP_PROPS["n_ctx"], estimated: false });
  // The server's own row, not the proxy's relabel: its structured decoding and its phrase ban.
  expect(features?.["modelInfoApi"]).toBe(koboldCpp?.features?.modelInfoApi);
  expect(features?.["structuredMode"]).toBe(api?.structuredMode);
  expect(features?.["bannedStrings"]).toBe(api?.bannedStrings);
  expect(capability?.kind === "generation" ? capability.generation.output.structured : undefined).toEqual(["schema"]);
  // Its chat path continues a trailing assistant row, which the version route's `llm: true` states without a probe.
  expect(capability?.kind === "generation" ? capability.generation.turns?.assistantPrefill : undefined).toBe(true);
});

test("an ollama row behind llama-swap names the proxy and takes the window its own server pins", async () => {
  const ollama = BUILTIN_PROVIDERS.find((row) => row.id === "ollama");
  const api = apiBlockOf("ollama");
  const { asked, capability, features, window } = await resolveAt(
    {
      ...LLAMA_SWAP_ROOT,
      "/running": () => Response.json(running("ready")),
      [`${UPSTREAM}/`]: () => new Response(OLLAMA_ROOT_TEXT, { headers: { "content-type": "text/plain; charset=utf-8" } }),
      [`${UPSTREAM}/api/version`]: () => Response.json({ version: "0.6.2" }),
      [`${UPSTREAM}/api/ps`]: () => Response.json({ models: [] }),
      [`${UPSTREAM}/api/show`]: () => Response.json(OLLAMA_SHOW),
      [`${UPSTREAM}/api/chat`]: () => Response.json(OLLAMA_RENDER),
      [`${UPSTREAM}/v1/models`]: () => Response.json(LLAMA_CPP_MODELS),
    },
    { providerId: "ollama" },
  );

  expect(asked).toContain("/running");
  expect(asked).toContain(`${UPSTREAM}/api/show`);
  // The Modelfile's pinned `num_ctx`, which the proxy's list leaves out.
  expect(window).toStrictEqual({ size: 32_768, estimated: false });
  expect(features?.["modelInfoApi"]).toBe(ollama?.features?.modelInfoApi);
  expect(features?.["nativeChat"]).toBe(api?.nativeChat);
  // What its own `/api/version` and `/api/show` state: schema-constrained output, and tool calls it neither forces
  // nor runs in parallel.
  expect(capability?.kind === "generation" ? capability.generation.output.structured : undefined).toEqual(["schema"]);
  expect(capability?.kind === "generation" ? capability.generation.tools : undefined).toMatchObject({
    requiredChoice: false,
    namedChoice: false,
    noneChoice: false,
    parallelControl: false,
  });
});

test("an lm-studio row behind llama-swap names the proxy and takes the window and kind its own server states", async () => {
  const lmStudio = BUILTIN_PROVIDERS.find((row) => row.id === "lm-studio");
  const { asked, capability, features, window } = await resolveAt(
    {
      ...LLAMA_SWAP_ROOT,
      "/running": () => Response.json(running("ready")),
      [`${UPSTREAM}/v1/models`]: () => Response.json(LLAMA_CPP_MODELS),
      [`${UPSTREAM}/api/v0/models`]: () => Response.json(LM_STUDIO_MODELS),
    },
    { providerId: "lm-studio" },
  );

  expect(asked).toContain("/running");
  expect(asked).toContain(`${UPSTREAM}/api/v0/models`);
  // The window its own v0 list states, which the proxy's relabelled list leaves out.
  expect(window).toStrictEqual({ size: LM_STUDIO_MODELS.data[0]?.["loaded_context_length"], estimated: false });
  expect(features?.["modelInfoApi"]).toBe(lmStudio?.features?.modelInfoApi);
  // Its `vlm` type: the image input no OpenAI-shaped list states.
  expect(capability?.kind === "generation" ? capability.generation.input : undefined).toContain("image");
});

test("a connection's declared sampler envelope and antislop survive detection behind llama-swap, and the turn still sends both", async () => {
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({}));
  const routed: Routes = {
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/props`]: () => Response.json(LLAMA_CPP_PROPS),
    [`${UPSTREAM}/v1/models`]: () => Response.json(LLAMA_CPP_MODELS),
  };
  const asked: string[] = [];
  const providerFetch: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push(url.pathname);
    const route = routed[url.pathname];
    if (route !== undefined) {
      return Promise.resolve(route());
    }
    // Only the chat turn answers through the scripted endpoint; a native read this fixture does not cover is no
    // answer, so it never consumes the chat's scripted reply.
    return url.pathname === "/v1/chat/completions" ? chat.execute(input, init) : Promise.resolve(new Response(null, { status: 404 }));
  };
  await using root = await createServerHarness({ providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "llama-cpp",
    credentialId: null,
    baseUrl: BASE_URL,
    model: MODEL,
    declared: { kind: "generation", features: { samplerEnvelope: "vllm-xargs", antislop: true } },
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  // Positive control: the proxy was named, so the row behind it is the one these features ride.
  expect(asked).toContain("/running");
  expect(resolved.features.samplerEnvelope).toBe("vllm-xargs");
  expect(resolved.features.antislop).toBe(true);

  const history: ChatHistoryMessage[] = [{ role: "user", content: [{ type: "text", text: "Hello." }] }];
  const connection: Resolved<"chat"> = { ...resolved, task: "chat" };
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    api: "chat-completions",
    connection,
    params: { minP: 0.05, topA: 0.2, bannedStrings: ["her spine"], slopList: "flashnext", slopStrength: 2 },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history,
    speakerNames: ["Nate"],
  });
  const [sent] = recorded;
  expect(sent?.body["vllm_xargs"]).toEqual({ ["min_p"]: 0.05, ["top_a"]: 0.2 });
  expect(sent?.body["banned_strings"]).toEqual(["her spine"]);
  expect(sent?.body["slop_list"]).toBe("flashnext");
  expect(sent?.body["slop_strength"]).toBe(2);
  expect(sent?.body["slop_allow"]).toEqual(["Nate"]);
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
  const { asked, features, window } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () =>
      Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "organization_owner", ["max_model_len"]: UNKNOWN_SERVER_WINDOW }] }),
  });

  expect(asked).toContain(`${UPSTREAM}/v1/models`);
  expect(features).toBeDefined();
  expect(features?.["modelInfoApi"]).toBeUndefined();
  // An unnamed server is no model server: the list is the proxy's, which states no window.
  expect(window).toMatchObject({ estimated: true });
});

/** llama.cpp's router-mode `/props`, as its own `tools/server/tests/unit/test_router.py` asserts it: the role, the
 *  instance cap, the autoload switch and the build. It describes no model. */
const LLAMA_CPP_ROUTER_PROPS = { role: "router", ["max_instances"]: 2, ["models_autoload"]: false, ["build_info"]: "b6543-5f2c8e1" };

test("llama.cpp is named by its /props in both modes, and only a single-model body states its model's window and tools", async () => {
  const single = await resolveAt({ "/v1/models": () => Response.json(LLAMA_CPP_MODELS), "/props": () => Response.json(LLAMA_CPP_PROPS) });
  expect(single.snapshot).toMatchObject({ value: { server: "llama-cpp" } });
  expect(single.window).toStrictEqual({ size: LLAMA_CPP_PROPS["default_generation_settings"]["n_ctx"], estimated: false });
  expect(single.capability?.kind === "generation" ? single.capability.generation.tools : undefined).toMatchObject({ parallel: true });

  // The router's bare `/props` names the server, but its model's window stays unstated: nothing the body says is a model's.
  const router = await resolveAt({ "/v1/models": () => Response.json(LLAMA_CPP_MODELS), "/props": () => Response.json(LLAMA_CPP_ROUTER_PROPS) });
  expect(router.snapshot).toMatchObject({ value: { server: "llama-cpp" } });
  expect(router.window?.estimated).toBe(true);
});

test("LM Studio is named by its v0 REST list, which states the window the OpenAI-shaped list leaves out", async () => {
  const lmStudio = BUILTIN_PROVIDERS.find((row) => row.id === "lm-studio");
  const { asked, capability, features, snapshot, window } = await resolveAt(
    {
      "/v1/models": () => Response.json(LLAMA_CPP_MODELS),
      "/api/v0/models": () => Response.json(LM_STUDIO_MODELS),
    },
    { providerId: "lm-studio" },
  );

  expect(snapshot).toMatchObject({ value: { server: "lm-studio" } });
  expect(asked).toContain("/api/v0/models");
  expect(window).toStrictEqual({ size: LM_STUDIO_MODELS.data[0]?.["loaded_context_length"], estimated: false });
  expect(features?.["modelInfoApi"]).toBe(lmStudio?.features?.modelInfoApi);
  expect(capability?.kind === "generation" ? capability.generation.input : undefined).toContain("image");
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

test("a llama-swap that has another model ready and this one stopped is never asked through this model's upstream", async () => {
  const { asked, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json({ running: [runningEntry("another-model", "ready"), runningEntry(MODEL, "stopped")] }),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });

  expect(features).toBeDefined();
  // Positive control beside the absence: the proxy was asked which models are loaded.
  expect(asked).toContain("/running");
  expect(asked.filter((path) => path.startsWith("/upstream/"))).toStrictEqual([]);
});

test("a llama-swap that has this model ready beside another it stopped reads this model's server at its upstream", async () => {
  const vllm = apiBlockOf(VLLM_PROVIDER_ID);
  const { asked, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json({ running: [runningEntry("another-model", "stopped"), runningEntry(MODEL, "ready")] }),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });

  expect(asked).toContain(`${UPSTREAM}/v1/models`);
  expect(features?.["strictJson"]).toBe(vllm?.strictJson);
});

test("a model the proxy stops between two upstream probes is asked nothing more, and its server stays unknown", async () => {
  let state = "ready";
  const { asked, features } = await resolveAt({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running(state)),
    // The model's list names no known server, so detection would go on to its next probe; the proxy swaps it out now.
    [`${UPSTREAM}/v1/models`]: () => {
      state = "stopped";
      return Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "organization_owner" }] });
    },
  });

  expect(features?.["modelInfoApi"]).toBeUndefined();
  expect(asked.filter((path) => path.startsWith("/upstream/"))).toStrictEqual([`${UPSTREAM}/v1/models`]);
});

test("a model id ending in v1 keeps that segment in every upstream probe", async () => {
  const model = "team/v1";
  const upstream = "/upstream/team/v1";
  const vllm = apiBlockOf(VLLM_PROVIDER_ID);
  const { asked, features } = await resolveAt(
    {
      "/v1/models": () => Response.json({ object: "list", data: [{ id: model, object: "model", ["owned_by"]: "llama-swap" }] }),
      "/running": () => Response.json({ running: [runningEntry(model, "ready")] }),
      [`${upstream}/v1/models`]: () => Response.json({ object: "list", data: [{ ...VLLM_MODELS.data[0], id: model }] }),
    },
    { model },
  );

  expect(asked).toContain(`${upstream}/v1/models`);
  expect(asked.filter((path) => path.startsWith("/upstream/") && !path.startsWith(`${upstream}/`))).toStrictEqual([]);
  expect(features?.["strictJson"]).toBe(vllm?.strictJson);
});

test("after an update, an answer the earlier probes cached, naming a llama-swap URL Ollama, is not read: the URL is asked again", async () => {
  using held = await freshDb();
  const scripted = edge({ ...LLAMA_SWAP_ROOT, "/running": () => Response.json(running("stopped")) });
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let rowId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using earlier = await createServerHarness({ db: held.db, providerFetch: scripted.fetch });
    lineage = { ownerId: earlier.ownerId, clock: earlier.clock, ids: earlier.ids };
    const principal = await earlier.principalFor(earlier.ownerId);
    const row = await earlier.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: BASE_URL,
      model: MODEL,
      declared: { kind: "generation" },
    });
    rowId = row.id;
    // The key the detect answer had before identification changed; no production code names it any more.
    await plantForeignCatalogSnapshot(
      earlier,
      `catalog:endpoint:${BASE_URL}#detect`,
      JSON.stringify({ fetchedAt: earlier.clock.now(), value: { server: "ollama" } }),
      earlier.clock.now(),
    );
  }
  await using updated = await createServerHarness({ db: held.db, providerFetch: scripted.fetch, ...lineage });
  const before = scripted.asked.length;
  const { resolved } = await updated.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal: await updated.principalFor(updated.ownerId),
    task: "chat",
    connectionId: rowId,
  });

  expect(scripted.asked.slice(before)).toContain("/v1/models");
  expect(resolved.features.modelInfoApi).toBeUndefined();
});

test("after a restart, Inspect drops the model's cached upstream answer, so the next resolve asks its server again", async () => {
  using held = await freshDb();
  let upstreamServer: "ollama" | "vllm" = "ollama";
  const scripted = edge({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/`]: () => (upstreamServer === "ollama" ? new Response("Ollama is running") : new Response(null, { status: 404 })),
    [`${UPSTREAM}/v1/models`]: () => (upstreamServer === "vllm" ? Response.json(VLLM_MODELS) : new Response(null, { status: 404 })),
  });
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let rowId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createServerHarness({ db: held.db, providerFetch: scripted.fetch });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    const principal = await first.principalFor(first.ownerId);
    const row = await first.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: BASE_URL,
      model: MODEL,
      declared: { kind: "generation" },
    });
    rowId = row.id;
    const { resolved } = await first.services.connection.resolve({
      reach: "full",
      signal: new AbortController().signal,
      principal,
      task: "chat",
      connectionId: row.id,
    });
    // Positive control: the first process read the model's server as Ollama.
    expect(resolved.features.modelInfoApi).toBe("ollama");
  }
  upstreamServer = "vllm";
  await using second = await createServerHarness({ db: held.db, providerFetch: scripted.fetch, ...lineage });
  const principal = await second.principalFor(second.ownerId);
  await second.services.connection.inspectEndpoint({ principal, connectionId: rowId, signal: new AbortController().signal });
  const { resolved } = await second.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: rowId,
  });

  expect(resolved.features.modelInfoApi).toBeUndefined();
  expect(resolved.features.strictJson).toBe(apiBlockOf(VLLM_PROVIDER_ID)?.strictJson);
});

/** One process resolves the row while the model is loaded and its upstream answers `upstreamList`; a restarted
 *  process resolves it again after the proxy stopped the model. What the restarted process asked, and its window. */
async function resolveAfterStop(upstreamList: Route): Promise<Pick<Resolution, "asked" | "window">> {
  using held = await freshDb();
  let state = "ready";
  const scripted = edge({ ...LLAMA_SWAP_ROOT, "/running": () => Response.json(running(state)), [`${UPSTREAM}/v1/models`]: upstreamList });
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let rowId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createServerHarness({ db: held.db, providerFetch: scripted.fetch });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    const principal = await first.principalFor(first.ownerId);
    const row = await first.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: BASE_URL,
      model: MODEL,
      declared: { kind: "generation" },
    });
    rowId = row.id;
    await first.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id });
  }
  state = "stopped";
  await using second = await createServerHarness({ db: held.db, providerFetch: scripted.fetch, ...lineage });
  const before = scripted.asked.length;
  const { resolved } = await second.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal: await second.principalFor(second.ownerId),
    task: "chat",
    connectionId: rowId,
  });
  return { asked: scripted.asked.slice(before), window: windowOf(resolved) };
}

test("after a restart, a model the proxy has stopped keeps the window its server stated, read from the stored list with no dial", async () => {
  const { asked, window } = await resolveAfterStop(() => Response.json(VLLM_MODELS));

  expect(window).toStrictEqual({ size: VLLM_MODELS.data[0]?.["max_model_len"], estimated: false });
  expect(asked.filter((path) => path.startsWith("/upstream/"))).toStrictEqual([]);
});

test("after a restart, a model named while loaded whose list was never stored is not asked for it once the proxy stopped it", async () => {
  // The upstream answers detection, then fails the list read, so the server is stored and its list is not.
  const answers = [Response.json(VLLM_MODELS)];
  const { asked, window } = await resolveAfterStop(() => answers.shift() ?? new Response(null, { status: 503 }));

  expect(window?.estimated).toBe(true);
  // Positive control beside the absence: the restarted process asked the proxy whether the model is loaded.
  expect(asked).toContain("/running");
  expect(asked.filter((path) => path.startsWith("/upstream/"))).toStrictEqual([]);
});

// llama.cpp's warm reads its list and then its native `/props` for the model, so its list warm sends the model's server
// more than one request of its own, past the detect probes.
const SERVERS_BEHIND_THE_PROXY = [
  { name: "vLLM", providerId: "custom-openai", routes: { [`${UPSTREAM}/v1/models`]: (): Response => Response.json(VLLM_MODELS) } },
  {
    name: "llama.cpp",
    providerId: "llama-cpp",
    routes: {
      [`${UPSTREAM}/props`]: (): Response => Response.json(LLAMA_CPP_PROPS),
      [`${UPSTREAM}/v1/models`]: (): Response => Response.json(LLAMA_CPP_MODELS),
    },
  },
] as const satisfies readonly { readonly name: string; readonly providerId: ResolveOptions["providerId"]; readonly routes: Routes }[];

test.for(SERVERS_BEHIND_THE_PROXY)(
  "behind llama-swap every request a warm sends a $name model's own server comes right after the proxy said it is loaded",
  async ({ providerId, routes }) => {
    const { asked } = await resolveAt({ ...LLAMA_SWAP_ROOT, "/running": () => Response.json(running("ready")), ...routes }, { providerId });
    const upstream = asked.flatMap((path, index) => (path.startsWith("/upstream/") ? [index] : []));

    // The control: the warm read the model's own server more than once (to name it, for its list, for its probes).
    expect(upstream.length).toBeGreaterThan(1);
    expect(upstream.map((index) => asked[index - 1])).toStrictEqual(upstream.map(() => "/running"));
  },
);

test("a warm that names the server behind the proxy tells the owner once, though both lists were read once each", async () => {
  let state = "stopped";
  const scripted = edge({
    ...LLAMA_SWAP_ROOT,
    "/running": (): Response => Response.json(running(state)),
    [`${UPSTREAM}/v1/models`]: (): Response => Response.json(VLLM_MODELS),
  });
  await using root = await createServerHarness({ providerFetch: scripted.fetch });
  const resolve = await detectingRow(root, root.ownerId);
  // The model is stopped, so its server stays unknown and the list read is the proxy's own.
  expect((await resolve()).modelServerUrl).toBeUndefined();
  const owner = listen(root, root.ownerId);
  try {
    // Loaded now: the warm names its server and reads that server's list. The proxy's own answer did not change, and the
    // server's list is read once just as the proxy's was, so only the new detect answer tells this warm moved the facts.
    // Past the short hold on the unknown server's answer, so this warm asks the proxy again.
    state = "ready";
    root.clock.advance(MS_PER_MINUTE);
    expect((await resolve()).modelServerUrl).toBeDefined();
    expect(await owner.since()).toEqual(["connectionFactsChanged"]);
  } finally {
    owner.stop();
  }
});

test("a connection that opted out of detection never reads the model server its detecting sibling on the URL found", async () => {
  const scripted = edge({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });
  await using root = await createServerHarness({ providerFetch: scripted.fetch });
  const principal = await root.principalFor(root.ownerId);
  const create = (detectServer: boolean): ReturnType<ServerTestHarness["services"]["connection"]["create"]> =>
    root.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: BASE_URL,
      model: MODEL,
      declared: { kind: "generation", features: { detectServer } },
    });
  const resolve = async (connectionId: Awaited<ReturnType<typeof create>>["id"]): Promise<Resolved> =>
    (await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId })).resolved;
  const sibling = await resolve((await create(true)).id);
  // The control: the detecting sibling reads its model's server behind the proxy.
  expect(sibling.modelServerUrl).toBeDefined();

  const optedOut = await resolve((await create(false)).id);
  expect(optedOut.modelServerUrl).toBeUndefined();
  expect(optedOut.features.strictJson).toBeUndefined();
});

test("Inspect in a running process drops the model server's held list, so the next resolve reads the window it states now", async () => {
  let window = VLLM_MODELS.data[0]?.["max_model_len"] ?? 0;
  const scripted = edge({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json({ ...VLLM_MODELS, data: VLLM_MODELS.data.map((listed) => ({ ...listed, ["max_model_len"]: window })) }),
  });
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
  const resolvedWindow = async (): Promise<number | undefined> =>
    windowOf(
      (await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id })).resolved,
    )?.size;
  // The control: the first resolve reads the window the server states.
  expect(await resolvedWindow()).toBe(window);

  window = 65_536;
  await root.services.connection.inspectEndpoint({ principal, connectionId: row.id, signal: new AbortController().signal });
  expect(await resolvedWindow()).toBe(window);
});

test("after a restart, a read that dials nothing still takes the facts of the model server a loaded model was found on", async () => {
  using held = await freshDb();
  const scripted = edge({
    ...LLAMA_SWAP_ROOT,
    "/running": () => Response.json(running("ready")),
    [`${UPSTREAM}/v1/models`]: () => Response.json(VLLM_MODELS),
  });
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let rowId: Awaited<ReturnType<ServerTestHarness["services"]["connection"]["create"]>>["id"];
  {
    await using first = await createServerHarness({ db: held.db, providerFetch: scripted.fetch });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
    const principal = await first.principalFor(first.ownerId);
    const row = await first.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: BASE_URL,
      model: MODEL,
      declared: { kind: "generation" },
    });
    rowId = row.id;
    await first.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id });
  }
  await using second = await createServerHarness({ db: held.db, providerFetch: scripted.fetch, ...lineage });
  const before = scripted.asked.length;
  const { resolved } = await second.app.runtime.resolve({
    signal: new AbortController().signal,
    principal: await second.principalFor(second.ownerId),
    task: "chat",
    connectionId: rowId,
    reach: "held",
  });

  expect(scripted.asked.slice(before)).toStrictEqual([]);
  expect(resolved.features.strictJson).toBe(apiBlockOf(VLLM_PROVIDER_ID)?.strictJson);
});

/** A detecting row on {@link BASE_URL} for `ownerId`, and its resolve. */
async function detectingRow(root: ServerTestHarness, ownerId: UserId): Promise<() => Promise<Resolved>> {
  const principal = await root.principalFor(ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: BASE_URL,
    model: MODEL,
    declared: { kind: "generation" },
  });
  return async (): Promise<Resolved> =>
    (await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id })).resolved;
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

/** Which server answers at a URL: Ollama at first, then vLLM. */
type ServerAt = "ollama" | "vllm";

/** The answers of the server at `root` while `at.current` names it: Ollama's root line, or vLLM's list. */
function serverRoutes(root: string, at: { current: ServerAt }): Routes {
  return {
    [`${root}/`]: (): Response =>
      at.current === "ollama"
        ? new Response(OLLAMA_ROOT_TEXT, { headers: { "content-type": "text/plain; charset=utf-8" } })
        : new Response(null, { status: 404 }),
    [`${root}/v1/models`]: (): Response => (at.current === "vllm" ? Response.json(VLLM_MODELS) : new Response(null, { status: 404 })),
  };
}

// The URL's own server, and a loaded model's server behind the proxy: each is a detect answer every row on the URL reads.
// `heard` is one event per source of the first row's that changed: at the URL both its answer and the list it read at
// that URL; behind the proxy only the model's server's answer, since its list was not read there yet.
const SERVER_SWITCHES = [
  {
    name: "the server at the URL",
    routes: (at: { current: ServerAt }): Routes => serverRoutes("", at),
    heard: ["connectionFactsChanged", "connectionFactsChanged"],
  },
  {
    name: "the model's server behind the proxy",
    heard: ["connectionFactsChanged"],
    routes: (at: { current: ServerAt }): Routes => ({
      ...LLAMA_SWAP_ROOT,
      "/running": (): Response => Response.json(running("ready")),
      ...serverRoutes(UPSTREAM, at),
    }),
  },
] as const satisfies readonly {
  readonly name: string;
  readonly routes: (at: { current: ServerAt }) => Routes;
  readonly heard: readonly UserBusEvent["type"][];
}[];

test.for(SERVER_SWITCHES)("another owner's warm that finds $name changed tells the owner whose row read it", async ({ routes, heard }) => {
  const at: { current: ServerAt } = { current: "ollama" };
  await using root = await createServerHarness({ providerFetch: edge(routes(at)).fetch });
  const ownerB = (await root.actor()).id;
  const resolveA = await detectingRow(root, root.ownerId);
  // Positive control: the first owner's row read the server as Ollama.
  expect((await resolveA()).features.modelInfoApi).toBe("ollama");
  const a = listen(root, root.ownerId);
  try {
    at.current = "vllm";
    root.clock.advance(MS_PER_WEEK);
    // The second owner's row on the same URL warms the shared detect answer; the first owner's list is untouched.
    await (await detectingRow(root, ownerB))();
    expect(await a.since()).toEqual(heard);
    expect((await resolveA()).features.modelInfoApi).toBeUndefined();
  } finally {
    a.stop();
  }
});

test("a row a warm moved onto the model server's list is told when another owner's warm changes that list", async () => {
  let state = "stopped";
  let window = VLLM_MODELS.data[0]?.["max_model_len"] ?? 0;
  const scripted = edge({
    ...LLAMA_SWAP_ROOT,
    "/running": (): Response => Response.json(running(state)),
    [`${UPSTREAM}/v1/models`]: (): Response => Response.json({ ...VLLM_MODELS, data: VLLM_MODELS.data.map((row) => ({ ...row, ["max_model_len"]: window })) }),
  });
  await using root = await createServerHarness({ providerFetch: scripted.fetch });
  const ownerB = (await root.actor()).id;
  const resolveA = await detectingRow(root, root.ownerId);
  await resolveA();
  // Loaded now, past the short hold on the unknown server: this warm moves the row onto the model server's list.
  state = "ready";
  root.clock.advance(MS_PER_MINUTE);
  expect((await resolveA()).modelServerUrl).toBeDefined();
  const a = listen(root, root.ownerId);
  try {
    window /= 2;
    root.clock.advance(MS_PER_WEEK);
    await (await detectingRow(root, ownerB))();
    expect(await a.since()).toEqual(["connectionFactsChanged"]);
    expect(windowOf(await resolveA())?.size).toBe(window);
  } finally {
    a.stop();
  }
});
