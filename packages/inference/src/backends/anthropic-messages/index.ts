// The `anthropic-messages` wire's sealed backend: a first-party API key over `@ai-sdk/anthropic`.
// Serves chat / summarize / structured + the credential probe and the model list, both over the catalog's
// `GET /v1/models` reader (`catalog/anthropic.ts`), which the composition root injects. No
// agent path (the Claude Code loop needs the runtime — the subscription wire's), no embeddings, no images.

import type { Wire } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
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
import { resolvedScrubSet } from "../http/sanitize.ts";
import { credentialHealthOfList } from "../wire/model-listing.ts";
import { createWitnessLog } from "../wire/unmodelled-witness.ts";
import { runAnthropicChatTurn } from "./chat.ts";

// Never applied: the folded features always carry the wire default's summarize cap (`WIRE_DEFAULT_FEATURES`), so a
// row that states none runs at that cap. The fallback only satisfies the optional type.
const DEFAULT_CONCURRENCY = 4;
const ANTHROPIC_WIRE: Wire = "anthropic-messages";

function isAnthropicChatRequest(req: ChatRequest): req is AnthropicChatRequest {
  return req.api === "anthropic-messages";
}

function dialOf(req: ListModelsRequest): ModelsDial {
  const { connection } = req;
  return {
    baseUrl: connection.baseUrl,
    secret: connection.credential.secret,
    secrets: resolvedScrubSet(connection),
    label: `${connection.providerId} models`,
    signal: req.signal,
    headers: connection.transport?.headers,
  };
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
    probe: (req) => credentialHealthOfList(req, () => deps.fetchAnthropicModels(dialOf(req), deps.fetch), deps.now),
    listModels: (req) => deps.listAnthropicModels(dialOf(req), deps.fetch, req.connection.providerId),
  };
}
