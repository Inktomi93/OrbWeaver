// Every execution re-checks current funding and credential authority without changing its pinned model/config.
// Provider failures strike only the credential this execution used; cancellation and passenger failures preserve
// the original error. The executor never selects a connection or follows a changed binding.

import { credentialExecutionEvidenceOf } from "@orb/contracts/credentials";
import type { BeginEmbeddingAccounting, EmbeddingAccounting, EmbeddingCallTask } from "@orb/contracts/embeddings";
import type { Task } from "@orb/contracts/inference";
import { canFund } from "@orb/contracts/inference";
import type { EmbedResult, ImageEmbedResult, SoleEmbedResult, SoleImageEmbedResult, SummarizeResult } from "@orb/contracts/providers";
import { causeChain } from "@orb/kit/error-message";
import { judgesTheKey, NO_PROVIDER_SECRETS, scrubbedCause } from "#backends/http";
import { ownText } from "#contract";
import { runTask } from "../backends/dispatch.ts";
import type { BackendRegistry, ProviderExecutor, ReadOwnedExecutionConnection } from "../contract/backend.ts";
import type { ChatRequest, ChatResult } from "../contract/chat.ts";
import { carriesHistory } from "../contract/chat.ts";
import type { ProviderErrorKind } from "../contract/errors.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf } from "../contract/resolved.ts";
import type { InferenceDeps, SpanFn } from "../contract/runtime.ts";
import { HIDDEN_DISPLAY } from "../plan/reasoning.ts";
import { withServerParamsOf } from "../plan/server-params.ts";
import { routedChatRequest } from "../route/index.ts";
import { fitAttachmentsToRoute } from "./attachment-fit.ts";
import type { DocumentUploads } from "./document-upload.ts";
import { unavailableRefusal } from "./role-clients.ts";
import { sideGenWithWords, wordWarningsOf } from "./words.ts";

// The tool-count ceiling (`GenerationCapability.maxToolDefinitions`) a chat turn is refused past, naming both
// counts. A vendor answers a 400 for the whole `tools` array, so the guard is the difference between a named refusal
// and a turn that was paid for and sent. Refused rather than trimmed: unlike a stop list, dropping a definition
// changes what the model can call. Null when the turn is inside the ceiling, or the route states none.
function toolCeilingRefusal(req: ChatRequest): ProviderError | null {
  // A session runtime's arm carries a tool SERVER rather than a declarations array, so a count is not its shape.
  if (!carriesHistory(req)) {
    return null;
  }
  const ceiling = generationOf(req.connection).maxToolDefinitions;
  const carried = req.tools?.length ?? 0;
  if (ceiling === undefined || carried <= ceiling) {
    return null;
  }
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`this model accepts at most ${ceiling} tool definitions, and the turn carries ${carried}: offer fewer tools`,
  });
}

// A hidden display is a promise to the user, and the wire's own hide (OpenRouter `reasoning.exclude`) is ignored by
// some upstream models, so the executor holds it for every route: no reasoning delta leaves the turn and no reasoning
// text is stored. A part that carries the vendor's replay provenance keeps it with its text blanked, because a tool loop
// hands that provenance back; a bare text part has nothing to replay and goes.
function hidingReasoning(req: ChatRequest): ChatRequest {
  const { onDelta } = req;
  if (req.params.thinkingDisplay !== HIDDEN_DISPLAY || onDelta === undefined) {
    return req;
  }
  return { ...req, onDelta: (delta) => (delta.kind === "reasoning" ? undefined : onDelta(delta)) };
}

function withoutReasoningText(req: ChatRequest, result: ChatResult): ChatResult {
  if (req.params.thinkingDisplay !== HIDDEN_DISPLAY) {
    return result;
  }
  return {
    ...result,
    reasoning: "",
    reasoningParts: result.reasoningParts?.flatMap((part) => (part.meta === undefined ? [] : [{ ...part, text: "" }])),
  };
}

async function accounted<T>(accounting: EmbeddingAccounting, run: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await run();
    // A queued ledger write has no awaiter; a billed batch's failed write fails the call here, as an awaited one would.
    await accounting.drain();
  } catch (error) {
    try {
      await accounting.finish(false);
    } catch (accountingError) {
      // biome-ignore lint/style/useErrorCause: AggregateError takes options in its third argument; both failures remain in errors and the original execution is the cause.
      throw new AggregateError([error, accountingError], "Embedding execution and accounting settlement failed", { cause: error });
    }
    throw error;
  }
  await accounting.finish(true);
  return result;
}

function providerFailureOf(err: unknown): ProviderError | null {
  for (const link of causeChain(err)) {
    if (link instanceof ProviderError) {
      return link;
    }
    if (!(link instanceof Error)) {
      break;
    }
  }
  return null;
}

// Every carried field rides forward: a batch's finished items are billed, and its caller re-sends only the rest.
function refusalOf(failure: ProviderError): ProviderError {
  return new ProviderError({ ...failure.carried(), kind: "invalid", retryable: false, message: failure.message, cause: failure });
}

// The answers a request naming a file id the server does not know comes back with: a refused body or a missing resource.
const REFUSED_REQUEST_KINDS: ReadonlySet<ProviderErrorKind> = new Set<ProviderErrorKind>(["invalid", "model_unavailable"]);

function isRefusedRequest(err: unknown): boolean {
  return err instanceof ProviderError && REFUSED_REQUEST_KINDS.has(err.kind);
}

export function createProviderExecutor(args: {
  readonly registry: BackendRegistry;
  readonly span: SpanFn;
  readonly beginEmbeddingAccounting: BeginEmbeddingAccounting;
  readonly readOwnedConnection: ReadOwnedExecutionConnection;
  readonly resolveCredential: InferenceDeps["resolveCredential"];
  readonly log: InferenceDeps["log"];
  readonly onAuthFailed?: InferenceDeps["onAuthFailed"];
  readonly documents: DocumentUploads;
  readonly readWordLists: InferenceDeps["readWordLists"];
  readonly now: InferenceDeps["now"];
}): ProviderExecutor {
  const { registry, span, beginEmbeddingAccounting } = args;
  const begin = (connection: Resolved, task: EmbeddingCallTask): EmbeddingAccounting =>
    beginEmbeddingAccounting({
      ownerId: connection.ownerId,
      connectionId: connection.connectionId,
      providerId: connection.providerId,
      model: connection.model,
      wire: connection.wire,
      task,
    });

  // SECURITY: the one strike decision for every task. A 403 on a row whose 403 judges nothing (a model off the plan, a
  // cooldown) never strikes the key and fails as a refusal in the service's words, since `auth_failed` would also tell
  // the user the key was rejected. A settled caller-owned cancellation is not evidence against the key either.
  const settleFailure = async (connection: Resolved, task: Task, signal: AbortSignal, err: unknown): Promise<never> => {
    const failure = providerFailureOf(err);
    if (failure === null || signal.aborted) {
      throw err;
    }
    if (!judgesTheKey(failure, connection.features.forbiddenIsNotCredentialVerdict === true)) {
      throw failure.kind === "auth_failed" ? refusalOf(failure) : err;
    }
    if (args.onAuthFailed !== undefined) {
      try {
        await args.onAuthFailed({
          ownerId: connection.ownerId,
          ...credentialExecutionEvidenceOf(connection.credential),
          errorKind: failure.kind,
          errorMessage: failure.message,
        });
      } catch (strikeErr) {
        args.log.warn(
          { task, err: scrubbedCause(strikeErr, NO_PROVIDER_SECRETS) },
          "inference: the credential strike-out failed (the call's own error is unaffected)",
        );
      }
    }
    throw err;
  };

  // The request is re-addressed by its own connection, refreshed: nothing else of the request changes.
  const execute = async <R extends { readonly connection: Resolved; readonly signal: AbortSignal }, Result>(
    req: R,
    run: (req: R) => Promise<Result>,
  ): Promise<Result> => {
    const captured = req.connection;
    const { task } = captured;
    const current = await args.readOwnedConnection(captured.connectionId, captured.ownerId);
    if (!canFund(current, task)) {
      throw unavailableRefusal(task, "background-refused");
    }
    if (current.providerId !== captured.providerId || current.credentialId !== captured.credential.credentialId) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: ownText`the connection's credential authority changed before execution — resolve it again`,
      });
    }
    const credential = await args.resolveCredential({
      ownerId: captured.ownerId,
      providerId: captured.providerId,
      credentialId: captured.credential.credentialId,
    });
    const refreshed: R = { ...req, connection: { ...captured, allowBackground: current.allowBackground, credential } };
    try {
      return await run(refreshed);
    } catch (err) {
      return await settleFailure(refreshed.connection, task, req.signal, err);
    }
  };

  // A side generation's result has no events, so the drops its word lists name are logged where an operator reads them.
  const sideGenWords = async <R extends Parameters<typeof sideGenWithWords>[1]>(asked: R): Promise<R> => {
    const { req, warnings } = await sideGenWithWords(args.readWordLists, asked);
    for (const warning of warnings) {
      args.log.info({ task: req.connection.task, warning }, "inference: a side generation dropped a word list");
    }
    return req;
  };

  return {
    runChatTurn: async (asked): Promise<ChatResult> => {
      // The route and the tool ceiling are decided here, not at the projection: `toChatRequest` is one of several
      // callers that build a `ChatRequest`, and one that assembles its own would skip the route choice or learn the
      // ceiling from a 400. The attachments are fitted to the chosen route, which can take less than the leading route
      // the caller admitted them for. The declared parameters join the extras first, so whichever route is chosen
      // carries them.
      // The word lists expanded once, before the caller asked its turn route, so the selector weighs the knobs they
      // became, as the door did; the turn sends the drops that expansion named.
      const req = hidingReasoning(fitAttachmentsToRoute(routedChatRequest(withServerParamsOf(asked))));
      const refusal = toolCeilingRefusal(req);
      if (refusal !== null) {
        throw refusal;
      }
      req.onRouteChosen?.(req.connection);
      // A document the server reads only by upload goes up here, on the resolved key, so a failed upload judges that
      // key as the turn's own call would.
      const result = await execute(req, async (refreshed) => {
        const sent = await args.documents.attach(refreshed);
        try {
          return await runTask({
            span,
            registry,
            task: "chat",
            method: "runChatTurn",
            signal: sent.request.signal,
            req: sent.request,
          });
        } catch (err) {
          // A refused request that reused a stored id the server no longer knows is sent once more with fresh uploads.
          // The second send has no recovery of its own, so a server that keeps refusing fails the turn.
          if (!(isRefusedRequest(err) && (await args.documents.forgetUnknown(sent.request, sent.reused)))) {
            throw err;
          }
          const resent = await args.documents.attach(refreshed);
          return await runTask({
            span,
            registry,
            task: "chat",
            method: "runChatTurn",
            signal: resent.request.signal,
            req: resent.request,
          });
        }
      });
      const at = args.now();
      const listed = wordWarningsOf(asked.params).map((warning) => ({ kind: "warning" as const, at, ...warning }));
      return withoutReasoningText(req, listed.length === 0 ? result : { ...result, events: [...listed, ...result.events] });
    },
    embed: (req): Promise<EmbedResult> =>
      execute(req, (refreshed) => {
        const embeddingAccounting = begin(refreshed.connection, "embed");
        return accounted(embeddingAccounting, () =>
          runTask({
            span,
            registry,
            task: "embed",
            method: "embed",
            signal: req.signal,
            req: { ...refreshed, embeddingAccounting },
          }),
        );
      }),
    embedSole: (req): Promise<SoleEmbedResult> =>
      execute(req, (refreshed) => {
        const embeddingAccounting = begin(refreshed.connection, "embed");
        return accounted(embeddingAccounting, () =>
          runTask({
            span,
            registry,
            task: "embed",
            method: "embedSole",
            signal: req.signal,
            req: { ...refreshed, embeddingAccounting },
          }),
        );
      }),
    rerank: (req) =>
      execute(req, (refreshed) => {
        const embeddingAccounting = begin(refreshed.connection, "rerank");
        return accounted(embeddingAccounting, () =>
          runTask({
            span,
            registry,
            task: "rerank",
            method: "rerank",
            signal: req.signal,
            req: { ...refreshed, embeddingAccounting },
          }),
        );
      }),
    imageEmbed: (req): Promise<ImageEmbedResult> =>
      execute(req, (refreshed) => {
        const embeddingAccounting = begin(refreshed.connection, "imageEmbed");
        return accounted(embeddingAccounting, () =>
          runTask({
            span,
            registry,
            task: "imageEmbed",
            method: "imageEmbed",
            signal: req.signal,
            req: { ...refreshed, embeddingAccounting },
          }),
        );
      }),
    imageEmbedSole: (req): Promise<SoleImageEmbedResult> =>
      execute(req, (refreshed) => {
        const embeddingAccounting = begin(refreshed.connection, "imageEmbed");
        return accounted(embeddingAccounting, () =>
          runTask({
            span,
            registry,
            task: "imageEmbed",
            method: "imageEmbedSole",
            signal: req.signal,
            req: { ...refreshed, embeddingAccounting },
          }),
        );
      }),
    summarize: async (asked): Promise<SummarizeResult> => {
      const req = await sideGenWords(asked);
      return await execute(req, (refreshed) => runTask({ span, registry, task: "summarize", method: "summarize", signal: req.signal, req: refreshed }));
    },
    structured: async (asked): Promise<SummarizeResult> => {
      const req = await sideGenWords(asked);
      return await execute(req, (refreshed) => runTask({ span, registry, task: "structured", method: "structured", signal: req.signal, req: refreshed }));
    },
    generateImage: (req) =>
      execute(req, (refreshed) => runTask({ span, registry, task: "generateImage", method: "generateImage", signal: req.signal, req: refreshed })),
  };
}
