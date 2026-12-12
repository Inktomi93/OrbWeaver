// @subject packages/inference/src/catalog/detect.ts
// The detector's HTTP boundary: one GET per probe, asked with `redirect: "manual"` and the shared deadline; a non-2xx
// or redirect answer is never parsed; the root text is trimmed; each identity schema names only its own body, and a
// model list is named only at one row or more; the deadline is disposed on every path. The composed suites
// (detect.int, detect-proxy.int) prove the rows this answer reaches; these cases pin the boundary itself.
// The proxy's own lane list is a second boundary: it states a configured lane's window even where the OpenAI card
// names no lane, and it is read with the same deadline and refusal rules.

import { modelIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ScheduleOp } from "@orb/kit/time";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { detectServer, fetchProxyLane, proxyModelReady } from "#inference/catalog/detect.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import type { DetectedServer, EndpointModel } from "#inference/contract/runtime.ts";

const CLOCK = createFrozenClock();

const BASE_URL = "http://8.8.8.8:9999/v1";
const MODELS_PATH = "/v1/models";
const LANE_LIST_PATH = "/models";
const LM_STUDIO_PATH = "/api/v0/models";
const SIGNAL = new AbortController().signal;
const PINNED = modelIdSchema.parse("org/qwen3.8-flash-next:bf16");
const ALIAS = modelIdSchema.parse("qwen3.8-flash-next-high");

const KOBOLDCPP = { result: "KoboldCpp", version: "1.96.2" };
const LLAMA_CPP = { ["build_info"]: "b6543-5f2c8e1" };
const OLLAMA_TEXT = "Ollama is running";
const VLLM_ROW = { ["owned_by"]: "vllm", root: null, permission: [] };
const SWAP_ROW = { id: "org/qwen3.8-27b:int8", object: "model", ["owned_by"]: "llama-swap" };
const LM_STUDIO_ROW = { object: "model", ["compatibility_type"]: "gguf", state: "not-loaded" };
const VLLM_LIST = { object: "list", data: [VLLM_ROW] };

type Route = () => Response;
interface Asked {
  readonly path: string;
  readonly init: RequestInit | undefined;
}

function edge(routes: Readonly<Record<string, Route>>): { readonly fetch: typeof fetch; readonly asked: Asked[] } {
  const asked: Asked[] = [];
  const scriptedFetch: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push({ path: url.pathname, init: init ?? undefined });
    return Promise.resolve(routes[url.pathname]?.() ?? new Response(null, { status: 404 }));
  };
  return { fetch: scriptedFetch, asked };
}

function recordingSchedule(): { readonly scheduleTimeout: ScheduleOp; readonly cancels: () => number } {
  let cancels = 0;
  return {
    scheduleTimeout: () => () => {
      cancels += 1;
    },
    cancels: () => cancels,
  };
}

const NO_TIMER: ScheduleOp = () => () => undefined;

async function run(
  routes: Readonly<Record<string, Route>>,
  options: { readonly secret?: string; readonly scheduleTimeout?: ScheduleOp } = {},
): Promise<{ readonly answer: DetectedServer; readonly asked: readonly Asked[] }> {
  const scripted = edge(routes);
  const answer = await detectServer({
    now: CLOCK.now,
    baseUrl: BASE_URL,
    dial: mintCatalogDial(scripted.fetch, SIGNAL),
    scheduleTimeout: options.scheduleTimeout ?? NO_TIMER,
    secret: options.secret ?? null,
  });
  return { answer, asked: scripted.asked };
}

const IDENTITIES = [
  ["KoboldCpp", "/api/extra/version", (): Response => Response.json(KOBOLDCPP), { server: "koboldcpp" }],
  ["llama.cpp", "/props", (): Response => Response.json(LLAMA_CPP), { server: "llama-cpp" }],
  ["Ollama", "/", (): Response => new Response(OLLAMA_TEXT), { server: "ollama" }],
  ["LM Studio", LM_STUDIO_PATH, (): Response => Response.json({ object: "list", data: [LM_STUDIO_ROW] }), { server: "lm-studio" }],
  ["vLLM", MODELS_PATH, (): Response => Response.json(VLLM_LIST), { server: VLLM_PROVIDER_ID }],
  ["llama-swap", MODELS_PATH, (): Response => Response.json({ object: "list", data: [SWAP_ROW] }), { server: null, proxy: "llama-swap" }],
] as const;

test.for(IDENTITIES)("%s is named by its own body on its own route", async ([, path, answer, expected]) => {
  expect((await run({ [path]: answer })).answer).toStrictEqual(expected);
});

const FOREIGN_BODIES = [
  ["KoboldCpp", "/api/extra/version", (): Response => Response.json({ result: "not-kobold" })],
  ["llama.cpp", "/props", (): Response => Response.json({ ["build_info"]: 42 })],
  ["the LM Studio envelope", LM_STUDIO_PATH, (): Response => Response.json({})],
  ["the LM Studio row", LM_STUDIO_PATH, (): Response => Response.json({ object: "list", data: [{ object: "model" }] })],
] as const;

test.for(FOREIGN_BODIES)("a 2xx body that is not %s's carries no identification", async ([, path, answer]) => {
  expect((await run({ [path]: answer })).answer).toStrictEqual({ server: null });
});

const MODEL_LISTS = [
  ["an empty model list", MODELS_PATH, { object: "list", data: [] }, { server: null }],
  ["a two-row vLLM list", MODELS_PATH, { object: "list", data: [VLLM_ROW, VLLM_ROW] }, { server: VLLM_PROVIDER_ID }],
  ["a two-row llama-swap list", MODELS_PATH, { object: "list", data: [SWAP_ROW, SWAP_ROW] }, { server: null, proxy: "llama-swap" }],
  ["an empty v0 list", LM_STUDIO_PATH, { object: "list", data: [] }, { server: null }],
  ["a two-row LM Studio list", LM_STUDIO_PATH, { object: "list", data: [LM_STUDIO_ROW, LM_STUDIO_ROW] }, { server: "lm-studio" }],
] as const;

test.for(MODEL_LISTS)("%s names what its shape says", async ([, path, body, expected]) => {
  expect((await run({ [path]: () => Response.json(body) })).answer).toStrictEqual(expected);
});

test("a probe asks with redirect manual, the connection's secret and the shared signal", async () => {
  const { asked } = await run({ "/api/extra/version": () => Response.json(KOBOLDCPP) }, { secret: "s3cret" });
  const models = asked.find((call) => call.path === MODELS_PATH);
  expect(models?.init?.redirect).toBe("manual");
  expect(models?.init?.headers).toStrictEqual({ authorization: "Bearer s3cret" });
  expect(models?.init?.signal).toBeInstanceOf(AbortSignal);
});

test("a 404 that carries a valid vLLM list is not read", async () => {
  const { answer } = await run({ [MODELS_PATH]: () => Response.json(VLLM_LIST, { status: 404 }) });
  expect(answer).toStrictEqual({ server: null });
});

test("a redirect that carries a valid vLLM list is not read", async () => {
  const redirect = (): Response =>
    new Response(JSON.stringify(VLLM_LIST), {
      status: 302,
      headers: { location: "http://10.0.0.1/v1/models", "content-type": "application/json" },
    });
  const { answer } = await run({ [MODELS_PATH]: redirect });
  expect(answer).toStrictEqual({ server: null });
});

test("the root text is trimmed before it is compared", async () => {
  const { answer } = await run({ "/": () => new Response("\n  Ollama is running \n") });
  expect(answer).toStrictEqual({ server: "ollama" });
});

test("a detect disposes its deadline on a match", async () => {
  const schedule = recordingSchedule();
  const { answer } = await run({ "/api/extra/version": () => Response.json(KOBOLDCPP) }, { scheduleTimeout: schedule.scheduleTimeout });
  expect(answer).toStrictEqual({ server: "koboldcpp" });
  expect(schedule.cancels()).toBe(1);
});

test("a detect disposes its deadline when a probe throws", async () => {
  const schedule = recordingSchedule();
  const failing: typeof fetch = () => Promise.reject(new TypeError("dial failed"));
  await expect(
    detectServer({ now: CLOCK.now, baseUrl: BASE_URL, dial: mintCatalogDial(failing, SIGNAL), scheduleTimeout: schedule.scheduleTimeout, secret: null }),
  ).rejects.toThrow(TypeError);
  expect(schedule.cancels()).toBe(1);
});

test("proxyModelReady disposes its deadline", async () => {
  const schedule = recordingSchedule();
  const scripted = edge({ "/running": () => Response.json({ running: [{ model: "m", state: "ready" }] }) });
  const ready = await proxyModelReady(
    { now: CLOCK.now, baseUrl: BASE_URL, dial: mintCatalogDial(scripted.fetch, SIGNAL), scheduleTimeout: schedule.scheduleTimeout, secret: null },
    "m",
  );
  expect(ready).toBe(true);
  expect(schedule.cancels()).toBe(1);
});

const WINDOW = 262_144;

/** The window the proxy's own lane list states for `model`, read at the root the base URL sits under. */
async function lane(
  routes: Readonly<Record<string, Route>>,
  model: typeof PINNED | typeof ALIAS,
  options: { readonly scheduleTimeout?: ScheduleOp } = {},
): Promise<{ readonly found: EndpointModel | undefined; readonly asked: readonly Asked[] }> {
  const scripted = edge(routes);
  const found = await fetchProxyLane({
    now: CLOCK.now,
    baseUrl: BASE_URL,
    dial: mintCatalogDial(scripted.fetch, SIGNAL),
    scheduleTimeout: options.scheduleTimeout ?? NO_TIMER,
    secret: null,
    model,
  });
  return { found, asked: scripted.asked };
}

function laneRow(extra: Readonly<Record<string, unknown>>): unknown {
  return { object: "model", created: 1_796_234_490, ["owned_by"]: "llama-swap", ...extra };
}

const STATED_WINDOWS = [
  ["its `context_length`", { id: PINNED, ["context_length"]: WINDOW }],
  ["the later `context_window` spelling", { id: PINNED, ["context_window"]: WINDOW }],
] as const;

test.for(STATED_WINDOWS)("a configured lane states its window under %s", async ([, row]) => {
  const { found, asked } = await lane({ [LANE_LIST_PATH]: () => Response.json({ data: [laneRow(row)] }) }, PINNED);
  expect(found).toStrictEqual({ id: PINNED, contextLength: WINDOW });
  // The lane list is the proxy's root route, not its OpenAI card.
  expect(asked.map((entry) => entry.path)).toStrictEqual([LANE_LIST_PATH]);
});

test("a lane reached by an alias takes the connection's own id", async () => {
  const row = { id: "qwen3.8-flash-next", ["context_length"]: WINDOW, meta: { llamaswap: { aliases: [ALIAS] } } };
  const { found } = await lane({ [LANE_LIST_PATH]: () => Response.json({ data: [laneRow(row)] }) }, ALIAS);
  expect(found).toStrictEqual({ id: ALIAS, contextLength: WINDOW });
});

const UNSTATED = [
  ["states neither window", { id: PINNED }],
  ["states a null window", { id: PINNED, ["context_length"]: null }],
  // llama-swap unloads a lane as `null` under BOTH spellings; a null is no window, not a row to append.
  ["states both spellings as null", { id: PINNED, ["context_length"]: null, ["context_window"]: null }],
  ["names another lane only", { id: ALIAS, ["context_length"]: WINDOW }],
] as const;

test.for(UNSTATED)("a lane that %s is not a stated window", async ([, row]) => {
  const { found } = await lane({ [LANE_LIST_PATH]: () => Response.json({ data: [laneRow(row)] }) }, PINNED);
  expect(found).toBeUndefined();
});

test("a lane list that does not answer is not a stated window", async () => {
  const { found } = await lane({}, PINNED);
  expect(found).toBeUndefined();
});

test("fetchProxyLane disposes its deadline", async () => {
  const schedule = recordingSchedule();
  const { found } = await lane({ [LANE_LIST_PATH]: () => Response.json({ data: [laneRow({ id: PINNED, ["context_length"]: WINDOW })] }) }, PINNED, {
    scheduleTimeout: schedule.scheduleTimeout,
  });
  expect(found).toStrictEqual({ id: PINNED, contextLength: WINDOW });
  expect(schedule.cancels()).toBe(1);
});
