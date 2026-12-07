import type { SummarizeResult } from "@orb/contracts/providers";
import { resolvedScrubSet } from "#backends/http";
import { createWitnessLog, credentialHealthOfList } from "#backends/wire";
import type {
  ChatRequest,
  ChatResult,
  GoogleBackend,
  GoogleBackendDeps,
  GoogleChatRequest,
  ListModelsRequest,
  ModelsDial,
  Resolved,
  StructuredRequest,
  SummarizeRequest,
} from "#contract";
import { ProviderError } from "#contract";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { runGoogleChat } from "./chat.ts";
import { runGoogleEmbed, runGoogleImageEmbed } from "./embed.ts";
import { runGoogleGenerateImage } from "./images.ts";
import { GOOGLE_WIRE } from "./options.ts";

export { googleBaseUrl, googleModelId } from "./model.ts";

/** Where a listed row this reader cannot decode is reported, named by the connection's provider. */
function warnOf(connection: Pick<Resolved, "providerId">, log: GoogleBackendDeps["log"]): (message: string) => void {
  return (message) => log.warn({ providerId: connection.providerId }, message);
}

function dialOf(req: ListModelsRequest, warn: (message: string) => void): ModelsDial {
  return {
    baseUrl: req.connection.baseUrl,
    secret: req.connection.credential.secret,
    secrets: resolvedScrubSet(req.connection),
    label: "Google models",
    signal: req.signal,
    warn,
  };
}

function isGoogleRequest(req: ChatRequest): req is GoogleChatRequest {
  return req.api === GOOGLE_WIRE;
}

export function createGoogleBackend(deps: GoogleBackendDeps): GoogleBackend {
  const logged = createWitnessLog();
  const normalize = imageNormalizerFor(deps.imageToPng);
  const runChatTurn = (req: ChatRequest): Promise<ChatResult> => {
    if (!isGoogleRequest(req)) {
      return Promise.reject(new ProviderError({ kind: "invalid", retryable: false, message: `Google backend received api=${req.api}` }));
    }
    return runGoogleChat(req, deps, logged);
  };
  const sideGen = (req: SummarizeRequest | StructuredRequest): Promise<SummarizeResult> =>
    deps.runSideGen(req, { runChatTurn, concurrency: req.connection.features.concurrency.summarize, normalize, log: deps.log, now: deps.now });
  return {
    wire: GOOGLE_WIRE,
    runChatTurn,
    summarize: sideGen,
    structured: sideGen,
    embed: (req) => runGoogleEmbed(req, deps),
    imageEmbed: (req) => runGoogleImageEmbed(req, deps),
    generateImage: (req) => runGoogleGenerateImage(req, deps),
    probe: (req) =>
      credentialHealthOfList(req, () => deps.fetchGoogleModels(dialOf(req, warnOf(req.connection, deps.log)), deps.fetch, req.connection.providerId), deps.now),
    listModels: (req) => deps.listGoogleModels(dialOf(req, warnOf(req.connection, deps.log)), deps.fetch, req.connection.providerId),
  };
}
