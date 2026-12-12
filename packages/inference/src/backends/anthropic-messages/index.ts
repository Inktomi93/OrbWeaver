// The `anthropic-messages` wire's sealed backend: a first-party API key over `@ai-sdk/anthropic`.
// Serves chat, summarize and structured, plus the credential probe and the model list, both over the catalog's
// `GET /v1/models` reader (`packages/inference/src/catalog/readers/anthropic.ts`), which the composition root injects.
// It has no agent path (the Claude Code loop belongs to the subscription wire), no embeddings and no images.

import { WIRE } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
import { createWitnessLog, credentialHealthOfList, modelsDialOf } from "#backends/wire";
import type { AnthropicChatRequest, Backend, ChatResult, ListModelsRequest, ModelsDial, StructuredRequest, SummarizeRequest } from "#contract";
import { ownText } from "#contract";
import { mintCatalogDial } from "#src/contract/catalog-dial.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { runAnthropicChatTurn } from "./chat.ts";
import type { AnthropicBackendDeps, AnthropicTransportDeps } from "./contract.ts";

export { ANTHROPIC_KEY_HEADER, anthropicBaseUrl } from "./model.ts";

function dialOf(req: ListModelsRequest, fetch: typeof globalThis.fetch, now: ModelsDial["now"]): ModelsDial {
  const { connection } = req;
  return modelsDialOf({
    baseUrl: connection.baseUrl,
    secret: connection.credential.secret,
    transport: connection.transport,
    label: ownText`${connection.providerId} models`,
    dial: mintCatalogDial(fetch, req.signal),
    now,
  });
}

export function createAnthropicBackend(deps: AnthropicBackendDeps): Backend<typeof WIRE.anthropicMessages> {
  const normalize: NormalizeImageBytes = imageNormalizerFor(deps.imageToPng);
  const transport: AnthropicTransportDeps = {
    fetch: deps.fetch,
    now: deps.now,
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
  const sideGen = (req: SummarizeRequest<typeof WIRE.anthropicMessages> | StructuredRequest<typeof WIRE.anthropicMessages>): Promise<SummarizeResult> =>
    deps.runSideGen(req, { chatTurns: { [WIRE.anthropicMessages]: runChatTurn }, normalize });
  return {
    runChatTurn,
    summarize: sideGen,
    structured: sideGen,
    probe: (req) => credentialHealthOfList(req, () => deps.fetchAnthropicModels(dialOf(req, deps.fetch, deps.now)), deps.now),
    listModels: (req) => deps.listAnthropicModels(dialOf(req, deps.fetch, deps.now), req.connection.providerId),
  };
}
export { planAnthropicTurn } from "./chat.ts";
