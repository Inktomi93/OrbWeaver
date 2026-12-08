// Every execution re-checks current funding and credential authority without changing its pinned model/config.
// Provider failures strike only the credential this execution used; cancellation and passenger failures preserve
// the original error. The executor never selects a connection or follows a changed binding.

import { credentialExecutionEvidenceOf } from "@orb/contracts/credentials";
import type { BeginEmbeddingAccounting, EmbeddingAccounting, EmbeddingCallTask } from "@orb/contracts/embeddings";
import type { Task } from "@orb/contracts/inference";
import { canFund } from "@orb/contracts/inference";
import type { EmbedResult, ImageEmbedResult } from "@orb/contracts/providers";
import { judgesTheKey } from "#backends/http";
import { runTask } from "../backends/dispatch.ts";
import type { BackendRegistry, ProviderExecutor, ReadOwnedExecutionConnection } from "../contract/backend.ts";
import type { ChatRequest, ChatResult } from "../contract/chat.ts";
import { carriesHistory } from "../contract/chat.ts";
import type { ProviderErrorKind } from "../contract/errors.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf } from "../contract/resolved.ts";
import type { InferenceDeps, SpanFn } from "../contract/runtime.ts";
import { withServerParamsOf } from "../plan/server-params.ts";
import { routedChatRequest } from "../route/index.ts";
import { fitAttachmentsToRoute } from "./attachment-fit.ts";
import type { DocumentUploads } from "./document-upload.ts";
import { unavailableRefusal } from "./role-clients.ts";

/** The tool-count ceiling ({@link GenerationCapability.maxToolDefinitions}) a chat turn is refused past, naming both
 *  counts. A vendor answers a 400 for the whole `tools` array, so the guard is the difference between a named refusal
 *  and a turn that was paid for and sent. Refused rather than trimmed: unlike a stop list, dropping a definition
 *  changes what the model can call. Null when the turn is inside the ceiling, or the route states none. */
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
    message: `this model accepts at most ${ceiling} tool definitions, and the turn carries ${carried}: offer fewer tools`,
  });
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
  let cause: unknown = err;
  while (cause instanceof Error && !(cause instanceof ProviderError) && cause.cause !== undefined) {
    cause = cause.cause;
  }
  return cause instanceof ProviderError ? cause : null;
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
        args.log.warn({ task, err: strikeErr }, "inference: the credential strike-out failed (the call's own error is unaffected)");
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
        message: "the connection's credential authority changed before execution — resolve it again",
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

  return {
    runChatTurn: async (asked): Promise<ChatResult> => {
      // The route and the count ceiling are decided HERE, not at the projection: `toChatRequest` is one of several
      // callers that build a `ChatRequest`, and a caller that assembles its own would otherwise skip the route
      // choice or exceed the route's maximum and learn it from a 400. Every chat turn passes through this function. The
      // history's attachments are fitted to the route chosen, which can take less than the leading route the caller
      // admitted them for. The connection's declared parameters join its extras first, so whichever route is chosen carries them.
      const req = fitAttachmentsToRoute(routedChatRequest(withServerParamsOf(asked)));
      const refusal = toolCeilingRefusal(req);
      if (refusal !== null) {
        throw refusal;
      }
      req.onRouteChosen?.(req.connection);
      // A document the server reads only by upload goes up here, on the resolved key, so a failed upload judges that
      // key as the turn's own call would.
      return await execute(req, async (refreshed) => {
        const sent = await args.documents.attach(refreshed);
        try {
          return await runTask({
            span,
            registry,
            task: "chat",
            method: "runChatTurn",
            connection: sent.request.connection,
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
            connection: resent.request.connection,
            signal: resent.request.signal,
            req: resent.request,
          });
        }
      });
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
            connection: refreshed.connection,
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
            connection: refreshed.connection,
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
            connection: refreshed.connection,
            signal: req.signal,
            req: { ...refreshed, embeddingAccounting },
          }),
        );
      }),
    summarize: (req) =>
      execute(req, (refreshed) =>
        runTask({ span, registry, task: "summarize", method: "summarize", connection: refreshed.connection, signal: req.signal, req: refreshed }),
      ),
    structured: (req) =>
      execute(req, (refreshed) =>
        runTask({ span, registry, task: "structured", method: "structured", connection: refreshed.connection, signal: req.signal, req: refreshed }),
      ),
    generateImage: (req) =>
      execute(req, (refreshed) =>
        runTask({ span, registry, task: "generateImage", method: "generateImage", connection: refreshed.connection, signal: req.signal, req: refreshed }),
      ),
  };
}
