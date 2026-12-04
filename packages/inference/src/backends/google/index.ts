import type { CredentialHealth } from "@orb/contracts/credentials";
import { fetchGoogleModels, listGoogleModels } from "#catalog";
import type {
  ChatRequest,
  ChatResult,
  DiagnosticRequestCommon,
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
import { runSideGen } from "#roles";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { createImageNormalizer, passthroughImageNormalizer } from "../wire/image-normalize.ts";
import { scrubbedReason } from "../wire/model-listing.ts";
import { createWitnessLog } from "../wire/unmodelled-witness.ts";
import { runGoogleChat } from "./chat.ts";
import { runGoogleEmbed, runGoogleImageEmbed } from "./embed.ts";
import { runGoogleGenerateImage } from "./images.ts";

const AUTH_FAILURE = /\b401\b|\b403\b|unauthor|forbidden|api.key.not.valid/iu;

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

async function probe(req: DiagnosticRequestCommon, deps: GoogleBackendDeps): Promise<CredentialHealth> {
  const checkedAt = deps.now();
  try {
    await fetchGoogleModels(dialOf(req, warnOf(req.connection, deps.log)), deps.fetch);
    return { status: "ok", checkedAt };
  } catch (err) {
    const reason = scrubbedReason(err, resolvedScrubSet(req.connection));
    return { status: AUTH_FAILURE.test(reason) ? "revoked" : "unreachable", checkedAt, reason };
  }
}

function isGoogleRequest(req: ChatRequest): req is GoogleChatRequest {
  return req.api === "google-generative-ai";
}

export function createGoogleBackend(deps: GoogleBackendDeps): GoogleBackend {
  const logged = createWitnessLog();
  const normalize = deps.imageToPng === undefined ? passthroughImageNormalizer : createImageNormalizer(deps.imageToPng);
  const runChatTurn = (req: ChatRequest): Promise<ChatResult> => {
    if (!isGoogleRequest(req)) {
      return Promise.reject(new ProviderError({ kind: "invalid", retryable: false, message: `Google backend received api=${req.api}` }));
    }
    return runGoogleChat(req, deps, logged);
  };
  const sideGen = (req: SummarizeRequest | StructuredRequest): ReturnType<typeof runSideGen> =>
    runSideGen(req, { runChatTurn, concurrency: req.connection.features.concurrency?.summarize ?? 1, normalize, log: deps.log, now: deps.now });
  return {
    wire: "google-generative-ai",
    runChatTurn,
    summarize: sideGen,
    structured: sideGen,
    embed: (req) => runGoogleEmbed(req, deps),
    imageEmbed: (req) => runGoogleImageEmbed(req, deps),
    generateImage: (req) => runGoogleGenerateImage(req, deps),
    probe: (req) => probe(req, deps),
    listModels: (req) => listGoogleModels(dialOf(req, warnOf(req.connection, deps.log)), deps.fetch),
  };
}
