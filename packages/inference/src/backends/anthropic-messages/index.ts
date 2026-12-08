// The `anthropic-messages` wire's sealed backend: a first-party API key over `@ai-sdk/anthropic`.
// Serves chat, summarize and structured, plus the credential probe and the model list, both over the catalog's
// `GET /v1/models` reader (`packages/inference/src/catalog/readers/anthropic.ts`), which the composition root injects.
// It has no agent path (the Claude Code loop belongs to the subscription wire), no embeddings and no images.

import type { Wire } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
import { resolvedScrubSet } from "#backends/http";
import { createWitnessLog, credentialHealthOfList } from "#backends/wire";
import type { AnthropicChatRequest, Backend, ChatResult, ListModelsRequest, ModelsDial, StructuredRequest, SummarizeRequest } from "#contract";
import type { AnthropicBackendDeps, AnthropicTransportDeps } from "#src/contract/anthropic-backend.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { runAnthropicChatTurn } from "./chat.ts";

export { ANTHROPIC_KEY_HEADER, anthropicBaseUrl } from "./model.ts";

const ANTHROPIC_WIRE = "anthropic-messages" satisfies Wire;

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

export function createAnthropicBackend(deps: AnthropicBackendDeps): Backend<typeof ANTHROPIC_WIRE> {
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
  const runChatTurn = (req: AnthropicChatRequest): Promise<ChatResult> => runAnthropicChatTurn(req, chatDeps);
  const sideGen = (req: SummarizeRequest<typeof ANTHROPIC_WIRE> | StructuredRequest<typeof ANTHROPIC_WIRE>): Promise<SummarizeResult> =>
    deps.runSideGen(req, {
      chatTurns: { [ANTHROPIC_WIRE]: runChatTurn },
      concurrency: req.connection.features.concurrency.summarize,
      normalize,
      log: deps.log,
      now: deps.now,
    });
  return {
    runChatTurn,
    summarize: sideGen,
    structured: sideGen,
    probe: (req) => credentialHealthOfList(req, () => deps.fetchAnthropicModels(dialOf(req), deps.fetch), deps.now),
    listModels: (req) => deps.listAnthropicModels(dialOf(req), deps.fetch, req.connection.providerId),
  };
}
export { planAnthropicTurn } from "./chat.ts";
