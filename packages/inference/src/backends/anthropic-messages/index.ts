// The `anthropic-messages` wire's sealed backend: a first-party API key over `@ai-sdk/anthropic`.
// Serves chat / summarize / structured + the credential probe and the model list (`GET /v1/models`). No
// agent path (the Claude Code loop needs the runtime — the subscription wire's), no embeddings, no images.

import type { ModelCatalogEntry, ModelListing, ProviderId, Wire } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
import { z } from "zod";
import type {
  AnthropicChatRequest,
  ChatRequest,
  ChatResult,
  ListModelsRequest,
  ModelsDial,
  ProviderBackend,
  StructuredRequest,
  SummarizeRequest,
} from "#contract";
import { ProviderError } from "#contract";
import type { AnthropicBackendDeps, AnthropicTransportDeps } from "#src/contract/anthropic-backend.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { fetchJson } from "../http/fetch-json.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { MODELS_PATH } from "../http/wire-literals.ts";
import { bareCatalogEntry, credentialHealthOfList, failedListing, listEnvelopeOf, listingOf } from "../wire/model-listing.ts";
import { createWitnessLog } from "../wire/unmodelled-witness.ts";
import { runAnthropicChatTurn } from "./chat.ts";
import { anthropicBaseUrl } from "./model.ts";

const API_KEY_HEADER = "x-api-key";
const VERSION_HEADER = "anthropic-version";
const API_VERSION = "2023-06-01";
/** Side-generation items in flight when the row states no `features.concurrency.summarize`. */
const DEFAULT_CONCURRENCY = 4;
const ANTHROPIC_WIRE: Wire = "anthropic-messages";

const modelsSchema = z.looseObject({ data: z.array(z.looseObject({ id: z.string(), display_name: z.string().optional() })) });

function isAnthropicChatRequest(req: ChatRequest): req is AnthropicChatRequest {
  return req.api === "anthropic-messages";
}

function headersOf(secret: string | null): Record<string, string> {
  return { [VERSION_HEADER]: API_VERSION, ...(secret !== null && secret.length > 0 ? { [API_KEY_HEADER]: secret } : {}) };
}

function dialOf(req: ListModelsRequest): ModelsDial {
  const { connection } = req;
  return {
    baseUrl: connection.baseUrl,
    secret: connection.credential.secret,
    secrets: resolvedScrubSet(connection),
    label: `${connection.providerId} models`,
    signal: req.signal,
  };
}

export async function fetchAnthropicModels(dial: ModelsDial, fetchImpl: typeof fetch): Promise<ModelCatalogEntry[]> {
  const result = await fetchJson({
    fetch: fetchImpl,
    url: `${anthropicBaseUrl(dial, dial.label)}${MODELS_PATH}`,
    headers: headersOf(dial.secret),
    secrets: dial.secrets,
    label: dial.label,
    wire: "anthropic-messages",
    signal: dial.signal,
  });
  return listEnvelopeOf(modelsSchema, result.json, dial.label).data.map((row) => bareCatalogEntry({ id: row.id, name: row.display_name }));
}

/** The model list for one dial, a saved row's or a draft's (`catalog/listing.ts`). */
export async function listAnthropicModels(dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId): Promise<ModelListing> {
  try {
    return listingOf(await fetchAnthropicModels(dial, fetchImpl), { route: { provider, wire: ANTHROPIC_WIRE }, label: dial.label, warn: dial.warn });
  } catch (err) {
    // A catalog read failure is not a generation failure: the model pane reads `{ listed: false, reason }`,
    // and an explicit model still runs.
    return failedListing(err, dial.secrets);
  }
}

export function createAnthropicBackend(deps: AnthropicBackendDeps): ProviderBackend {
  const normalize: NormalizeImageBytes = imageNormalizerFor(deps.imageToPng);
  const transport: AnthropicTransportDeps = {
    fetch: deps.fetch,
    ids: deps.ids,
    ...(deps.captureWire !== undefined ? { captureWire: deps.captureWire } : {}),
    ...(deps.captureWireScope !== undefined ? { captureWireScope: deps.captureWireScope } : {}),
    ...(deps.captureWireReply !== undefined ? { captureWireReply: deps.captureWireReply } : {}),
  };
  const chatDeps = {
    now: deps.now,
    random: deps.random,
    scheduleTimeout: deps.scheduleTimeout,
    log: deps.log,
    addSpanEvent: deps.addSpanEvent,
    transport,
    loggedWitnesses: createWitnessLog(),
    routePricing: deps.routePricing,
  };
  const runChatTurn = (req: ChatRequest): Promise<ChatResult> => {
    if (!isAnthropicChatRequest(req)) {
      return Promise.reject(new ProviderError({ kind: "invalid", retryable: false, message: `anthropic-messages backend received api="${req.api}"` }));
    }
    return runAnthropicChatTurn(req, chatDeps);
  };
  const sideGen = (req: SummarizeRequest | StructuredRequest): Promise<SummarizeResult> =>
    deps.runSideGen(req, {
      runChatTurn,
      concurrency: req.connection.features.concurrency?.summarize ?? DEFAULT_CONCURRENCY,
      normalize,
      log: deps.log,
      now: deps.now,
    });
  return {
    wire: ANTHROPIC_WIRE,
    runChatTurn,
    summarize: sideGen,
    structured: sideGen,
    probe: (req) => credentialHealthOfList(req, () => fetchAnthropicModels(dialOf(req), deps.fetch), deps.now),
    listModels: (req) => listAnthropicModels(dialOf(req), deps.fetch, req.connection.providerId),
  };
}
