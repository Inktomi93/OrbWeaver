// Which known local server answers at a Custom connection's URL, by a field only that server sends about itself; a
// shape another server or a proxy could also answer is never identification. A model proxy is asked first and named
// as itself, never as the server it fronts: the server behind it is a per-model fact, read at the proxy's path for
// one model, and only from a model the proxy reports already loaded, because its pass-through loads the model.
// KoboldCpp serves a `/props`, so it is asked before llama.cpp. LM Studio's v0 REST list stamps each row with its
// own load state and runtime format, which only it sends. vLLM serves no native identity route, so it is known
// last by its model list's cards. The answer names the built-in row that reads that server.
// A llama-swap proxy also serves its own lane list (`/models`): every lane it is configured to serve, with the window
// it states for each. That is listing metadata, so it answers for a lane it has not loaded without starting one; the
// proxy's OpenAI card may name no lane, or name one without a window.

import type { CatalogReader, ProviderDef, ServerFeatures } from "@orb/contracts/inference";
import { catalogReaderOf, foldFeatures, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { everyRow } from "@orb/kit/guards";
import type { ModelId } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import { z } from "zod";
import {
  authHeaders,
  deadlineSignal,
  isRedirect,
  MODELS_PATH,
  pinnedGet,
  readCapped,
  readSuccessBody,
  SERVER_READ_TIMEOUT_MS,
  serverRootOf,
} from "#backends/http";
import { ownText } from "#contract";
import type { DetectArgs } from "../contract/catalog.ts";
import type { CatalogDial } from "../contract/catalog-dial.ts";
import type { DetectedServer, DetectionProbe, EndpointModel } from "../contract/runtime.ts";
import { listedIdSchema } from "../contract/runtime.ts";
import { POSITIVE_INT } from "./endpoint-read.ts";
import { llamaCppPropsSchema, namesLlamaCpp } from "./llama-cpp-props.ts";
import { KOBOLDCPP_VERSION_PATH } from "./readers/koboldcpp.ts";
import { LLAMA_CPP_PROPS_PATH } from "./readers/llama-cpp.ts";
import { LM_STUDIO_MODELS_PATH } from "./readers/lm-studio.ts";

const KOBOLDCPP_RESULT = "KoboldCpp";
// Ollama's root route answers this text (`server/routes.go`); its `/api/version` is a bare `{version}` any server
// can answer.
const OLLAMA_ROOT_TEXT = "Ollama is running";
// Past this a root page is not Ollama's one line, and nothing more of it is read.
const TEXT_PROBE_LIMIT = 64;
// llama-swap stamps every model it lists with its own name.
const LLAMA_SWAP_OWNER = "llama-swap";
// The only state in which llama-swap's pass-through answers without loading the model.
const LLAMA_SWAP_READY = "ready";
const MODEL_LIST_PATH = "/v1/models";
const UPSTREAM_API_PATH = "/v1";

const koboldVersionSchema = z.looseObject({ result: z.literal(KOBOLDCPP_RESULT) });
const ollamaRootSchema = z.literal(OLLAMA_ROOT_TEXT);
// vLLM's model card (`ModelCard` in its OpenAI server) stamps `owned_by: "vllm"` and always serializes `root` and
// `permission`; a gateway that relabels or rebuilds the list carries neither.
const vllmModelsSchema = z.looseObject({
  data: z.array(z.looseObject({ ["owned_by"]: z.literal("vllm"), root: z.string().nullable(), permission: z.array(z.unknown()) })).min(1),
});
const llamaSwapModelsSchema = z.looseObject({ data: z.array(z.looseObject({ ["owned_by"]: z.literal(LLAMA_SWAP_OWNER) })).min(1) });
// llama-swap's `/running`: each upstream it has started, by model id, with its state.
const llamaSwapRunningSchema = z.looseObject({ running: z.array(z.looseObject({ model: z.string(), state: z.string() })) });
// The proxy's own lane list (`/models`): a row per lane it is configured to serve, with the window it states for that
// lane (`context_length`, and `context_window` from the release that added the spelling) and the aliases it routes to
// it. A lane it has never loaded states neither window, or both as null. A malformed `meta` costs only the aliases.
const llamaSwapLanesSchema = z.looseObject({
  data: z.array(
    z.looseObject({
      id: listedIdSchema,
      ["context_length"]: POSITIVE_INT.nullable().optional(),
      ["context_window"]: POSITIVE_INT.nullable().optional(),
      meta: z
        .looseObject({ llamaswap: z.looseObject({ aliases: z.array(z.string()).optional() }).optional() })
        .optional()
        .catch(undefined),
    }),
  ),
});
// LM Studio's v0 REST list: every row is its own `"object": "model"` carrying the load state and runtime format, and
// the envelope is its own `"list"`. `max_context_length` is deliberately not required — the window is a fact the
// reader takes, not part of what names the server.
const lmStudioModelsSchema = z.looseObject({
  object: z.literal("list"),
  data: z.array(z.looseObject({ object: z.literal("model"), compatibility_type: z.string(), state: z.string() })).min(1),
});

// One probe per detectable server, so a server added to the detected tuple fails `tsc` here until it names its probe.
const PROBES = everyRow<DetectionProbe, "server">()([
  { server: "koboldcpp", path: KOBOLDCPP_VERSION_PATH, schema: koboldVersionSchema },
  { server: "llama-cpp", path: LLAMA_CPP_PROPS_PATH, schema: llamaCppPropsSchema.refine(namesLlamaCpp) },
  { server: "ollama", path: "/", body: "text", schema: ollamaRootSchema },
  { server: "lm-studio", path: LM_STUDIO_MODELS_PATH, schema: lmStudioModelsSchema },
  { server: VLLM_PROVIDER_ID, path: MODEL_LIST_PATH, schema: vllmModelsSchema },
]);

// One GET: the body of a 2xx (JSON parsed, or a capped text), `null` for any other answer, and a throw only when
// nothing answered. A redirect is never followed: it would carry the transport headers to another origin, and that
// origin's answer would decide the shared detect cache.
async function answer(args: DetectArgs, path: string, body: DetectionProbe["body"]): Promise<unknown> {
  const res = await pinnedGet({
    fetch: args.dial.fetch,
    url: `${serverRootOf(args.baseUrl)}${path}`,
    headers: authHeaders(args.secret, args.headers),
    signal: args.dial.signal,
  });
  if (!res.ok || isRedirect(res)) {
    return null;
  }
  // The body is read outside the try: a transport reset or the shared deadline mid-body is "nothing answered" and
  // must throw, so the caller's cache stays cold.
  if (body === "text") {
    return (await readCapped(res, TEXT_PROBE_LIMIT)).trim();
  }
  // A 2xx that is not JSON is a server that is not this one.
  return parseJsonText(await readSuccessBody(res, ownText`server detection`)) ?? null;
}

/**
 * Probe the server in order and name the first that identifies itself. A server the first probe could not reach
 * (refused, timed out) throws at once: every probe dials the same origin, so asking the rest only waits out the same
 * dead host again. The whole identification shares one {@link SERVER_READ_TIMEOUT_MS} deadline, so a host that
 * answers slowly is a host that did not answer. The throw leaves the caller's cache cold; a server that answered and
 * matched none is `null`, which is cached like a match.
 */
export async function detectServer(args: DetectArgs): Promise<DetectedServer> {
  const deadline = deadlineSignal(args.dial.signal, SERVER_READ_TIMEOUT_MS, args.scheduleTimeout);
  try {
    const signalled = { ...args, dial: args.dial.under(deadline.signal) };
    // The proxy's stamp and vLLM's cards are both read from the model list; it is asked once.
    const models = await answer(signalled, MODEL_LIST_PATH, undefined);
    if (llamaSwapModelsSchema.safeParse(models).success) {
      return { server: null, proxy: LLAMA_SWAP_OWNER };
    }
    for (const probe of PROBES) {
      const body = probe.path === MODEL_LIST_PATH ? models : await answer(signalled, probe.path, "body" in probe ? probe.body : undefined);
      if (probe.schema.safeParse(body).success) {
        return { server: probe.server };
      }
    }
    return { server: null };
  } finally {
    deadline.dispose();
  }
}

// Whether a catalog reader publishes an OpenAI-shaped model list, the only list a server can be identified behind.
const READER_DETECTS: Readonly<Record<CatalogReader, boolean>> = {
  openrouter: false,
  "agent-sdk": false,
  google: false,
  "openai-models": true,
  anthropic: false,
  none: false,
};

/** Whether a row that states `declared` as its server block detects the server behind its URL: its reader publishes an
 *  OpenAI-shaped list, the folded knob is on, and the block names no reader of its own. A draft that has no connection yet
 *  asks with no block. */
export function rowDetectsServer(provider: ProviderDef, declared?: ServerFeatures): boolean {
  return READER_DETECTS[catalogReaderOf(provider)] && foldFeatures(provider.features, declared).detectServer === true && declared?.modelInfoApi === undefined;
}

/** The root llama-swap serves one model's own server at: every path under it reaches that model's upstream. A model id
 *  may hold `/`, which llama-swap finds by walking the raw path's segments, so each segment is encoded on its own. */
export function proxyUpstreamUrl(baseUrl: string, model: string): string {
  return `${serverRootOf(baseUrl)}/upstream/${model.split("/").map(encodeURIComponent).join("/")}`;
}

/** An upstream root ({@link proxyUpstreamUrl}) as the base URL every dialer takes: each strips one trailing `/v1` to
 *  find a server's root, and a model id may itself end in `v1`, so the base always carries its own. */
export function proxyUpstreamBase(upstreamRoot: string): string {
  return `${upstreamRoot}${UPSTREAM_API_PATH}`;
}

/** A probe stopped because the proxy no longer reports the model loaded. */
export class ProxyModelNotLoaded extends Error {
  constructor(model: string) {
    super(`the proxy has not loaded ${model}`);
  }
}

/** The proxy's dial, gated to ask `/running` before every request through its pass-through and throw
 *  {@link ProxyModelNotLoaded} unless `model` is ready: each request would start a stopped model, and the model can stop
 *  between two probes. `proxy` is the proxy's own URL and transport. */
export function whileLoaded(proxy: DetectArgs, model: string): CatalogDial {
  return proxy.dial.through((fetch) => async (input, init) => {
    if (!(await proxyModelReady(proxy, model))) {
      throw new ProxyModelNotLoaded(model);
    }
    return await fetch(input, init);
  });
}

/** Whether llama-swap reports `model` loaded and ready, so its pass-through answers without starting it. Any other
 *  answer is not ready; a throw means `/running` did not answer. */
export async function proxyModelReady(args: DetectArgs, model: string): Promise<boolean> {
  const deadline = deadlineSignal(args.dial.signal, SERVER_READ_TIMEOUT_MS, args.scheduleTimeout);
  try {
    const running = llamaSwapRunningSchema.safeParse(await answer({ ...args, dial: args.dial.under(deadline.signal) }, "/running", undefined));
    return running.success && running.data.running.some((entry) => entry.model === model && entry.state === LLAMA_SWAP_READY);
  } finally {
    deadline.dispose();
  }
}

/** The window llama-swap's own lane list states for `model`, as the list row a resolve reads, or `undefined` when the
 *  proxy names no such lane or states no window for it — a lane it has never loaded, whose window it genuinely does
 *  not know. A connection may name an alias, which the lane carries; the row takes the id the lane states for that
 *  name, which is the id the resolve looks up. Unlike {@link whileLoaded}'s pass-through, this read starts no model. */
export async function fetchProxyLane(args: DetectArgs & { readonly model: ModelId }): Promise<EndpointModel | undefined> {
  const deadline = deadlineSignal(args.dial.signal, SERVER_READ_TIMEOUT_MS, args.scheduleTimeout);
  try {
    const lanes = llamaSwapLanesSchema.safeParse(await answer({ ...args, dial: args.dial.under(deadline.signal) }, MODELS_PATH, undefined));
    if (!lanes.success) {
      return;
    }
    const lane = lanes.data.data.find((row) => row.id === args.model || row.meta?.llamaswap?.aliases?.includes(args.model) === true);
    const window = lane?.context_length ?? lane?.context_window;
    // A null under both spellings is a lane with no window to read; appending it would claim a catalog row for the
    // model that states nothing, when the honest answer is "the lane list states no window".
    if (lane === undefined || window === undefined || window === null) {
      return;
    }
    // Both branches are the proxy's own spelling of the name the connection carries: its id, or the alias it routes it by.
    const stated = lane.id === args.model ? lane.id : lane.meta?.llamaswap?.aliases?.find((alias) => alias === args.model);
    return stated === undefined ? undefined : { id: stated, contextLength: window };
  } finally {
    deadline.dispose();
  }
}
