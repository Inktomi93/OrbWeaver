import { WIRE } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
import { createWitnessLog, credentialHealthOfList, modelsDialOf } from "#backends/wire";
import type { ChatResult, GoogleChatRequest, ListModelsRequest, ModelsDial, Resolved, ScrubbedText, StructuredRequest, SummarizeRequest } from "#contract";
import { ownText } from "#contract";
import { mintCatalogDial } from "#src/contract/catalog-dial.ts";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { runGoogleChat } from "./chat.ts";
import type { GoogleBackend, GoogleBackendDeps } from "./contract.ts";
import { runGoogleEmbed, runGoogleEmbedSole, runGoogleImageEmbed, runGoogleImageEmbedSole } from "./embed.ts";
import { runGoogleGenerateImage } from "./images.ts";

export { googleBaseUrl } from "./model.ts";

// Where a listed row this reader cannot decode is reported, named by the connection's provider.
function warnOf(connection: Pick<Resolved, "providerId">, log: GoogleBackendDeps["log"]): (message: ScrubbedText) => void {
  return (message) => log.warn({ providerId: connection.providerId }, message);
}

function dialOf(req: ListModelsRequest, warn: (message: ScrubbedText) => void, fetch: typeof globalThis.fetch, now: ModelsDial["now"]): ModelsDial {
  const { connection } = req;
  return modelsDialOf({
    baseUrl: connection.baseUrl,
    secret: connection.credential.secret,
    transport: connection.transport,
    label: ownText`Google models`,
    dial: mintCatalogDial(fetch, req.signal),
    now,
    warn,
  });
}

export function createGoogleBackend(deps: GoogleBackendDeps): GoogleBackend {
  const logged = createWitnessLog();
  const normalize = imageNormalizerFor(deps.imageToPng);
  const runChatTurn = (req: GoogleChatRequest): Promise<ChatResult> => runGoogleChat(req, deps, logged);
  const sideGen = (req: SummarizeRequest<typeof WIRE.googleGenerativeAi> | StructuredRequest<typeof WIRE.googleGenerativeAi>): Promise<SummarizeResult> =>
    deps.runSideGen(req, { chatTurns: { [WIRE.googleGenerativeAi]: runChatTurn }, normalize });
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
      credentialHealthOfList(
        req,
        () => deps.fetchGoogleModels(dialOf(req, warnOf(req.connection, deps.log), deps.fetch, deps.now), req.connection.providerId),
        deps.now,
      ),
    listModels: (req) => deps.listGoogleModels(dialOf(req, warnOf(req.connection, deps.log), deps.fetch, deps.now), req.connection.providerId),
  };
}
export { planGoogleTurn } from "./chat.ts";
