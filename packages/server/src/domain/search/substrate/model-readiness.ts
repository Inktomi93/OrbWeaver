// The person's search surface answers at once while a built-in model it needs is still downloading, instead of holding
// the request for the whole download, and names a failed query embed as the model being unavailable. The unified search
// turns both into its keyword fallback. A chat turn's recall reaches the plain sibling verbs, waits for the model and
// meets the encoder's own error, as it always has.
// The encoder is asked about only after the search's own resolve, so the query connection opens its credential once and
// the space keeps its own classification of a binding that does not resolve. A resolve that fails for another reason is a
// fault of this server, not of the model, so it surfaces as itself.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { SEARCH_MODEL_DOWNLOADING, SEARCH_MODEL_UNAVAILABLE, SearchError } from "../contract/errors.ts";
import type { QueryEmbedConnection, ResolveQueryConnection, SearchContext } from "../contract/service.ts";

const DOWNLOADING_MESSAGE = "a built-in search model is downloading — search again when it finishes";
const UNAVAILABLE_MESSAGE = "the embedding model could not embed the query";

/** `ctx` for the person's search: its query-encoder resolve refuses as downloading while the resolved encoder is a built-in
 *  model on its way, and the resolved encoder's query embed refuses as unavailable when the model call fails. */
export function forPersonSearch(ctx: SearchContext): SearchContext {
  // A cancelled search keeps its abort; any other embed failure is the model's, logged here with its cause.
  async function embedding<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      ctx.logger.warn({ err: error }, "search: the query embed failed; the person's search answers without semantic retrieval");
      // biome-ignore lint/style/useErrorCause: the cause is passed as the third argument; the rule only reads the second.
      throw new SearchError(SEARCH_MODEL_UNAVAILABLE, UNAVAILABLE_MESSAGE, { cause: error });
    }
  }

  function reportingFailure(connection: QueryEmbedConnection): QueryEmbedConnection {
    return {
      ...connection,
      embed: (input, opts) => embedding(() => connection.embed(input, opts), opts.signal),
      imageEmbed: (input, opts) => embedding(() => connection.imageEmbed(input, opts), opts.signal),
    };
  }

  async function resolveEmbeddingConnection(...args: Parameters<ResolveQueryConnection>): Promise<QueryEmbedConnection>;
  async function resolveEmbeddingConnection(
    ownerId: UserId,
    task: EmbeddingTask,
    call: Parameters<ResolveQueryConnection>[2] | { readonly signal: AbortSignal; readonly connectionId?: UserConnectionId | undefined },
  ): Promise<QueryEmbedConnection | null>;
  async function resolveEmbeddingConnection(
    ownerId: UserId,
    task: EmbeddingTask,
    call: { readonly signal: AbortSignal; readonly connectionId?: UserConnectionId | undefined },
  ): Promise<QueryEmbedConnection | null> {
    const connection = await ctx.resolveEmbeddingConnection(ownerId, task, call);
    if (connection === null) {
      return null;
    }
    if ((await ctx.searchModelReadiness.encoder(connection)) === "downloading") {
      throw new SearchError(SEARCH_MODEL_DOWNLOADING, DOWNLOADING_MESSAGE);
    }
    return reportingFailure(connection);
  }
  return { ...ctx, resolveEmbeddingConnection };
}

/** Refuse as downloading while the owner's reranker is a built-in model on its way, for a search that reranks. */
export async function requireRerankerReady(ctx: SearchContext, params: Parameters<SearchContext["searchModelReadiness"]["reranker"]>[0]): Promise<void> {
  if ((await ctx.searchModelReadiness.reranker(params)) === "downloading") {
    throw new SearchError(SEARCH_MODEL_DOWNLOADING, DOWNLOADING_MESSAGE);
  }
}
