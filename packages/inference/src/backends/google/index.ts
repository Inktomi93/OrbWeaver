import type { SummarizeResult } from "@orb/contracts/providers";
import { resolvedScrubSet } from "#backends/http";
import { createWitnessLog, credentialHealthOfList } from "#backends/wire";
import type { ChatResult, GoogleChatRequest, ListModelsRequest, ModelsDial, Resolved, StructuredRequest, SummarizeRequest } from "#contract";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { runGoogleChat } from "./chat.ts";
import type { GoogleBackend, GoogleBackendDeps } from "./contract.ts";
import { runGoogleEmbed, runGoogleEmbedSole, runGoogleImageEmbed, runGoogleImageEmbedSole } from "./embed.ts";
import { runGoogleGenerateImage } from "./images.ts";
import { GOOGLE_WIRE } from "./options.ts";

export { googleBaseUrl } from "./model.ts";

// Where a listed row this reader cannot decode is reported, named by the connection's provider.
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

export function createGoogleBackend(deps: GoogleBackendDeps): GoogleBackend {
  const logged = createWitnessLog();
  const normalize = imageNormalizerFor(deps.imageToPng);
  const runChatTurn = (req: GoogleChatRequest): Promise<ChatResult> => runGoogleChat(req, deps, logged);
  const sideGen = (req: SummarizeRequest<typeof GOOGLE_WIRE> | StructuredRequest<typeof GOOGLE_WIRE>): Promise<SummarizeResult> =>
    deps.runSideGen(req, { chatTurns: { [GOOGLE_WIRE]: runChatTurn }, normalize });
  return {
    runChatTurn,
    summarize: sideGen,
    structured: sideGen,
    embed: (req) => runGoogleEmbed(req, deps),
    imageEmbed: (req) => runGoogleImageEmbed(req, deps),
    embedSole: (req) => runGoogleEmbedSole(req, deps),
    imageEmbedSole: (req) => runGoogleImageEmbedSole(req, deps),
    generateImage: (req) => runGoogleGenerateImage(req, deps),
    probe: (req) =>
      credentialHealthOfList(req, () => deps.fetchGoogleModels(dialOf(req, warnOf(req.connection, deps.log)), deps.fetch, req.connection.providerId), deps.now),
    listModels: (req) => deps.listGoogleModels(dialOf(req, warnOf(req.connection, deps.log)), deps.fetch, req.connection.providerId),
  };
}
export { planGoogleTurn } from "./chat.ts";
