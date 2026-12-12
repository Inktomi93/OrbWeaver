// The `openai-compat` wire's sealed backend: one backend, two transports (`openai-compatible` and `openrouter`) and two
// chat protocols (`/chat/completions` in `chat.ts`, `/responses` in `responses.ts`), everything else data. It serves
// the tasks `WIRE_DEFS["openai-compat"].serves` lists and the diagnostics. Nothing here names a provider: the row's
// `features`, `extras` and `transport` are the whole configuration.

import type { WireApi } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
import { resolvedScrubSet, scrubbedText } from "#backends/http";
import { createWitnessLog } from "#backends/wire";
import type { ChatRequestOnApi, ChatResult, OpenAiCompatChatRequest, StructuredRequest, SummarizeRequest } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { DiagnosticRequest } from "#src/contract/diagnostics.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { runOpenAiCompatChatTurn } from "./chat.ts";
import type { OpenAiCompatBackend, OpenAiCompatBackendDeps, OpenAiCompatChatDeps, ReachabilityProber, TransportDeps } from "./contract.ts";
import { accountCredits, inspectOpenAiCompatEndpoint, probeOpenAiCompat } from "./diagnostics.ts";
import { runOpenAiCompatEmbed, runOpenAiCompatEmbedSole } from "./embed.ts";
import { runOpenAiCompatImageEmbed, runOpenAiCompatImageEmbedSole } from "./image-embed.ts";
import { runOpenAiCompatGenerateImage } from "./images.ts";
import { withNativePhraseBan } from "./phrase-ban.ts";
import { createReachabilityProber } from "./reachability.ts";
import { runOpenAiCompatRerank } from "./rerank.ts";
import { runOpenAiCompatResponsesTurn } from "./responses.ts";
import { createTokenLexicon } from "./tokens.ts";

type OpenAiCompatApi = WireApi<typeof WIRE.openaiCompat>;

// The runner of each protocol this wire speaks, keyed by the connection's api; each takes only its own protocol's turn.
const CHAT_RUNNERS: { readonly [A in OpenAiCompatApi]: (req: ChatRequestOnApi<A>, deps: OpenAiCompatChatDeps) => Promise<ChatResult> } = {
  // The native phrase ban wraps the chat-completions turn alone: it needs the trailing-row continuation this protocol has.
  "chat-completions": withNativePhraseBan(runOpenAiCompatChatTurn),
  responses: runOpenAiCompatResponsesTurn,
};

// The turn on the runner of its own connection's protocol.
function runOnApi<A extends OpenAiCompatApi>(req: ChatRequestOnApi<A>, deps: OpenAiCompatChatDeps): Promise<ChatResult> {
  const api: A = req.connection.api;
  return CHAT_RUNNERS[api](req, deps);
}

// What a task carries that the wake reads: its row and its cancel.
type WakeRequest = Pick<DiagnosticRequest<typeof WIRE.openaiCompat>, "connection" | "signal">;

// A row whose folded features name a sleep pair is woken before any task reaches it: the availability read calls a
// sleeping server available because the task wakes it. A row without the pair sends as it is.
function wakeBeforeSend(reachability: ReachabilityProber): (req: WakeRequest) => Promise<void> {
  return async ({ connection, signal }) => {
    const sleep = connection.features.sleep;
    if (sleep === undefined) {
      return;
    }
    const target = {
      connectionId: connection.connectionId,
      baseUrl: connection.baseUrl,
      secret: connection.credential.secret,
      headers: connection.transport?.headers,
      secrets: resolvedScrubSet(connection),
      sleep,
    };
    if (!(await reachability.asleep(target, signal))) {
      return;
    }
    if (!(await reachability.wake(target, signal))) {
      throw new ProviderError({
        kind: "model_unavailable",
        retryable: true,
        message: ownText`the server at ${scrubbedText(connection.baseUrl, target.secrets)} was asleep and did not wake in time`,
        model: connection.model,
      });
    }
  };
}

// A task runner that wakes the row's server first.
function woken<R extends WakeRequest, T>(awake: (req: WakeRequest) => Promise<void>, run: (req: R) => Promise<T>): (req: R) => Promise<T> {
  return async (req) => {
    await awake(req);
    return await run(req);
  };
}

export function createOpenAiCompatBackend(deps: OpenAiCompatBackendDeps): OpenAiCompatBackend {
  const normalize: NormalizeImageBytes = imageNormalizerFor(deps.imageToPng);
  const transport: TransportDeps = {
    fetch: deps.fetch,
    now: deps.now,
    app: deps.app,
    ...(deps.captureWire !== undefined ? { captureWire: deps.captureWire } : {}),
    ...(deps.captureWireScope !== undefined ? { captureWireScope: deps.captureWireScope } : {}),
    ...(deps.captureWireReply !== undefined ? { captureWireReply: deps.captureWireReply } : {}),
  };
  const tokens = createTokenLexicon({ fetch: deps.fetch, scheduleTimeout: deps.scheduleTimeout, now: deps.now, snapshotStore: deps.snapshotStore });
  const chatDeps = {
    now: deps.now,
    random: deps.random,
    ids: deps.ids,
    scheduleTimeout: deps.scheduleTimeout,
    log: deps.log,
    addSpanEvent: deps.addSpanEvent,
    transport,
    tokens,
    loggedWitnesses: createWitnessLog(),
  };
  const diagnostics = { fetch: deps.fetch, now: deps.now };
  const reachability = createReachabilityProber({ fetch: deps.fetch, now: deps.now, scheduleTimeout: deps.scheduleTimeout });
  const awake = wakeBeforeSend(reachability);
  const chatTurn = (req: OpenAiCompatChatRequest): Promise<ChatResult> => runOnApi(req, chatDeps);
  // The server is woken once per batch; each item is a chat turn on it.
  const sideGen = (req: SummarizeRequest<typeof WIRE.openaiCompat> | StructuredRequest<typeof WIRE.openaiCompat>): Promise<SummarizeResult> =>
    deps.runSideGen(req, { chatTurns: { [WIRE.openaiCompat]: chatTurn }, normalize });
  return {
    reachability,
    tokens,
    backend: {
      runChatTurn: async (req): Promise<ChatResult> => {
        await awake(req);
        return await chatTurn(req);
      },
      embed: woken(awake, (req) => runOpenAiCompatEmbed(req, { log: deps.log, transport, scheduleTimeout: deps.scheduleTimeout, now: deps.now })),
      embedSole: woken(awake, (req) => runOpenAiCompatEmbedSole(req, { log: deps.log, transport, scheduleTimeout: deps.scheduleTimeout, now: deps.now })),
      rerank: woken(awake, (req) => runOpenAiCompatRerank(req, { scheduleTimeout: deps.scheduleTimeout, transport, normalize, log: deps.log, now: deps.now })),
      imageEmbed: woken(awake, (req) =>
        runOpenAiCompatImageEmbed(req, { scheduleTimeout: deps.scheduleTimeout, transport, normalize, now: deps.now, log: deps.log }),
      ),
      imageEmbedSole: woken(awake, (req) =>
        runOpenAiCompatImageEmbedSole(req, { scheduleTimeout: deps.scheduleTimeout, transport, normalize, now: deps.now, log: deps.log }),
      ),
      summarize: woken(awake, sideGen),
      structured: woken(awake, sideGen),
      generateImage: woken(awake, (req) => runOpenAiCompatGenerateImage(req, { scheduleTimeout: deps.scheduleTimeout, now: deps.now, transport, normalize })),
      probe: (req) => probeOpenAiCompat(req, diagnostics),
      accountCredits: (req) => accountCredits(req, diagnostics),
      inspect: woken(awake, (req) =>
        inspectOpenAiCompatEndpoint(req, { fetch: deps.fetch, now: deps.now, app: deps.app, scheduleTimeout: deps.scheduleTimeout }),
      ),
    },
  };
}
export { planChatCompletionsTurn } from "./chat.ts";
export type { OpenAiCompatBackend } from "./contract.ts";
export { transportFactsOf } from "./model.ts";
export { wordStatusOf } from "./phrase-ban.ts";
export { planResponsesTurn } from "./responses.ts";
export type { ProxyReadiness } from "./tokenize-copy.ts";
export { proxySilentLine, TOKENIZER_GATE_REASONS } from "./tokenize-copy.ts";
export { measureTokensFor, tokenTargetOf } from "./tokens.ts";
